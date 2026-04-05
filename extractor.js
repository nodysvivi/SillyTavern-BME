// ST-BME: LLM Đường ống trích xuất ký ức (Đường dẫn ghi)
// Phân tích cuộc trò chuyện → Trích xuất nút và mối quan hệ → Cập nhật biểu đồ
// v2: Dung hợp Mem0 Đối chiếu chính xác + Graphiti Cạnh thời gian + MemoRAG Tóm tắt toàn cục

import { embedBatch } from "./embedding.js";
import {
  addEdge,
  addNode,
  createEdge,
  createNode,
  findLatestNode,
  getActiveNodes,
  getNode,
  invalidateEdge,
  updateNode,
} from "./graph.js";
import { callLLMForJSON } from "./llm.js";
import { ensureEventTitle, getNodeDisplayName } from "./node-labels.js";
import {
  normalizeMemoryScope,
  isObjectiveScope,
} from "./memory-scope.js";
import {
  buildTaskExecutionDebugContext,
  buildTaskLlmPayload,
  buildTaskPrompt,
} from "./prompt-builder.js";
import { RELATION_TYPES } from "./schema.js";
import { applyTaskRegex } from "./task-regex.js";
import { getSTContextForPrompt, getSTContextSnapshot } from "./st-context.js";
import { buildNodeVectorText, isDirectVectorConfig } from "./vector-index.js";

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

function isAbortError(error) {
  return error?.name === "AbortError";
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : createAbortError();
  }
}

const EXTRACTION_RESULT_CONTAINER_KEYS = [
  "operations",
  "nodes",
  "items",
  "entries",
  "memories",
];

