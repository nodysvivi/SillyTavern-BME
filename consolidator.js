// ST-BME: Động cơ tích hợp ký ức thống nhất (Phiên bản hàng loạt)
// Hợp nhất Mem0 Đối chiếu chính xác + A-MEM Ký ức tiến hóa thành giai đoạn đơn
// Hàng loạt embed + Tra cứu hàng loạt lân cận + Một lần LLM Gọi

import { embedBatch, searchSimilar } from "./embedding.js";
import { addEdge, createEdge, getActiveNodes, getNode } from "./graph.js";
import { callLLMForJSON } from "./llm.js";
import {
  buildScopeBadgeText,
  canMergeScopedMemories,
  describeMemoryScope,
} from "./memory-scope.js";
import {
  buildTaskExecutionDebugContext,
  buildTaskLlmPayload,
  buildTaskPrompt,
} from "./prompt-builder.js";
import { getSTContextForPrompt } from "./st-context.js";
import { applyTaskRegex } from "./task-regex.js";
import {
  buildNodeVectorText,
  findSimilarNodesByText,
  isDirectVectorConfig,
  validateVectorConfig,
} from "./vector-index.js";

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

/**
 * Prompt hệ thống tích hợp ký ức thống nhất (Hỗ trợ đầu ra hàng loạt)
 */
const CONSOLIDATION_SYSTEM_PROMPT = `Bạn là một bộ phân tích tích hợp ký ức. Khi ký ức mới được thêm vào biểu đồ kiến thức, "bạn cần đồng thời hoàn thành hai nhiệm vụ":

**Nhiệm vụ 1: Phát hiện xung đột**
Đánh giá xem ký ức mới và ký ức đã có lân cận nhất có xung đột hoặc lặp lại hay không:
- skip: Ký ức mới và ký ức đã có lặp lại hoàn toàn, nên loại bỏ
- merge: Ký ức mới là sự sửa đổi hoặc bổ sung cho ký ức cũ, nên hợp nhất
- keep: Ký ức mới là thông tin hoàn toàn mới, nên giữ lại

**Nhiệm vụ 2: Phân tích tiến hóa**（Chỉ khi action=keep thì cần)
Phân tích xem ký ức mới có tiết lộ thông tin mới về ký ức cũ hay không:
- Thiết lập kết nối liên kết có ý nghĩa
- Cập nhật ngược mô tả hoặc phân loại của ký ức cũ

Đầu ra nghiêm ngặt JSON：
{
  "results": [
    {
      "node_id": "Nút của ký ức mới ID",
      "action": "keep" | "merge" | "skip",
      "merge_target_id": "Chỉ action=merge thì bắt buộc điền: Nút cũ cần hợp nhất vào ID",
      "merged_fields": { "Chỉ action=merge thì tùy chọn: Cập nhật trường sau khi hợp nhất" },
      "reason": "Lý do phán đoán (Mô tả ngắn gọn)",
      "evolution": {
        "should_evolve": true/false,
        "connections": ["Ký ức cũ cần thiết lập liên kết ID Danh sách"],
        "neighbor_updates": [
          {
            "nodeId": "Nút cũ cần cập nhật ID",
            "newContext": "Mô tả sau khi sửa đổi dựa trên thông tin mới (Nếu không cần sửa đổi thì là null）",
            "newTags": ["Thẻ phân loại sau khi cập nhật, nếu không cần sửa đổi thì là null"]
          }
        ]
      }
    }
  ]
}

Quy tắc tích hợp:
- Bắt buộc phải đưa ra một cho mỗi ký ức mới result Mục
- Khi action=skip thì,evolution có thể bỏ qua hoặc đặt should_evolve=false
- Khi action=merge thì,evolution có thể bỏ qua hoặc đặt should_evolve=false
- Chỉ khi action=keep và thông tin mới thực sự thay đổi sự hiểu biết về ký ức cũ, mới đặt should_evolve=true
- Ví dụ: Tiết lộ danh tính nội gián → Sửa đổi mô tả động cơ trong các sự kiện trước đó của nhân vật này
- Ví dụ: Phát hiện đặc tính ẩn của địa điểm → Cập nhật mô tả của nút địa điểm
- Đừng gượng ép thiết lập liên hệ cho các ký ức không liên quan
- neighbor_updates Mỗi mục trong đó phải có sửa đổi mang ý nghĩa thực tế`;

