// ST-BME: Động cơ nén theo tầng
// Các nút vượt quá ngưỡng bị LLM tóm tắt thành nút nén ở cấp độ cao hơn

import { embedText } from "./embedding.js";
import {
  addEdge,
  addNode,
  createEdge,
  createNode,
  getActiveNodes,
  getNode,
} from "./graph.js";
import { callLLMForJSON } from "./llm.js";
import {
  getScopeOwnerKey,
  getScopeRegionKey,
  normalizeMemoryScope,
} from "./memory-scope.js";
import {
  buildTaskExecutionDebugContext,
  buildTaskLlmPayload,
  buildTaskPrompt,
} from "./prompt-builder.js";
import { getSTContextForPrompt } from "./st-context.js";
import { applyTaskRegex } from "./task-regex.js";
import { isDirectVectorConfig } from "./vector-index.js";

function createAbortError(message = "Thao tác đã chấm dứt") {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function createTaskLlmDebugContext(promptBuild, regexInput) {
  return typeof buildTaskExecutionDebugContext === "function"
    ? buildTaskExecutionDebugContext(promptBuild, { regexInput })
    : null;
}

function resolveTaskPromptPayload(promptBuild, fallbackUserPrompt = "") {
  if (typeof buildTaskLlmPayload === "function") {
    return buildTaskLlmPayload(promptBuild, fallbackUserPrompt);
  }

  return {
    systemPrompt: String(promptBuild?.systemPrompt || ""),
    userPrompt: String(fallbackUserPrompt || ""),
    promptMessages: [],
    additionalMessages: Array.isArray(promptBuild?.privateTaskMessages)
      ? promptBuild.privateTaskMessages
      : [],
  };
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : createAbortError();
  }
}

function resolveCompressionWindow(compression = {}, force = false) {
  const fanIn = Number.isFinite(Number(compression?.fanIn))
    ? Math.max(2, Number(compression.fanIn))
    : 2;
  const threshold = force
    ? fanIn
    : Number.isFinite(Number(compression?.threshold))
      ? Math.max(2, Number(compression.threshold))
      : fanIn;
  const keepRecent = force
    ? 0
    : Number.isFinite(Number(compression?.keepRecentLeaves))
      ? Math.max(0, Number(compression.keepRecentLeaves))
      : 0;

  return {
    fanIn,
    threshold,
    keepRecent,
  };
}

/**
 * Thực hiện nén theo tầng đối với loại được chỉ định
 *
 * @param {object} params
 * @param {object} params.graph - Trạng thái biểu đồ hiện tại
 * @param {object} params.typeDef - Định nghĩa loại cần nén
 * @param {object} params.embeddingConfig - Embedding API Cấu hình
 * @param {boolean} [params.force=false] - Bỏ qua ngưỡng để ép buộc nén
 * @returns {Promise<{created: number, archived: number}>}
 */
export async function compressType({
  graph,
  typeDef,
  embeddingConfig,
  force = false,
  customPrompt,
  signal,
  settings = {},
}) {
  const compression = typeDef.compression;
  if (!compression || compression.mode !== "hierarchical") {
    return { created: 0, archived: 0 };
  }
  const maxDepth = Number.isFinite(Number(compression.maxDepth))
    ? Math.max(1, Number(compression.maxDepth))
    : 1;

  let totalCreated = 0;
  let totalArchived = 0;

  // Bắt đầu nén từng tầng từ cấp độ thấp nhất
  for (let level = 0; level < maxDepth; level++) {
    throwIfAborted(signal);
    const result = await compressLevel({
      graph,
      typeDef,
      level,
      embeddingConfig,
      force,
      customPrompt,
      signal,
      settings,
    });

    totalCreated += result.created;
    totalArchived += result.archived;

    // Nếu không có quá trình nén nào xảy ra ở tầng này, hãy dừng lại
    if (result.created === 0) break;
  }

  return { created: totalCreated, archived: totalArchived };
}

/**
 * Nén các nút ở một tầng cụ thể
 */