const EXTRACTION_OPERATION_META_KEYS = new Set([
  "action",
  "op",
  "operation",
  "type",
  "fields",
  "nodeId",
  "node_id",
  "targetNodeId",
  "target_node_id",
  "sourceNodeId",
  "source_node_id",
  "ref",
  "reference",
  "id",
  "links",
  "relations",
  "edges",
  "importance",
  "clusters",
  "scope",
  "seq",
  "temporalStrength",
  "temporal_strength",
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function extractOperationsPayload(result) {
  if (Array.isArray(result)) {
    return result;
  }
  if (!isPlainObject(result)) {
    return null;
  }

  for (const key of EXTRACTION_RESULT_CONTAINER_KEYS) {
    if (Array.isArray(result[key])) {
      return result[key];
    }
  }

  return null;
}

function resolveExtractionAction(rawOp) {
  const explicitAction = rawOp?.action ?? rawOp?.op ?? rawOp?.operation;
  if (typeof explicitAction === "string" && explicitAction.trim()) {
    return explicitAction.trim().toLowerCase();
  }

  if (rawOp?.type) {
    if (rawOp?.nodeId || rawOp?.node_id) {
      return "update";
    }
    return "create";
  }

  return "";
}

function resolveExtractionTypeDef(schema, type) {
  if (!Array.isArray(schema) || !type) {
    return null;
  }
  return schema.find((entry) => entry?.id === type) || null;
}

function resolveExtractionFieldNames(typeDef) {
  return new Set(
    Array.isArray(typeDef?.columns)
      ? typeDef.columns
          .map((column) => String(column?.name || "").trim())
          .filter(Boolean)
      : [],
  );
}

function resolveExtractionNodeId(rawOp) {
  const nodeId =
    rawOp?.nodeId ??
    rawOp?.node_id ??
    rawOp?.targetNodeId ??
    rawOp?.target_node_id ??
    rawOp?.id;
  return nodeId == null || nodeId === "" ? "" : String(nodeId);
}

function resolveExtractionRef(rawOp) {
  const ref = rawOp?.ref ?? rawOp?.reference ?? rawOp?.id;
  return ref == null || ref === "" ? "" : String(ref);
}

function collectNormalizedOperationFields(rawOp, typeDef) {
  const fieldNames = resolveExtractionFieldNames(typeDef);
  const fields = isPlainObject(rawOp?.fields) ? { ...rawOp.fields } : {};

  for (const [key, value] of Object.entries(rawOp || {})) {
    if (key === "fields") {
      continue;
    }

    if (key === "scope") {
      if (!isPlainObject(value) && (fieldNames.has("scope") || !typeDef)) {
        fields.scope = value;
      }
      continue;
    }

    if (EXTRACTION_OPERATION_META_KEYS.has(key)) {
      continue;
    }

    if (!typeDef || fieldNames.has(key)) {
      fields[key] = value;
    }
  }

  return fields;
}

function normalizeExtractionOperation(rawOp, schema) {
  if (!isPlainObject(rawOp)) {
    return rawOp;
  }

  const action = resolveExtractionAction(rawOp);
  const type = rawOp?.type == null ? "" : String(rawOp.type).trim();
  const typeDef = resolveExtractionTypeDef(schema, type);
  const normalized = {
    ...rawOp,
    ...(action ? { action } : {}),
    ...(type ? { type } : {}),
  };

  const nodeId = resolveExtractionNodeId(rawOp);
  const ref = resolveExtractionRef(rawOp);

  if (action === "create") {
    if (ref) {
      normalized.ref = ref;
    }
    delete normalized.nodeId;
  } else if ((action === "update" || action === "delete") && nodeId) {
    normalized.nodeId = nodeId;
  }

  if (Array.isArray(rawOp?.relations) && !Array.isArray(rawOp?.links)) {
    normalized.links = rawOp.relations;
  } else if (Array.isArray(rawOp?.edges) && !Array.isArray(rawOp?.links)) {
    normalized.links = rawOp.edges;
  }

  if (!Array.isArray(normalized.clusters) && normalized.clusters != null) {
    normalized.clusters = [normalized.clusters].filter(Boolean);
  }

  if (isPlainObject(rawOp?.scope)) {
    normalized.scope = rawOp.scope;
  } else if (action === "create" || action === "update") {
    delete normalized.scope;
  }

  if (action === "create" || action === "update") {
    const fields = collectNormalizedOperationFields(rawOp, typeDef);
    if (Object.keys(fields).length > 0) {
      normalized.fields = fields;
    }
  }

  delete normalized.op;
  delete normalized.operation;
  delete normalized.node_id;
  delete normalized.target_node_id;
  delete normalized.source_node_id;
  delete normalized.reference;
  delete normalized.relations;
  delete normalized.edges;
  delete normalized.temporal_strength;

  return normalized;
}

function normalizeExtractionResultPayload(result, schema) {
  const operations = extractOperationsPayload(result);
  if (!Array.isArray(operations)) {
    return result;
  }

  const normalizedOperations = operations.map((op) =>
    normalizeExtractionOperation(op, schema),
  );

  if (Array.isArray(result) || !isPlainObject(result)) {
    return { operations: normalizedOperations };
  }

  return {
    ...result,
    operations: normalizedOperations,
  };
}

/**
 * Thực thi trích xuất ký ức đối với tầng trò chuyện chưa xử lý
 *
 * @param {object} params
 * @param {object} params.graph - Trạng thái biểu đồ hiện tại
 * @param {Array<{seq?: number, role: string, content: string}>} params.messages - Tin nhắn trò chuyện cần xử lý
 * @param {number} params.startSeq - Đầu tiên của lô xử lý này assistant Tin nhắn chat Chỉ mục
 * @param {number} params.endSeq - Cuối cùng của lô xử lý này assistant Tin nhắn chat Chỉ mục
 * @param {number} [params.lastProcessedSeq] - Đã xử lý đến lần trước chat Chỉ mục
 * @param {object[]} params.schema - Loại nút Schema
 * @param {object} params.embeddingConfig - Embedding API Cấu hình
 * @param {string} [params.extractPrompt] - Prompt trích xuất tùy chỉnh
 * @param {object} [params.v2Options] - v2 Tùy chọn nâng cao
 * @returns {Promise<{success: boolean, newNodes: number, updatedNodes: number, newEdges: number, newNodeIds: string[], processedRange: [number, number]}>}
 */
export async function extractMemories({
  graph,
  messages,
  startSeq,
  endSeq,
  lastProcessedSeq = -1,
  schema,
  embeddingConfig,
  extractPrompt,
  signal = undefined,
  settings = {},
  onStreamProgress = null,
}) {
  throwIfAborted(signal);
  if (!messages || messages.length === 0) {
    return {
      success: true,
      newNodes: 0,
      updatedNodes: 0,
      newEdges: 0,
      newNodeIds: [],
      processedRange: [lastProcessedSeq, lastProcessedSeq],
    };
  }

  const effectiveStartSeq = Number.isFinite(startSeq)
    ? startSeq
    : (messages.find((m) => Number.isFinite(m.seq))?.seq ??
      lastProcessedSeq + 1);
  const effectiveEndSeq = Number.isFinite(endSeq)
    ? endSeq
    : ([...messages].reverse().find((m) => Number.isFinite(m.seq))?.seq ??
      effectiveStartSeq);
  const currentSeq = effectiveEndSeq;
  const stContext = getSTContextSnapshot();
  const scopeRuntime = {
    activeCharacterOwner: stContext?.prompt?.charName || "",
    activeUserOwner: stContext?.prompt?.userName || "",
  };

  console.log(
    `[ST-BME] Bắt đầu trích xuất: chat[${effectiveStartSeq}..${effectiveEndSeq}], ${messages.length} tin nhắn`,
  );

  // Xây dựng văn bản trò chuyện
  const dialogueText = messages
    .map((m) => {
      const seqLabel = Number.isFinite(m.seq) ? `#${m.seq}` : "#?";
      return `${seqLabel} [${m.role}]: ${m.content}`;
    })
    .join("\n\n");

  // Xây dựng tổng quan biểu đồ hiện tại (để LLM biết đã có những nút nào, tránh lặp lại)
  const graphOverview = buildGraphOverview(graph, schema);

  // Xây dựng Schema Mô tả
  const schemaDescription = buildSchemaDescription(schema);
  const currentRange =
    messages.length > 0
      ? `${messages[0]?.seq ?? "?"} ~ ${messages[messages.length - 1]?.seq ?? "?"}`
      : "";

  const promptBuild = await buildTaskPrompt(settings, "extract", {
    taskName: "extract",
    schema: schemaDescription,
    schemaDescription,
    recentMessages: dialogueText,
    dialogueText,
    graphStats: graphOverview,
    graphOverview,
    currentRange,
    ...getSTContextForPrompt(),
  });

  // Prompt hệ thống
  const extractRegexInput = { entries: [] };
  const systemPrompt = applyTaskRegex(
    settings,
    "extract",
    "finalPrompt",
    promptBuild.systemPrompt ||
      extractPrompt ||
      buildDefaultExtractPrompt(schema),
    extractRegexInput,
    "system",
  );

  // Prompt người dùng
  const userPrompt = [
    "## Nội dung trò chuyện hiện tại (cần trích xuất ký ức)",
    dialogueText,
    "",
    "## Trạng thái biểu đồ hiện tại",
    graphOverview || "(Biểu đồ trống, chưa có nút nào)",
    "",
    "## Định nghĩa loại nút",
    schemaDescription,
    "",
    "Vui lòng phân tích cuộc trò chuyện, theo JSON định dạng đầu ra danh sách thao tác.",
  ].join("\n");
  const promptPayload = resolveTaskPromptPayload(promptBuild, userPrompt);
  const llmSystemPrompt =
    Array.isArray(promptPayload.promptMessages) &&
    promptPayload.promptMessages.length > 0
      ? String(promptPayload.systemPrompt || "")
      : String(promptPayload.systemPrompt || systemPrompt || "");

  // Gọi LLM
  const result = await callLLMForJSON({
    systemPrompt: llmSystemPrompt,
    userPrompt: promptPayload.userPrompt,
    maxRetries: 2,
    signal,
    taskType: "extract",
    debugContext: createTaskLlmDebugContext(promptBuild, extractRegexInput),
    promptMessages: promptPayload.promptMessages,
    additionalMessages: promptPayload.additionalMessages,
    onStreamProgress,
  });
  throwIfAborted(signal);
  const normalizedResult = normalizeExtractionResultPayload(result, schema);

  if (!normalizedResult || !Array.isArray(normalizedResult.operations)) {
    console.warn("[ST-BME] Trích xuất LLM Chưa trả về thao tác hợp lệ");
    return {
      success: false,
      error: "Trích xuất LLM Chưa trả về thao tác hợp lệ",
      newNodes: 0,
      updatedNodes: 0,
      newEdges: 0,
      newNodeIds: [],
      processedRange: [lastProcessedSeq, lastProcessedSeq],
    };
  }

  // Thực thi thao tác
  const stats = { newNodes: 0, updatedNodes: 0, newEdges: 0 };
  const newNodeIds = []; // v2: Thu thập nút mới tạo ID（dùng cho công cụ tiến hóa)
  const refMap = new Map();
  const operationErrors = [];

  for (const op of normalizedResult.operations) {
    try {
      switch (op.action) {
        case "create": {
          const createdId = handleCreate(
            graph,
            op,
            currentSeq,
            schema,
            refMap,
            stats,
            scopeRuntime,
          );
          if (createdId) newNodeIds.push(createdId);
          break;
        }
        case "update":
          handleUpdate(graph, op, currentSeq, stats, scopeRuntime);
          break;
        case "delete":
          handleDelete(graph, op, stats);
          break;
        case "_skip":
          // Mem0 Đối chiếu xác định là lặp lại, bỏ qua
          break;
        default: {
          const message = `[ST-BME] Loại thao tác không xác định: ${op?.action ?? "<missing>"}`;
          console.warn(message, op);
          operationErrors.push(message);
          break;
        }
      }
    } catch (e) {
      console.error(`[ST-BME] Thực thi thao tác thất bại:`, op, e);
      operationErrors.push(e?.message || String(e));
    }
  }

  if (operationErrors.length > 0) {
    return {
      success: false,
      error: operationErrors.join(" | "),
      ...stats,
      newNodeIds,
      processedRange: [effectiveStartSeq, effectiveEndSeq],
    };
  }

  // Tạo cho nút mới tạo embedding。Thất bại không nên khôi phục toàn bộ lô ghi biểu đồ.
  try {
    await generateNodeEmbeddings(graph, embeddingConfig, signal);
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    console.error("[ST-BME] Nút embedding Tạo thất bại, "giữ lại ghi biểu đồ":", error);
  }

  // Cập nhật tiến độ xử lý: ghi nhận thống nhất là cái cuối cùng đã xử lý đến chat Chỉ mục
  graph.lastProcessedSeq = Math.max(
    graph.lastProcessedSeq ?? -1,
    effectiveEndSeq,
  );
  updateRuntimeScopeState(graph, newNodeIds, scopeRuntime);

  console.log(
    `[ST-BME] Trích xuất hoàn tất: Tạo mới ${stats.newNodes}, Cập nhật ${stats.updatedNodes}, Cạnh mới ${stats.newEdges}, lastProcessedSeq=${graph.lastProcessedSeq}`,
  );

  return {
    success: true,
    error: "",
    ...stats,
    newNodeIds,
    processedRange: [effectiveStartSeq, effectiveEndSeq],
  };
}

/**
 * Xử lý create Thao tác
 */
function handleCreate(graph, op, seq, schema, refMap, stats, scopeRuntime = {}) {
  const normalizedFields =
    op.type === "event" ? ensureEventTitle(op.fields || {}) : op.fields || {};
  const typeDef = schema.find((s) => s.id === op.type);
  if (!typeDef) {
    console.warn(`[ST-BME] Loại nút không xác định: ${op.type}`);
    return null;
  }
  const nodeScope = resolveOperationScope(op, scopeRuntime);

  // latestOnly Loại: Kiểm tra xem đã tồn tại nút cùng tên chưa
  if (typeDef.latestOnly && op.fields?.name) {
    const existing = findLatestNode(
      graph,
      op.type,
      op.fields.name,
      "name",
      nodeScope,
    );
    if (existing) {
      // Chuyển sang thao tác cập nhật
      updateNode(graph, existing.id, { fields: op.fields, seq, scope: nodeScope });
      stats.updatedNodes++;

      if (op.ref) refMap.set(op.ref, existing.id);

      // Xử lý cạnh liên kết
      if (op.links) {
        handleLinks(graph, existing.id, op.links, refMap, stats);
      }
      return null;
    }
  }

  // Tạo nút mới
  const node = createNode({
    type: op.type,
    fields: normalizedFields,
    seq,
    importance: op.importance ?? 5.0,
    clusters: op.clusters || [],
    scope: nodeScope,
  });

  addNode(graph, node);
  stats.newNodes++;

  // Lưu ref Dùng cho tham chiếu cùng đợt
  if (op.ref) {
    refMap.set(op.ref, node.id);
  }

  // Xử lý cạnh liên kết
  if (op.links) {
    handleLinks(graph, node.id, op.links, refMap, stats);
  }

  return node.id;
}

/**
 * Xử lý update Thao tác
 */
function handleUpdate(graph, op, currentSeq, stats, scopeRuntime = {}) {
  if (!op.nodeId) {
    console.warn("[ST-BME] update Thao tác thiếu nodeId");
    return;
  }

  const previousNode = getNode(graph, op.nodeId);
  if (!previousNode) {
    console.warn(`[ST-BME] update Nút mục tiêu không tồn tại: ${op.nodeId}`);
    return;
  }

  const previousFields = { ...(previousNode.fields || {}) };
  const nextFields =
    previousNode.type === "event"
      ? ensureEventTitle({ ...previousFields, ...(op.fields || {}) })
      : { ...previousFields, ...(op.fields || {}) };
  const changeSummary = buildFieldChangeSummary(previousFields, nextFields);
  const resolvedScope = op.scope
    ? normalizeMemoryScope(op.scope, previousNode.scope || {})
    : normalizeMemoryScope(previousNode.scope);

  const updateSeq = Number.isFinite(op.seq) ? op.seq : currentSeq;
  const updated = updateNode(graph, op.nodeId, {
    fields: op.fields || {},
    seq: Math.max(previousNode.seq || 0, updateSeq),
    scope: resolvedScope,
  });

  if (updated) {
    stats.updatedNodes++;
    const node = getNode(graph, op.nodeId);
    if (node) {
      node.embedding = null;
      node.seq = Math.max(node.seq || 0, updateSeq);
      node.seqRange = [
        Math.min(node.seqRange?.[0] ?? node.seq, updateSeq),
        Math.max(node.seqRange?.[1] ?? node.seq, updateSeq),
      ];
    }

    // v2 Graphiti: Đánh dấu cũ updates/temporal_update cạnh là vô hiệu
    const oldEdges = graph.edges.filter(
      (e) =>
        !e.invalidAt &&
        ((e.relation === "updates" && e.toId === op.nodeId) ||
          (e.relation === "temporal_update" &&
            e.toId === op.nodeId &&
            op.sourceNodeId &&
            e.fromId === op.sourceNodeId)),
    );
    for (const e of oldEdges) {
      invalidateEdge(e);
    }

    if (op.sourceNodeId && op.sourceNodeId !== op.nodeId) {
      const temporalEdge = createEdge({
        fromId: op.sourceNodeId,
        toId: op.nodeId,
        relation: "temporal_update",
        strength: op.temporalStrength ?? 0.95,
        edgeType: 0,
      });
      if (addEdge(graph, temporalEdge)) {
        stats.newEdges++;
      }
    }

    if (changeSummary) {
      const updateEventNode = createNode({
        type: "event",
        fields: {
          title: `${previousNode.fields?.name || previousNode.fields?.title || previousNode.type} Cập nhật trạng thái`,
          summary: `${previousNode.type} Cập nhật trạng thái:${changeSummary}`,
          participants:
            previousNode.fields?.name ||
            previousNode.fields?.title ||
            previousNode.id,
          status: "resolved",
        },
        seq: updateSeq,
        importance: Math.max(
          4,
          Math.min(8, op.importance ?? previousNode.importance ?? 5),
        ),
        scope: isObjectiveScope(previousNode.scope)
          ? normalizeMemoryScope(previousNode.scope)
          : normalizeMemoryScope({
              layer: "objective",
              regionPrimary: resolvedScope.regionPrimary,
              regionPath: resolvedScope.regionPath,
              regionSecondary: resolvedScope.regionSecondary,
            }),
      });
      addNode(graph, updateEventNode);
      stats.newNodes++;

      const updateEdge = createEdge({
        fromId: updateEventNode.id,
        toId: op.nodeId,
        relation: "updates",
        strength: 0.9,
        edgeType: 0,
        scope: updateEventNode.scope,
      });
      if (addEdge(graph, updateEdge)) {
        stats.newEdges++;
      }
    }
  }
}

function buildFieldChangeSummary(previousFields = {}, nextFields = {}) {
  const changes = [];
  const keys = new Set([
    ...Object.keys(previousFields),
    ...Object.keys(nextFields),
  ]);

  for (const key of keys) {
    const before = previousFields[key];
    const after = nextFields[key];
    if (before === after) continue;

    const beforeText = before == null || before === "" ? "Trống" : String(before);
    const afterText = after == null || after === "" ? "Trống" : String(after);
    changes.push(`${key}: ${beforeText} -> ${afterText}`);
  }

  return changes.slice(0, 3).join("；");
}

/**
 * Xử lý delete Thao tác
 */
function handleDelete(graph, op, stats) {
  if (!op.nodeId) return;
  const node = graph.nodes.find((n) => n.id === op.nodeId);
  if (node) {
    node.archived = true; // Xóa mềm
  }
}

/**
 * Xử lý cạnh liên kết
 */
function handleLinks(graph, sourceId, links, refMap, stats) {
  const sourceNode = getNode(graph, sourceId);
  const sourceScope = normalizeMemoryScope(sourceNode?.scope);
  for (const link of links) {
    let targetId = link.targetNodeId || null;

    // Thông qua ref Phân tích cú pháp nút mục tiêu
    if (!targetId && link.targetRef) {
      targetId = refMap.get(link.targetRef);
    }

    if (!targetId) continue;

    // Xác minh loại mối quan hệ
    const relation = RELATION_TYPES.includes(link.relation)
      ? link.relation
      : "related";

    const edgeType = relation === "contradicts" ? 255 : 0;

    const edge = createEdge({
      fromId: sourceId,
      toId: targetId,
      relation,
      strength: link.strength ?? 0.8,
      edgeType,
      scope: link.scope || sourceScope,
    });

    if (addEdge(graph, edge)) {
      stats.newEdges++;
    }
  }
}

function resolveOperationScope(op, scopeRuntime = {}) {
  if (op?.scope) {
    return normalizeMemoryScope(op.scope);
  }
  if (op?.type === "pov_memory") {
    if (scopeRuntime.activeCharacterOwner) {
      return normalizeMemoryScope({
        layer: "pov",
        ownerType: "character",
        ownerId: scopeRuntime.activeCharacterOwner,
        ownerName: scopeRuntime.activeCharacterOwner,
      });
    }
    return normalizeMemoryScope({ layer: "pov" });
  }
  return normalizeMemoryScope({ layer: "objective" });
}

function updateRuntimeScopeState(graph, newNodeIds = [], scopeRuntime = {}) {
  if (!graph?.historyState || typeof graph.historyState !== "object") {
    return;
  }

  graph.historyState.activeCharacterPovOwner =
    String(scopeRuntime.activeCharacterOwner || "");
  graph.historyState.activeUserPovOwner =
    String(scopeRuntime.activeUserOwner || "");

  const objectiveCandidates = (Array.isArray(newNodeIds) ? newNodeIds : [])
    .map((nodeId) => getNode(graph, nodeId))
    .filter((node) => node && !node.archived && isObjectiveScope(node.scope))
    .sort((a, b) => (b.seqRange?.[1] ?? b.seq ?? 0) - (a.seqRange?.[1] ?? a.seq ?? 0));

  const regionNode =
    objectiveCandidates.find((node) => node.scope?.regionPrimary) ||
    getActiveNodes(graph)
      .filter((node) => !node.archived && isObjectiveScope(node.scope))
      .sort((a, b) => (b.seqRange?.[1] ?? b.seq ?? 0) - (a.seqRange?.[1] ?? a.seq ?? 0))
      .find((node) => node.scope?.regionPrimary);

  if (regionNode?.scope?.regionPrimary) {
    graph.historyState.lastExtractedRegion = String(
      regionNode.scope.regionPrimary || "",
    );
    graph.historyState.activeRegion = String(regionNode.scope.regionPrimary || "");
  }
}

/**
 * Cho thiếu embedding tạo vector cho nút
 */
async function generateNodeEmbeddings(graph, embeddingConfig, signal) {
  if (!isDirectVectorConfig(embeddingConfig)) return;
  throwIfAborted(signal);

  const needsEmbedding = graph.nodes.filter(
    (n) =>
      !n.archived && (!Array.isArray(n.embedding) || n.embedding.length === 0),
  );

  if (needsEmbedding.length === 0) return;

  const texts = needsEmbedding.map(
    (node) => buildNodeVectorText(node) || node.type,
  );

  console.log(`[ST-BME] Cho ${texts.length} nút tạo embedding`);

  const embeddings = await embedBatch(texts, embeddingConfig, { signal });

  for (let i = 0; i < needsEmbedding.length; i++) {
    if (embeddings[i]) {
      needsEmbedding[i].embedding = Array.from(embeddings[i]);
    }
  }
}

/**
 * Xây dựng văn bản tổng quan biểu đồ (cho LLM xem)
 */
function buildGraphOverview(graph, schema) {
  const activeNodes = graph.nodes
    .filter((n) => !n.archived)
    .sort((a, b) => (a.seq || 0) - (b.seq || 0));
  if (activeNodes.length === 0) return "";

  const lines = [];
  for (const typeDef of schema) {
    const nodesOfType = activeNodes.filter((n) => n.type === typeDef.id);
    if (nodesOfType.length === 0) continue;

    lines.push(`### ${typeDef.label} (${nodesOfType.length} nút)`);
    for (const node of nodesOfType.slice(-10)) {
      // Chỉ hiển thị gần đây nhất 10 cái
      lines.push(`  - [${node.id}] ${getNodeDisplayName(node)}`);
    }
  }

  return lines.join("\n");
}

/**
 * Xây dựng Schema Văn bản mô tả
 */
function buildSchemaDescription(schema) {
  return schema
    .map((t) => {
      const cols = t.columns
        .map((c) => `${c.name}${c.required ? "(Bắt buộc)" : ""}: ${c.hint}`)
        .join("\n    ");
      return `Loại "${t.id}" (${t.label}):\n    ${cols}`;
    })
    .join("\n\n");
}

/**
 * Xây dựng lời nhắc trích xuất mặc định
 */
function buildDefaultExtractPrompt(schema) {
  const typeNames = schema.map((s) => `${s.id}(${s.label})`).join(", ");

  return [
    "Bạn là một bộ phân tích trích xuất ký ức. Trích xuất các nút ký ức có cấu trúc từ cuộc trò chuyện và lưu vào biểu đồ kiến thức.",
    "",
    `Loại nút được hỗ trợ:${typeNames}`,
    "",
    "Lượt này phải đồng thời xem xét ba tầng thông tin:",
    "- Sự thật khách quan: Tiếp tục ghi vào event / character / location / thread / rule / synopsis / reflection",
    '- Ký ức chủ quan: Ghi vào thống nhất pov_memory，Sử dụng scope.layer = "pov"',
    "- Thuộc khu vực: Ghi vào khi có thể phán đoán scope.regionPrimary / regionPath / regionSecondary，Không phán đoán được thì để trống",
    "",
    "Định dạng đầu ra là nghiêm ngặt JSON：",
    "{",
    '  "thought": "Phân tích của bạn về đoạn trò chuyện này (Sự kiện/Thay đổi nhân vật/Thông tin mới/Ai hiểu như thế nào)",',
    '  "operations": [',
    "    {",
    '      "action": "create",',
    '      "type": "event",',
    '      "fields": {"title": "Tên sự kiện ngắn", "summary": "...", "participants": "...", "status": "ongoing"},',
    '      "scope": {"layer": "objective", "regionPrimary": "Khu vực chính", "regionPath": ["Khu vực cấp trên", "Khu vực chính"], "regionSecondary": ["Khu vực phụ"]},',
    '      "importance": 6,',
    '      "ref": "evt1",',
    '      "links": [',
    '        {"targetNodeId": "existing-id", "relation": "involved_in", "strength": 0.9},',
    '        {"targetRef": "char1", "relation": "occurred_at", "strength": 0.8}',
    "      ]",
    "    },",
    "    {",
    '      "action": "create",',
    '      "type": "pov_memory",',
    '      "fields": {"summary": "Nhân vật nhớ sự việc này như thế nào", "belief": "Cô ấy nghĩ chuyện gì đã xảy ra", "emotion": "Cảm xúc", "attitude": "Thái độ", "certainty": "unsure", "about": "evt1"},',
    '      "scope": {"layer": "pov", "ownerType": "character", "ownerId": "Tên nhân vật", "ownerName": "Tên nhân vật", "regionPrimary": "Khu vực chính", "regionPath": ["Khu vực cấp trên", "Khu vực chính"]}',
    "    },",
    "    {",
    '      "action": "create",',
    '      "type": "pov_memory",',
    '      "fields": {"summary": "Người dùng nhớ sự việc này như thế nào", "belief": "Phán đoán từ góc nhìn người dùng", "emotion": "Cảm xúc", "attitude": "Thái độ", "certainty": "certain", "about": "evt1"},',
    '      "scope": {"layer": "pov", "ownerType": "user", "ownerId": "Tên người dùng", "ownerName": "Tên người dùng"}',
    "    }",
    "  ]",
    "}",
    "",
    "Quy tắc:",
    "- Mỗi đợt hội thoại tạo tối đa 1 nút sự kiện, nhiều sự kiện phụ hợp nhất thành một mục",
    "- đồng thời cố gắng tạo cho nhân vật hiện tại và người dùng mỗi bên 1 mục pov_memory",
    "- Nhân vật/Nút địa điểm: Nếu trong biểu đồ đã có nút cùng tên cùng phạm vi, hãy dùng update thay vì create",
    `- Giới hạn loại mối quan hệ:${RELATION_TYPES.join(", ")}`,
    "- contradicts Mối quan hệ dùng cho mâu thuẫn/Thông tin xung đột",
    "- evolves Mối quan hệ dùng cho trường hợp thông tin mới tiết lộ ký ức cũ cần được sửa đổi",
    "- temporal_update Mối quan hệ dùng cho sự thay đổi theo trình tự thời gian của trạng thái thực thể",
    "- Không hư cấu nội dung, chỉ trích xuất thông tin có bằng chứng hỗ trợ trong cuộc trò chuyện",
    "- Người dùng POV không bằng sự thật nhân vật đã biết, đừng ngụy trang suy nghĩ của người dùng thành sự thật khách quan",
    "- pov_memory chỉ có thể dùng cho ký ức chủ quan, đừng lấy character/location/event để ngụy trang ký ức góc nhìn thứ nhất",
    "- Khu vực không chắc chắn thì để trống, đừng cố bịa ra",
    "- importance Phạm vi 1-10，Sự kiện bình thường 5，Bước ngoặt quan trọng 8+",
    "- event.fields['title Cần là tên sự kiện ngắn'], đề xuất 6-18 chữ, chỉ dùng để hiển thị trên biểu đồ và danh sách",
    "- summary Nên là tóm tắt trừu tượng, không sao chép nguyên văn",
  ].join("\n");
}

// ==================== v2 Tính năng nâng cao ====================

/**
 * Tạo tóm tắt câu chuyện toàn cục (MemoRAG gợi mở)
 * Dựa trên sự kiện trong biểu đồ/Nhân vật/Tự động tạo cốt truyện chính/Cập nhật synopsis Nút
 *
 * @param {object} params
 * @param {object} params.graph
 * @param {object[]} params.schema
 * @param {number} params.currentSeq
 * @returns {Promise<void>}
 */
export async function generateSynopsis({
  graph,
  schema,
  currentSeq,
  customPrompt,
  signal,
  settings = {},
}) {
  const eventNodes = getActiveNodes(graph, "event").sort(
    (a, b) => a.seq - b.seq,
  );

  if (eventNodes.length < 3) return;

  const eventSummaries = eventNodes
    .map((n) => `[Tầng${n.seq}] ${n.fields.summary || "(Không có)"}`)
    .join("\n");

  const characterNodes = getActiveNodes(graph, "character");
  const charSummary = characterNodes
    .map((n) => `${n.fields.name}: ${n.fields.state || "(Không có trạng thái)"}`)
    .join("; ");

  const threadNodes = getActiveNodes(graph, "thread");
  const threadSummary = threadNodes
    .map((n) => `${n.fields.title}: ${n.fields.status || "active"}`)
    .join("; ");

  const synopsisPromptBuild = await buildTaskPrompt(settings, "synopsis", {
    taskName: "synopsis",
    eventSummary: eventSummaries,
    characterSummary: charSummary || "(Không có)",
    threadSummary: threadSummary || "(Không có)",
    graphStats: `event=${eventNodes.length}, character=${characterNodes.length}, thread=${threadNodes.length}`,
    ...getSTContextForPrompt(),
  });
  const synopsisRegexInput = { entries: [] };
  const synopsisSystemPrompt = applyTaskRegex(
    settings,
    "synopsis",
    "finalPrompt",
    synopsisPromptBuild.systemPrompt ||
      customPrompt ||
      [
        "Bạn là trình tạo tóm tắt câu chuyện. Dựa trên tuyến sự kiện, nhân vật và cốt truyện chính để tạo tóm tắt diễn biến ngắn gọn.",
        'Đầu ra JSON：{"summary": "Văn bản tóm tắt diễn biến (200 chữ trở xuống)"}',
        "Yêu cầu: Bao gồm mâu thuẫn cốt lõi, bước ngoặt quan trọng, trạng thái hiện tại của nhân vật chính.",
      ].join("\n"),
    synopsisRegexInput,
    "system",
  );

  const synopsisUserPrompt = [
      "## Dòng thời gian sự kiện",
      eventSummaries,
      "",
      "## Trạng thái nhân vật",
      charSummary || "(Không có)",
      "",
      "## Cốt truyện chính hoạt động",
      threadSummary || "(Không có)",
    ].join("\n");
  const synopsisPromptPayload = resolveTaskPromptPayload(
    synopsisPromptBuild,
    synopsisUserPrompt,
  );

  const result = await callLLMForJSON({
    systemPrompt: synopsisPromptPayload.systemPrompt || synopsisSystemPrompt,
    userPrompt: synopsisPromptPayload.userPrompt,
    maxRetries: 1,
    signal,
    taskType: "synopsis",
    debugContext: createTaskLlmDebugContext(
      synopsisPromptBuild,
      synopsisRegexInput,
    ),
    promptMessages: synopsisPromptPayload.promptMessages,
    additionalMessages: synopsisPromptPayload.additionalMessages,
  });

  if (!result?.summary) return;

  const existingSynopsis = graph.nodes.find(
    (n) => n.type === "synopsis" && !n.archived,
  );

  if (existingSynopsis) {
    updateNode(graph, existingSynopsis.id, {
      fields: { summary: result.summary, scope: `Tầng 1 ~ ${currentSeq}` },
      seq: Math.max(existingSynopsis.seq || 0, currentSeq),
    });
    existingSynopsis.seqRange = [
      Math.min(existingSynopsis.seqRange?.[0] ?? currentSeq, currentSeq),
      Math.max(existingSynopsis.seqRange?.[1] ?? currentSeq, currentSeq),
    ];
    existingSynopsis.embedding = null;
    console.log("[ST-BME] Tóm tắt toàn cục đã cập nhật");
  } else {
    const node = createNode({
      type: "synopsis",
      fields: { summary: result.summary, scope: `Tầng 1 ~ ${currentSeq}` },
      seq: currentSeq,
      importance: 9.0,
    });
    addNode(graph, node);
    console.log("[ST-BME] Tóm tắt toàn cục đã tạo");
  }
}

export async function generateReflection({
  graph,
  currentSeq,
  customPrompt,
  signal,
  settings = {},
}) {
  const recentEvents = getActiveNodes(graph, "event")
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 6)
    .reverse();

  if (recentEvents.length < 2) return null;

  const recentCharacters = getActiveNodes(graph, "character")
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 5);

  const recentThreads = getActiveNodes(graph, "thread")
    .sort((a, b) => b.seq - a.seq)
    .slice(0, 4);

  const contradictEdges = graph.edges
    .filter((e) => e.relation === "contradicts" && !e.invalidAt)
    .slice(-5);

  const eventSummary = recentEvents
    .map((n) => `[Tầng${n.seq}] ${n.fields.summary || "(Không có)"}`)
    .join("\n");
  const characterSummary = recentCharacters
    .map(
      (n) =>
        `${n.fields.name || n.fields.title || n.id}: ${n.fields.state || n.fields.summary || "(Không có)"}`,
    )
    .join("\n");
  const threadSummary = recentThreads
    .map(
      (n) =>
        `${n.fields.title || n.fields.name || n.id}: ${n.fields.status || n.fields.summary || "active"}`,
    )
    .join("\n");
  const contradictionSummary = contradictEdges
    .map((e) => `${e.fromId} -> ${e.toId} (${e.relation})`)
    .join("\n");

  const reflectionPromptBuild = await buildTaskPrompt(settings, "reflection", {
    taskName: "reflection",
    eventSummary,
    characterSummary: characterSummary || "(Không có)",
    threadSummary: threadSummary || "(Không có)",
    contradictionSummary: contradictionSummary || "(Không có)",
    graphStats: `event=${recentEvents.length}, character=${recentCharacters.length}, thread=${recentThreads.length}`,
    ...getSTContextForPrompt(),
  });
  const reflectionRegexInput = { entries: [] };
  const reflectionSystemPrompt = applyTaskRegex(
    settings,
    "reflection",
    "finalPrompt",
    reflectionPromptBuild.systemPrompt ||
      customPrompt ||
      [
        "Bạn là RP Trình tạo phản tư của hệ thống ký ức dài hạn.",
        'Đầu ra nghiêm ngặt JSON：{"insight":"...","trigger":"...","suggestion":"...","importance":1-10}',
        "insight Nên tóm tắt những thay đổi, xu hướng mối quan hệ hoặc manh mối tiềm năng đáng lưu giữ lâu dài nhất trong các tình tiết gần đây.",
        "trigger Giải thích sự kiện hoặc mâu thuẫn chính đã kích hoạt phản tư này.",
        "suggestion Đưa ra các lời nhắc đáng chú ý cho việc gợi nhớ hoặc tường thuật sau này.",
        "Đừng kể lại toàn bộ sự kiện, hãy chắt lọc các kết luận cấp cao.",
      ].join("\n"),
    reflectionRegexInput,
    "system",
  );

  const reflectionUserPrompt = [
      "## Sự kiện gần đây",
      eventSummary,
      "",
      "## Trạng thái nhân vật gần đây",
      characterSummary || "(Không có)",
      "",
      "## Cốt truyện chính hiện tại",
      threadSummary || "(Không có)",
      "",
      "## Mâu thuẫn đã biết",
      contradictionSummary || "(Không có)",
    ].join("\n");
  const reflectionPromptPayload = resolveTaskPromptPayload(
    reflectionPromptBuild,
    reflectionUserPrompt,
  );

  const result = await callLLMForJSON({
    systemPrompt:
      reflectionPromptPayload.systemPrompt || reflectionSystemPrompt,
    userPrompt: reflectionPromptPayload.userPrompt,
    maxRetries: 1,
    signal,
    taskType: "reflection",
    debugContext: createTaskLlmDebugContext(
      reflectionPromptBuild,
      reflectionRegexInput,
    ),
    promptMessages: reflectionPromptPayload.promptMessages,
    additionalMessages: reflectionPromptPayload.additionalMessages,
  });

  if (!result?.insight) return null;

  const reflectionNode = createNode({
    type: "reflection",
    fields: {
      insight: result.insight,
      trigger:
        result.trigger ||
        recentEvents[recentEvents.length - 1]?.fields?.summary ||
        "",
      suggestion: result.suggestion || "",
    },
    seq: currentSeq,
    importance: Math.max(5, Math.min(10, result.importance ?? 7)),
  });
  addNode(graph, reflectionNode);

  for (const eventNode of recentEvents.slice(-3)) {
    const edge = createEdge({
      fromId: reflectionNode.id,
      toId: eventNode.id,
      relation: "evolves",
      strength: 0.75,
      edgeType: 0,
    });
    addEdge(graph, edge);
  }

  console.log("[ST-BME] Mục phản tư đã tạo");
  return reflectionNode.id;
}