function normalizeLatestOnlyIdentityValue(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export async function analyzeAutoConsolidationGate({
  graph,
  newNodeIds,
  embeddingConfig,
  schema = [],
  conflictThreshold = 0.85,
  signal,
} = {}) {
  const normalizedThreshold = Number.isFinite(Number(conflictThreshold))
    ? Math.max(0, Math.min(1, Number(conflictThreshold)))
    : 0.85;
  const safeNewNodeIds = Array.isArray(newNodeIds) ? newNodeIds : [];

  if (!graph || safeNewNodeIds.length === 0) {
    return {
      triggered: false,
      reason: "Lô này thêm mới ít và không có nguy cơ lặp lại rõ ràng, bỏ qua tự động tích hợp",
      matchedScore: null,
      matchedNodeId: "",
      detection: "none",
    };
  }

  const schemaByType = new Map(
    (Array.isArray(schema) ? schema : [])
      .filter((typeDef) => typeDef?.id)
      .map((typeDef) => [String(typeDef.id), typeDef]),
  );
  const activeNodes = getActiveNodes(graph).filter((node) => !node?.archived);
  const vectorConfigValid = validateVectorConfig(embeddingConfig).valid;
  let bestVectorMatch = null;

  for (const newNodeId of safeNewNodeIds) {
    throwIfAborted(signal);
    const node = getNode(graph, newNodeId);
    if (!node || node.archived) continue;

    const typeDef = schemaByType.get(String(node.type || ""));
    const scopedCandidates = activeNodes.filter(
      (candidate) =>
        candidate?.id !== node.id && canMergeScopedMemories(node, candidate),
    );

    if (typeDef?.latestOnly) {
      for (const field of ["name", "title"]) {
        const normalizedIdentity = normalizeLatestOnlyIdentityValue(
          node?.fields?.[field],
        );
        if (!normalizedIdentity) continue;
        const matchedNode = scopedCandidates.find(
          (candidate) =>
            candidate?.type === node.type &&
            normalizeLatestOnlyIdentityValue(candidate?.fields?.[field]) ===
              normalizedIdentity,
        );
        if (matchedNode) {
          return {
            triggered: true,
            reason: `Lô này chỉ thêm mới ${safeNewNodeIds.length} nút, nhưng latestOnly của ${field} Hoàn toàn giống với ký ức cũ, đã kích hoạt tự động tích hợp`,
            matchedScore: 1,
            matchedNodeId: matchedNode.id,
            detection: `latestOnly:${field}`,
          };
        }
      }
    }

    if (!vectorConfigValid) continue;
    const text = buildNodeVectorText(node);
    if (!text) continue;

    try {
      const neighbors = await findSimilarNodesByText(
        graph,
        text,
        embeddingConfig,
        1,
        scopedCandidates,
        signal,
      );
      const topNeighbor = Array.isArray(neighbors) ? neighbors[0] : null;
      if (!topNeighbor?.nodeId) continue;

      if (
        !bestVectorMatch ||
        Number(topNeighbor.score || 0) > Number(bestVectorMatch.score || 0)
      ) {
        bestVectorMatch = {
          score: Number(topNeighbor.score || 0),
          nodeId: topNeighbor.nodeId,
        };
      }

      if (Number(topNeighbor.score || 0) >= normalizedThreshold) {
        return {
          triggered: true,
          reason: `Lô này chỉ thêm mới ${safeNewNodeIds.length} nút, nhưng có độ tương đồng cao với ký ức cũ (${Number(topNeighbor.score || 0).toFixed(3)} >= ${normalizedThreshold.toFixed(2)}），Đã kích hoạt tự động tích hợp`,
          matchedScore: Number(topNeighbor.score || 0),
          matchedNodeId: topNeighbor.nodeId,
          detection: "vector",
        };
      }
    } catch (error) {
      if (isAbortError(error)) throw error;
      console.warn(
        `[ST-BME] Truy vấn lân cận cổng tự động tích hợp thất bại (${newNodeId}):`,
        error?.message || error,
      );
    }
  }

  if (bestVectorMatch) {
    return {
      triggered: false,
      reason: `Lô mới thêm này ít và độ tương đồng cao nhất ${bestVectorMatch.score.toFixed(3)} Chưa đạt ngưỡng ${normalizedThreshold.toFixed(2)}，Bỏ qua tự động tích hợp`,
      matchedScore: bestVectorMatch.score,
      matchedNodeId: bestVectorMatch.nodeId,
      detection: "vector",
    };
  }

  if (!vectorConfigValid) {
    return {
      triggered: false,
      reason: "Lô mới thêm này ít và vector hiện tại không khả dụng, chưa phát hiện rủi ro lặp lại rõ ràng, bỏ qua tự động tích hợp",
      matchedScore: null,
      matchedNodeId: "",
      detection: "vector-unavailable",
    };
  }

  return {
    triggered: false,
    reason: "Lô này thêm mới ít và không có nguy cơ lặp lại rõ ràng, bỏ qua tự động tích hợp",
    matchedScore: null,
    matchedNodeId: "",
    detection: "none",
  };
}

/**
 * Hàm chính tích hợp ký ức thống nhất (phiên bản hàng loạt)
 *
 * 4 Kiến trúc giai đoạn:
 *   Phase 0: Thu thập nút mới hợp lệ
 *   Phase 1: Hàng loạt Embed（Kết nối trực tiếp 1 lần embedBatch / backend lần lượt)
 *   Phase 2: Các nút tra cứu lân cận (kết nối trực tiếp cục bộ cosine / backend lần lượt query）
 *   Phase 3: Một lần LLM Phán đoán hàng loạt
 *   Phase 4: Xử lý kết quả từng cái một
 *
 * @param {object} params
 * @param {object} params.graph - Trạng thái biểu đồ hiện tại
 * @param {string[]} params.newNodeIds - Các nút mới được tạo lần này ID Danh sách
 * @param {object} params.embeddingConfig - Embedding API Cấu hình
 * @param {object} [params.options]
 * @param {number} [params.options.neighborCount=5]
 * @param {number} [params.options.conflictThreshold=0.85]
 * @param {string} [params.customPrompt]
 * @param {AbortSignal} [params.signal]
 * @returns {Promise<{merged: number, skipped: number, kept: number, evolved: number, connections: number, updates: number}>}
 */
export async function consolidateMemories({
  graph,
  newNodeIds,
  embeddingConfig,
  options = {},
  customPrompt,
  signal,
  settings = {},
}) {
  const neighborCount = options.neighborCount ?? 5;
  const conflictThreshold = options.conflictThreshold ?? 0.85;
  const stats = {
    merged: 0,
    skipped: 0,
    kept: 0,
    evolved: 0,
    connections: 0,
    updates: 0,
  };

  if (!newNodeIds || newNodeIds.length === 0) return stats;
  if (!validateVectorConfig(embeddingConfig).valid) {
    console.log("[ST-BME] Bỏ qua tích hợp ký ức: Cấu hình vector không khả dụng");
    return stats;
  }

  // ══════════════════════════════════════════════
  // Phase 0: Thu thập nút mới hợp lệ
  // ══════════════════════════════════════════════
  const newEntries = [];
  for (const id of newNodeIds) {
    const node = getNode(graph, id);
    if (!node || node.archived) continue;
    const text = buildNodeVectorText(node);
    if (!text) continue;
    newEntries.push({ id, node, text });
  }

  if (newEntries.length === 0) return stats;

  const activeNodes = getActiveNodes(graph).filter((n) => {
    const text = buildNodeVectorText(n);
    return typeof text === "string" && text.length > 0;
  });

  if (activeNodes.length < 2) {
    // Không đủ nút trong biểu đồ, toàn bộ keep
    stats.kept = newEntries.length;
    return stats;
  }

  throwIfAborted(signal);
  console.log(`[ST-BME] Bắt đầu tích hợp ký ức: ${newEntries.length} nút mới`);

  // ══════════════════════════════════════════════
  // Phase 1 + 2: Hàng loạt Embed + Tra cứu lân cận
  // ══════════════════════════════════════════════
  /** @type {Map<string, Array<{nodeId: string, score: number}>>} */
  const neighborsMap = new Map();

  if (isDirectVectorConfig(embeddingConfig)) {
    // ── Chế độ kết nối trực tiếp: 1 lần embedBatch + N lần cục bộ cosine ──
    const texts = newEntries.map((e) => e.text);
    let queryVectors;

    try {
      queryVectors = await embedBatch(texts, embeddingConfig, { signal });
    } catch (e) {
      if (isAbortError(e)) throw e;
      console.warn("[ST-BME] Hàng loạt embed Thất bại, "khôi phục về từng mục":", e.message);
      queryVectors = null;
    }

    // Xây dựng nhóm ứng viên (bao gồm embedding nút hoạt động của)
    const candidatePool = activeNodes
      .filter((n) => Array.isArray(n.embedding) && n.embedding.length > 0)
      .map((n) => ({ nodeId: n.id, embedding: n.embedding }));

    for (let i = 0; i < newEntries.length; i++) {
      throwIfAborted(signal);
      const entry = newEntries[i];
      const candidates = candidatePool.filter((c) => {
        if (c.nodeId === entry.id) return false;
        const candidateNode = getNode(graph, c.nodeId);
        return canMergeScopedMemories(entry.node, candidateNode);
      });

      if (queryVectors?.[i] && candidates.length > 0) {
        // Cục bộ cosine Tìm kiếm (0 API gọi)
        const neighbors = searchSimilar(
          queryVectors[i],
          candidates,
          neighborCount,
        );
        neighborsMap.set(entry.id, neighbors);
      } else {
        // fallback: Từng mục embed
        try {
          const neighbors = await findSimilarNodesByText(
            graph,
            entry.text,
            embeddingConfig,
            neighborCount,
            activeNodes.filter((n) => n.id !== entry.id),
            signal,
          );
          neighborsMap.set(entry.id, neighbors);
        } catch (e) {
          if (isAbortError(e)) throw e;
          console.warn(`[ST-BME] Truy vấn lân cận thất bại (${entry.id}):`, e.message);
          neighborsMap.set(entry.id, []);
        }
      }
    }
  } else {
    // ── Chế độ backend: Từng mục /api/vector/query ──
    for (let i = 0; i < newEntries.length; i++) {
      throwIfAborted(signal);
      const entry = newEntries[i];
      try {
        const neighbors = await findSimilarNodesByText(
          graph,
          entry.text,
          embeddingConfig,
          neighborCount,
          activeNodes.filter(
            (n) => n.id !== entry.id && canMergeScopedMemories(entry.node, n),
          ),
          signal,
        );
        neighborsMap.set(entry.id, neighbors);
      } catch (e) {
        if (isAbortError(e)) throw e;
        console.warn(`[ST-BME] Truy vấn lân cận thất bại (${entry.id}):`, e.message);
        neighborsMap.set(entry.id, []);
      }
    }
  }

  // ══════════════════════════════════════════════
  // Phase 3: Một lần LLM Phán đoán hàng loạt
  // ══════════════════════════════════════════════
  throwIfAborted(signal);

  const userPromptSections = [];
  userPromptSections.push(
    `Vòng này tổng cộng thêm mới ${newEntries.length} ký ức, "vui lòng phân tích từng mục":\n`,
  );

  for (let i = 0; i < newEntries.length; i++) {
    const entry = newEntries[i];
    const neighbors = neighborsMap.get(entry.id) || [];

    const newNodeFieldsStr = Object.entries(entry.node.fields)
      .map(([k, v]) => `${k}: ${v}`)
      .join(", ");
    const newNodeScope = buildScopeBadgeText(entry.node.scope);

    // Xây dựng mô tả lân cận
    let neighborText;
    if (neighbors.length === 0) {
      neighborText = "  (Không có lân cận nào trúng khớp)";
    } else {
      neighborText = neighbors
        .map((n) => {
          const node = getNode(graph, n.nodeId);
          if (!node) return null;
          const fieldsStr = Object.entries(node.fields)
            .map(([k, v]) => `${k}: ${v}`)
            .join(", ");
          return `  - [${node.id}] Loại=${node.type}, Phạm vi=${describeMemoryScope(node.scope)}, ${fieldsStr} (Độ tương đồng=${n.score.toFixed(3)})`;
        })
        .filter(Boolean)
        .join("\n");
    }

    // Kiểm tra độ tương đồng cao
    const hasHighSimilarity =
      neighbors.length > 0 && neighbors[0].score > conflictThreshold;
    const hint = hasHighSimilarity
      ? `  ⚠ Độ tương đồng cao nhất ${neighbors[0].score.toFixed(3)} Vượt quá ngưỡng ${conflictThreshold}`
      : "";

    userPromptSections.push(
      [
        `### Ký ức mới #${i + 1}`,
        `[${entry.id}] Loại=${entry.node.type}, Phạm vi=${newNodeScope}, ${newNodeFieldsStr}`,
        "Ký ức lân cận:",
        neighborText,
        hint,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  const userPrompt = userPromptSections.join("\n\n");

  let decision;
  const consolidationPromptBuild = await buildTaskPrompt(settings, "consolidation", {
    taskName: "consolidation",
    candidateNodes: userPrompt,
    candidateText: userPrompt,
    graphStats: `new_entries=${newEntries.length}, threshold=${conflictThreshold}`,
    ...getSTContextForPrompt(),
  });
  const consolidationRegexInput = { entries: [] };
  const consolidationSystemPrompt = applyTaskRegex(
    settings,
    "consolidation",
    "finalPrompt",
    consolidationPromptBuild.systemPrompt ||
      customPrompt ||
      CONSOLIDATION_SYSTEM_PROMPT,
    consolidationRegexInput,
    "system",
  );
  const promptPayload = resolveTaskPromptPayload(
    consolidationPromptBuild,
    userPrompt,
  );
  const llmSystemPrompt =
    Array.isArray(promptPayload.promptMessages) &&
    promptPayload.promptMessages.length > 0
      ? String(promptPayload.systemPrompt || "")
      : String(promptPayload.systemPrompt || consolidationSystemPrompt || "");
  try {
    decision = await callLLMForJSON({
      systemPrompt: llmSystemPrompt,
      userPrompt: promptPayload.userPrompt,
      maxRetries: 1,
      signal,
      taskType: "consolidation",
      debugContext: createTaskLlmDebugContext(
        consolidationPromptBuild,
        consolidationRegexInput,
      ),
      promptMessages: promptPayload.promptMessages,
      additionalMessages: promptPayload.additionalMessages,
    });
  } catch (e) {
    if (isAbortError(e)) throw e;
    console.error("[ST-BME] Tích hợp ký ức LLM Gọi thất bại:", e);
    stats.kept = newEntries.length;
    return stats;
  }

  // ══════════════════════════════════════════════
  // Phase 4: Xử lý kết quả từng cái một
  // ══════════════════════════════════════════════

  // Phân tích cú pháp LLM Trả về——Tương thích định dạng đơn và hàng loạt
  let results;
  if (Array.isArray(decision?.results)) {
    results = decision.results;
  } else if (decision?.action) {
    // Định dạng trả về đơn (LLM Có thể bỏ qua results đóng gói)
    results = [{ ...decision, node_id: newEntries[0]?.id }];
  } else {
    console.warn("[ST-BME] Tích hợp ký ức: LLM Định dạng trả về bất thường, toàn bộ keep");
    stats.kept = newEntries.length;
    return stats;
  }

  // Thiết lập node_id → result ánh xạ của
  const resultMap = new Map();
  for (const r of results) {
    if (r.node_id) resultMap.set(r.node_id, r);
  }

  // Xử lý từng nút mới
  for (const entry of newEntries) {
    const result = resultMap.get(entry.id);
    if (!result) {
      // LLM Không trả về kết quả của nút này,fallback thành keep
      stats.kept++;
      continue;
    }

    processOneResult(graph, entry, result, stats);
  }

  // Nhật ký
  const actionSummary = [];
  if (stats.merged > 0) actionSummary.push(`Hợp nhất ${stats.merged}`);
  if (stats.skipped > 0) actionSummary.push(`Bỏ qua ${stats.skipped}`);
  if (stats.kept > 0) actionSummary.push(`Giữ lại ${stats.kept}`);
  if (stats.evolved > 0) actionSummary.push(`Tiến hóa ${stats.evolved}`);
  if (stats.connections > 0) actionSummary.push(`Liên kết mới ${stats.connections}`);
  if (stats.updates > 0) actionSummary.push(`Cập nhật hồi tố ${stats.updates}`);

  if (actionSummary.length > 0) {
    console.log(`[ST-BME] Tích hợp ký ức hoàn tất: ${actionSummary.join(", ")}`);
  }

  return stats;
}

/**
 * Xử lý kết quả tích hợp của nút đơn
 */
function processOneResult(graph, entry, result, stats) {
  const { id: newId, node: newNode } = entry;

  // ── Xử lý action ──
  switch (result.action) {
    case "skip": {
      console.log(`[ST-BME] Tích hợp ký ức: skip (Lặp lại) — ${newId}`);
      newNode.archived = true;
      stats.skipped++;
      break;
    }

    case "merge": {
      const targetId = result.merge_target_id;
      const targetNode = targetId ? getNode(graph, targetId) : null;

      if (
        targetNode &&
        !targetNode.archived &&
        canMergeScopedMemories(newNode, targetNode)
      ) {
        console.log(`[ST-BME] Tích hợp ký ức: merge ${newId} → ${targetId}`);

        if (result.merged_fields && typeof result.merged_fields === "object") {
          for (const [key, value] of Object.entries(result.merged_fields)) {
            if (value != null && value !== "") {
              targetNode.fields[key] = value;
            }
          }
        } else {
          for (const [key, value] of Object.entries(newNode.fields)) {
            if (value != null && value !== "" && !targetNode.fields[key]) {
              targetNode.fields[key] = value;
            }
          }
        }

        if (
          Number.isFinite(newNode.seq) &&
          newNode.seq > (targetNode.seq || 0)
        ) {
          targetNode.seq = newNode.seq;
        }

        const targetRange = Array.isArray(targetNode.seqRange)
          ? targetNode.seqRange
          : [targetNode.seq || 0, targetNode.seq || 0];
        const newRange = Array.isArray(newNode.seqRange)
          ? newNode.seqRange
          : [newNode.seq || 0, newNode.seq || 0];
        targetNode.seqRange = [
          Math.min(targetRange[0], newRange[0]),
          Math.max(targetRange[1], newRange[1]),
        ];

        targetNode.embedding = null;
        newNode.archived = true;
        stats.merged++;
      } else {
        console.warn(
          `[ST-BME] Tích hợp ký ức: merge target ${targetId} Không tồn tại, khôi phục thành keep`,
        );
        stats.kept++;
      }
      break;
    }

    case "keep":
    default: {
      stats.kept++;
      break;
    }
  }

  // ── Xử lý evolution ──
  const evolution = result.evolution;
  if (evolution?.should_evolve && !newNode.archived) {
    stats.evolved++;
    console.log(`[ST-BME] Tích hợp ký ức/Kích hoạt tiến hóa: ${result.reason || "(Không có lý do)"}`);

    if (Array.isArray(evolution.connections)) {
      for (const targetId of evolution.connections) {
        if (!getNode(graph, targetId)) continue;
        const edge = createEdge({
          fromId: newId,
          toId: targetId,
          relation: "related",
          strength: 0.7,
        });
        if (addEdge(graph, edge)) {
          stats.connections++;
        }
      }
    }

    if (Array.isArray(evolution.neighbor_updates)) {
      for (const update of evolution.neighbor_updates) {
        if (!update.nodeId) continue;
        const oldNode = getNode(graph, update.nodeId);
        if (
          !oldNode ||
          oldNode.archived ||
          !canMergeScopedMemories(newNode, oldNode)
        ) {
          continue;
        }

        let changed = false;

        if (update.newContext && typeof update.newContext === "string") {
          if (oldNode.fields.state !== undefined) {
            oldNode.fields.state = update.newContext;
            changed = true;
          } else if (oldNode.fields.summary !== undefined) {
            oldNode.fields.summary = update.newContext;
            changed = true;
          } else if (oldNode.fields.core_note !== undefined) {
            oldNode.fields.core_note = update.newContext;
            changed = true;
          }
        }

        if (update.newTags && Array.isArray(update.newTags)) {
          oldNode.clusters = update.newTags;
          changed = true;
        }

        if (changed) {
          oldNode.embedding = null;
          if (!oldNode._evolutionHistory) oldNode._evolutionHistory = [];
          oldNode._evolutionHistory.push({
            triggeredBy: newId,
            timestamp: Date.now(),
            reason: result.reason || "",
          });
          stats.updates++;
        }
      }
    }
  }
}