async function compressLevel({
  graph,
  typeDef,
  level,
  embeddingConfig,
  force,
  customPrompt,
  signal,
  settings = {},
}) {
  const compression = typeDef.compression;
  const { fanIn, threshold, keepRecent } = resolveCompressionWindow(
    compression,
    force,
  );
  throwIfAborted(signal);

  // Lấy các nút lá hoạt động của tầng đó
  const levelNodes = getActiveNodes(graph, typeDef.id)
    .filter((n) => n.level === level)
    .sort((a, b) => a.seq - b.seq);
  let created = 0;
  let archived = 0;

  for (const group of groupCompressionCandidates(levelNodes)) {
    if (force ? group.length < fanIn : group.length <= threshold) {
      continue;
    }

    const compressible = group.slice(0, Math.max(0, group.length - keepRecent));
    if (compressible.length < fanIn) {
      continue;
    }

    for (let i = 0; i < compressible.length; i += fanIn) {
      const batch = compressible.slice(i, i + fanIn);
      if (batch.length < 2) break;

      const summaryResult = await summarizeBatch(
        batch,
        typeDef,
        customPrompt,
        signal,
        settings,
      );
      if (!summaryResult) continue;

      const compressedNode = createNode({
        type: typeDef.id,
        fields: summaryResult.fields,
        seq: batch[batch.length - 1].seq,
        seqRange: [
          batch[0].seqRange?.[0] ?? batch[0].seq,
          batch[batch.length - 1].seqRange?.[1] ?? batch[batch.length - 1].seq,
        ],
        importance: Math.max(...batch.map((n) => n.importance)),
        scope: normalizeMemoryScope(batch[0]?.scope),
      });

      compressedNode.level = level + 1;
      compressedNode.childIds = batch.map((n) => n.id);

      if (isDirectVectorConfig(embeddingConfig) && summaryResult.fields.summary) {
        const vec = await embedText(
          summaryResult.fields.summary,
          embeddingConfig,
          { signal },
        );
        if (vec) compressedNode.embedding = Array.from(vec);
      }

      addNode(graph, compressedNode);
      migrateBatchEdges(graph, batch, compressedNode);
      created++;

      for (const child of batch) {
        child.archived = true;
        child.parentId = compressedNode.id;
        archived++;
      }
    }
  }

  return { created, archived };
}

function groupCompressionCandidates(nodes = []) {
  const groups = new Map();
  for (const node of nodes) {
    const normalizedScope = normalizeMemoryScope(node?.scope);
    const key =
      normalizedScope.layer === "pov"
        ? [
            "pov",
            getScopeOwnerKey(normalizedScope) || "owner:none",
            node.type || "",
          ].join("::")
        : [
            "objective",
            getScopeRegionKey(normalizedScope) || "region:global",
            node.type || "",
          ].join("::");
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(node);
  }
  return [...groups.values()].map((group) =>
    group.sort((a, b) => a.seq - b.seq),
  );
}

function inspectCompressibleGroup(group = [], compression = {}, force = false) {
  const { fanIn, threshold, keepRecent } = resolveCompressionWindow(
    compression,
    force,
  );
  if (force ? group.length < fanIn : group.length <= threshold) {
    return null;
  }

  const compressible = group.slice(0, Math.max(0, group.length - keepRecent));
  if (compressible.length < fanIn) {
    return null;
  }

  return {
    candidateCount: compressible.length,
    fanIn,
    threshold,
    keepRecent,
  };
}

export function inspectAutoCompressionCandidates(
  graph,
  schema = [],
  force = false,
) {
  const safeSchema = Array.isArray(schema) ? schema : [];
  for (const typeDef of safeSchema) {
    if (typeDef?.compression?.mode !== "hierarchical") continue;
    const maxDepth = Number.isFinite(Number(typeDef?.compression?.maxDepth))
      ? Math.max(1, Number(typeDef.compression.maxDepth))
      : 1;

    for (let level = 0; level < maxDepth; level++) {
      const levelNodes = getActiveNodes(graph, typeDef.id)
        .filter((node) => Number(node?.level || 0) === level)
        .sort((a, b) => a.seq - b.seq);

      for (const group of groupCompressionCandidates(levelNodes)) {
        const summary = inspectCompressibleGroup(
          group,
          typeDef.compression,
          force,
        );
        if (!summary) continue;
        return {
          hasCandidates: true,
          typeId: String(typeDef.id || ""),
          level,
          candidateCount: summary.candidateCount,
          threshold: summary.threshold,
          fanIn: summary.fanIn,
          keepRecent: summary.keepRecent,
          reason: "",
        };
      }
    }
  }

  return {
    hasCandidates: false,
    typeId: "",
    level: null,
    candidateCount: 0,
    threshold: 0,
    fanIn: 0,
    keepRecent: 0,
    reason: "Đã đến chu kỳ nén tự động, nhưng hiện tại không có nhóm ứng viên nào đạt ngưỡng nén nội bộ",
  };
}

function migrateBatchEdges(graph, batch, compressedNode) {
  const batchIds = new Set(batch.map((node) => node.id));

  for (const edge of graph.edges) {
    if (edge.invalidAt || edge.expiredAt) continue;

    const fromInside = batchIds.has(edge.fromId);
    const toInside = batchIds.has(edge.toId);
    if (!fromInside && !toInside) continue;
    if (fromInside && toInside) continue;

    const newFromId = fromInside ? compressedNode.id : edge.fromId;
    const newToId = toInside ? compressedNode.id : edge.toId;

    if (newFromId === newToId) continue;
    if (!getNode(graph, newFromId) || !getNode(graph, newToId)) continue;

    const migratedEdge = createEdge({
      fromId: newFromId,
      toId: newToId,
      relation: edge.relation,
      strength: edge.strength,
      edgeType: edge.edgeType,
      scope: edge.scope,
    });
    migratedEdge.validAt = edge.validAt ?? migratedEdge.validAt;
    migratedEdge.invalidAt = edge.invalidAt ?? migratedEdge.invalidAt;
    migratedEdge.expiredAt = edge.expiredAt ?? migratedEdge.expiredAt;

    addEdge(graph, migratedEdge);
  }
}

/**
 * Gọi LLM Tóm tắt một loạt các nút
 */
async function summarizeBatch(
  nodes,
  typeDef,
  customPrompt,
  signal,
  settings = {},
) {
  const nodeDescriptions = nodes
    .map((n, i) => {
      const fieldsStr = Object.entries(n.fields)
        .filter(([_, v]) => v)
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n    ");
      return `Nút ${i + 1} [Tầng ${n.seq}]:\n    ${fieldsStr}`;
    })
    .join("\n\n");

  const instruction =
    typeDef.compression.instruction || "Nén và tóm tắt các nút sau thành một bản ghi tinh gọn.";

  const compressPromptBuild = await buildTaskPrompt(settings, "compress", {
    taskName: "compress",
    nodeContent: nodeDescriptions,
    candidateNodes: nodeDescriptions,
    currentRange: `${nodes[0]?.seq ?? "?"} ~ ${nodes[nodes.length - 1]?.seq ?? "?"}`,
    graphStats: `node_count=${nodes.length}, node_type=${typeDef.id}`,
    ...getSTContextForPrompt(),
  });
  const compressRegexInput = { entries: [] };
  const systemPrompt = applyTaskRegex(
    settings,
    "compress",
    "finalPrompt",
    compressPromptBuild.systemPrompt ||
      customPrompt ||
      [
        "Bạn là một trình nén ký ức. Hãy tóm tắt nhiều nút cùng loại thành một nút nén ở cấp độ cao hơn.",
        instruction,
        "",
        "Định dạng đầu ra là nghiêm ngặt JSON：",
        `{"fields": {${typeDef.columns.map((c) => `"${c.name}": "..."`).join(", ")}}}`,
        "",
        "Quy tắc:",
        "- Giữ lại thông tin quan trọng: quan hệ nhân quả, kết quả không thể đảo ngược, điềm báo chưa được giải quyết",
        "- Loại bỏ nội dung lặp lại và có mật độ thông tin thấp",
        "- Văn bản sau khi nén phải tinh gọn, mục tiêu 150 chữ",
      ].join("\n"),
    compressRegexInput,
    "system",
  );

  const userPrompt = `Vui lòng nén ${nodes.length} cái "${typeDef.label}" Nút:\n\n${nodeDescriptions}`;
  const promptPayload = resolveTaskPromptPayload(
    compressPromptBuild,
    userPrompt,
  );
  const llmSystemPrompt =
    Array.isArray(promptPayload.promptMessages) &&
    promptPayload.promptMessages.length > 0
      ? String(promptPayload.systemPrompt || "")
      : String(promptPayload.systemPrompt || systemPrompt || "");

  return await callLLMForJSON({
    systemPrompt: llmSystemPrompt,
    userPrompt: promptPayload.userPrompt,
    maxRetries: 1,
    signal,
    taskType: "compress",
    debugContext: createTaskLlmDebugContext(
      compressPromptBuild,
      compressRegexInput,
    ),
    promptMessages: promptPayload.promptMessages,
    additionalMessages: promptPayload.additionalMessages,
  });
}

/**
 * Thực hiện nén đối với tất cả các loại hỗ trợ nén
 *
 * @param {object} graph
 * @param {object[]} schema
 * @param {object} embeddingConfig
 * @param {boolean} [force=false]
 * @returns {Promise<{created: number, archived: number}>}
 */
export async function compressAll(
  graph,
  schema,
  embeddingConfig,
  force = false,
  customPrompt,
  signal,
  settings = {},
) {
  let totalCreated = 0;
  let totalArchived = 0;

  for (const typeDef of schema) {
    throwIfAborted(signal);
    if (typeDef.compression?.mode === "hierarchical") {
      const result = await compressType({
        graph,
        typeDef,
        embeddingConfig,
        force,
        customPrompt,
        signal,
        settings,
      });
      totalCreated += result.created;
      totalArchived += result.archived;
    }
  }

  return { created: totalCreated, archived: totalArchived };
}

// ==================== v2: Chủ động lãng quên (SleepGate Gợi mở) ====================

/**
 * Chu kỳ dọn dẹp khi ngủ
 * Đánh giá giá trị giữ lại của mỗi nút, lưu trữ (lãng quên) những nút dưới ngưỡng
 *
 * @param {object} graph - Trạng thái biểu đồ
 * @param {object} settings - Bao gồm forgetThreshold cài đặt của
 * @returns {{forgotten: number}} Số lượng nút bị lãng quên lần này
 */
export function sleepCycle(graph, settings) {
  const threshold = settings.forgetThreshold ?? 0.5;
  const nodes = getActiveNodes(graph);
  const now = Date.now();
  let forgotten = 0;

  for (const node of nodes) {
    // Bỏ qua các loại thường trực (synopsis, rule và các nút quan trọng khác không nên bị lãng quên)
    if (
      node.type === "synopsis" ||
      node.type === "rule" ||
      node.type === "thread"
    )
      continue;
    // Bỏ qua các nút có độ quan trọng cao
    if (node.importance >= 8) continue;
    // Bỏ qua các nút được tạo gần đây (< 1 giờ)
    if (now - node.createdTime < 3600000) continue;

    // Tính toán giá trị giữ lại = importance × recency × (1 + accessFreq)
    const ageHours = (now - node.createdTime) / 3600000;
    const recency = 1 / (1 + Math.log10(1 + ageHours));
    const accessFreq = node.accessCount / Math.max(1, ageHours / 24);
    const retentionValue = (node.importance / 10) * recency * (1 + accessFreq);

    if (retentionValue < threshold) {
      node.archived = true;
      forgotten++;
    }
  }

  if (forgotten > 0) {
    console.log(`[ST-BME] Chủ động lãng quên: ${forgotten} nút có giá trị thấp đã được lưu trữ`);
  }

  return { forgotten };
}
