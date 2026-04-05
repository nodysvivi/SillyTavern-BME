// ST-BME: Mô hình dữ liệu biểu đồ
// Quản lý các nút, cạnh CRUD Thao tác, cũng như tuần tự hóa đến chat_metadata

import {
  createDefaultBatchJournal,
  createDefaultHistoryState,
  createDefaultVectorIndexState,
  normalizeGraphRuntimeState,
} from "./runtime-state.js";
import {
  hasSameScopeIdentity,
  normalizeEdgeMemoryScope,
  normalizeMemoryScope,
  normalizeNodeMemoryScope,
  isSameLatestScopeBucket,
} from "./memory-scope.js";

/**
 * Số phiên bản trạng thái biểu đồ
 */
const GRAPH_VERSION = 6;

/**
 * Tạo UUID v4
 */
function uuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Tạo trạng thái biểu đồ trống
 * @returns {GraphState}
 */
export function createEmptyGraph() {
  return normalizeGraphRuntimeState({
    version: GRAPH_VERSION,
    lastProcessedSeq: -1,
    nodes: [],
    edges: [],
    lastRecallResult: null,
    historyState: createDefaultHistoryState(),
    vectorIndexState: createDefaultVectorIndexState(),
    batchJournal: createDefaultBatchJournal(),
  });
}

// ==================== Thao tác nút ====================

/**
 * Tạo nút mới
 * @param {object} params
 * @returns {object} Nút mới
 */
export function createNode({
  type,
  fields = {},
  seq = 0,
  seqRange = null,
  importance = 5.0,
  clusters = [],
  scope = undefined,
}) {
  const now = Date.now();
  return {
    id: uuid(),
    type,
    level: 0,
    parentId: null,
    childIds: [],
    seq,
    seqRange: seqRange || [seq, seq],
    archived: false,
    fields,
    embedding: null,
    importance: Math.max(0, Math.min(10, importance)),
    accessCount: 0,
    lastAccessTime: now,
    createdTime: now,
    prevId: null,
    nextId: null,
    clusters,
    scope: normalizeMemoryScope(scope),
  };
}

/**
 * Thêm nút vào biểu đồ
 * @param {GraphState} graph
 * @param {object} node
 * @returns {object} Nút được thêm
 */
export function addNode(graph, node) {
  // Danh sách liên kết thời gian của các nút cùng loại: kết nối đến nút cùng loại cuối cùng
  const sameTypeNodes = graph.nodes
    .filter(
      (n) =>
        n.type === node.type &&
        !n.archived &&
        n.level === 0 &&
        hasSameScopeIdentity(n.scope, node.scope),
    )
    .sort((a, b) => a.seq - b.seq);

  if (sameTypeNodes.length > 0) {
    const lastNode = sameTypeNodes[sameTypeNodes.length - 1];
    lastNode.nextId = node.id;
    node.prevId = lastNode.id;
  }

  graph.nodes.push(node);
  return node;
}

/**
 * Dựa theo ID Lấy nút
 * @param {GraphState} graph
 * @param {string} nodeId
 * @returns {object|null}
 */
export function getNode(graph, nodeId) {
  return graph.nodes.find((n) => n.id === nodeId) || null;
}

/**
 * Cập nhật trường của nút (cập nhật một phần)
 * @param {GraphState} graph
 * @param {string} nodeId
 * @param {object} updates - Trường cần cập nhật
 * @returns {boolean} Có tìm thấy và cập nhật hay không
 */
export function updateNode(graph, nodeId, updates) {
  const node = getNode(graph, nodeId);
  if (!node) return false;

  if (updates.fields) {
    node.fields = { ...node.fields, ...updates.fields };
    delete updates.fields;
  }

  if (Object.prototype.hasOwnProperty.call(updates, "scope")) {
    node.scope = normalizeMemoryScope(updates.scope, node.scope || {});
    delete updates.scope;
  }

  Object.assign(node, updates);
  return true;
}

/**
 * Xóa nút và các cạnh liên quan
 * @param {GraphState} graph
 * @param {string} nodeId
 * @returns {boolean}
 */
export function removeNode(graph, nodeId, visited = new Set()) {
  const normalizedNodeId = String(nodeId || "");
  if (!normalizedNodeId) return false;
  if (visited.has(normalizedNodeId)) return false;
  visited.add(normalizedNodeId);

  const node = getNode(graph, normalizedNodeId);
  if (!node) return false;

  // Sửa chữa danh sách liên kết thời gian
  if (node.prevId) {
    const prev = getNode(graph, node.prevId);
    if (prev) prev.nextId = node.nextId;
  }
  if (node.nextId) {
    const next = getNode(graph, node.nextId);
    if (next) next.prevId = node.prevId;
  }

  // Xóa đệ quy các nút con (có bảo vệ vòng lặp)
  for (const childId of node.childIds) {
    removeNode(graph, childId, visited);
  }

  // Xóa tham chiếu khỏi nút cha
  if (node.parentId) {
    const parent = getNode(graph, node.parentId);
    if (parent) {
      parent.childIds = parent.childIds.filter((id) => id !== normalizedNodeId);
    }
  }

  // Đồng thời dọn dẹp các dữ liệu bẩn có thể còn sót lại trên các nút khác child Tham chiếu, tránh nhập vòng lặp rác còn sót lại của biểu đồ bẩn
  for (const candidate of graph.nodes) {
    if (
      !Array.isArray(candidate?.childIds) ||
      candidate.id === normalizedNodeId
    ) {
      continue;
    }
    candidate.childIds = candidate.childIds.filter(
      (id) => id !== normalizedNodeId,
    );
  }

  // Xóa các cạnh liên quan
  graph.edges = graph.edges.filter(
    (e) => e.fromId !== normalizedNodeId && e.toId !== normalizedNodeId,
  );

  // Xóa bản thân nút
  graph.nodes = graph.nodes.filter((n) => n.id !== normalizedNodeId);

  return true;
}

/**
 * Lấy tất cả các nút chưa lưu trữ
 * @param {GraphState} graph
 * @param {string} [typeFilter] - Lọc loại tùy chọn
 * @returns {object[]}
 */
export function getActiveNodes(graph, typeFilter = null) {
  let nodes = graph.nodes.filter((n) => !n.archived);
  if (typeFilter) {
    nodes = nodes.filter((n) => n.type === typeFilter);
  }
  return nodes;
}

/**
 * Tìm nút phiên bản mới nhất theo loại (dùng cho latestOnly Loại)
 * @param {GraphState} graph
 * @param {string} type
 * @param {string} primaryKeyValue - Giá trị khóa chính (ví dụ: tên nhân vật)
 * @param {string} primaryKeyField - Tên trường khóa chính (mặc định 'name'）
 * @returns {object|null}
 */
export function findLatestNode(
  graph,
  type,
  primaryKeyValue,
  primaryKeyField = "name",
  scope = undefined,
) {
  const candidates = graph.nodes.filter(
    (n) =>
      n.type === type &&
      !n.archived &&
      n.fields[primaryKeyField] === primaryKeyValue &&
      (scope == null ||
        isSameLatestScopeBucket(n, {
          type,
          primaryKeyValue,
          primaryKeyField,
          scope,
        })),
  );
  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => b.seq - a.seq)[0];
}

// ==================== Thao tác cạnh ====================

/**
 * Tạo cạnh
 * @param {object} params
 * @returns {object} Cạnh mới
 */
export function createEdge({
  fromId,
  toId,
  relation = "related",
  strength = 0.8,
  edgeType = 0,
  scope = undefined,
}) {
  return {
    id: uuid(),
    fromId,
    toId,
    relation,
    strength: Math.max(0, Math.min(1, strength)),
    edgeType,
    createdTime: Date.now(),
    // Graphiti Trường chuỗi thời gian được gợi mở
    validAt: Date.now(), // Thời gian mối quan hệ có hiệu lực
    invalidAt: null, // Thời gian mối quan hệ hết hiệu lực (null = Hiện tại có hiệu lực)
    expiredAt: null, // Thời gian hết hạn do hệ thống đánh dấu
    scope: normalizeMemoryScope(scope),
  };
}

/**
 * Thêm cạnh vào biểu đồ (kiểm tra sự tồn tại của nút)
 * @param {GraphState} graph
 * @param {object} edge
 * @returns {object|null} Cạnh được thêm hoặc null
 */
export function addEdge(graph, edge) {
  const from = getNode(graph, edge.fromId);
  const to = getNode(graph, edge.toId);
  if (!from || !to) return null;
  if (edge.fromId === edge.toId) return null;

  const isCurrentEdgeValid = (candidate) => {
    if (candidate.invalidAt) return false;
    if (candidate.expiredAt) return false;
    return true;
  };

  // Loại bỏ trùng lặp đối với các cạnh hiện tại có hiệu lực; giữ lại các cạnh lịch sử, tránh lịch sử làm ô nhiễm tìm kiếm hiện tại
  const existing = graph.edges.find(
    (e) =>
      e.fromId === edge.fromId &&
      e.toId === edge.toId &&
      e.relation === edge.relation &&
      JSON.stringify(normalizeMemoryScope(e.scope)) ===
        JSON.stringify(normalizeMemoryScope(edge.scope)) &&
      isCurrentEdgeValid(e),
  );
  if (existing) {
    existing.strength = Math.max(existing.strength, edge.strength ?? 0);
    existing.validAt = Math.max(
      existing.validAt || 0,
      edge.validAt || Date.now(),
    );
    if (edge.invalidAt) {
      existing.invalidAt = edge.invalidAt;
    }
    if (edge.expiredAt) {
      existing.expiredAt = edge.expiredAt;
    }
    return existing;
  }

  graph.edges.push(edge);
  return edge;
}

/**
 * Xóa cạnh
 * @param {GraphState} graph
 * @param {string} edgeId
 * @returns {boolean}
 */
export function removeEdge(graph, edgeId) {
  const idx = graph.edges.findIndex((e) => e.id === edgeId);
  if (idx === -1) return false;
  graph.edges.splice(idx, 1);
  return true;
}

/**
 * Lấy tất cả các cạnh ra của nút
 * @param {GraphState} graph
 * @param {string} nodeId
 * @returns {object[]}
 */
export function getOutEdges(graph, nodeId) {
  return graph.edges.filter((e) => e.fromId === nodeId);
}

/**
 * Lấy tất cả các cạnh vào của nút
 * @param {GraphState} graph
 * @param {string} nodeId
 * @returns {object[]}
 */
export function getInEdges(graph, nodeId) {
  return graph.edges.filter((e) => e.toId === nodeId);
}

/**
 * Lấy tất cả các cạnh kết nối với nút (vào+Ra)
 * @param {GraphState} graph
 * @param {string} nodeId
 * @returns {object[]}
 */
export function getNodeEdges(graph, nodeId) {
  return graph.edges.filter((e) => e.fromId === nodeId || e.toId === nodeId);
}

// ==================== Hỗ trợ truy vấn ====================

/**
 * Xây dựng danh sách kề (dùng cho công cụ khuếch tán)
 * @param {GraphState} graph
 * @returns {Map<string, Array<{targetId: string, strength: number, edgeType: number}>>}
 */
export function buildAdjacencyMap(graph) {
  const adj = new Map();
  const activeNodeIds = new Set(
    graph.nodes.filter((node) => !node.archived).map((node) => node.id),
  );

  for (const edge of graph.edges) {
    if (!isEdgeActive(edge)) continue;
    if (!activeNodeIds.has(edge.fromId) || !activeNodeIds.has(edge.toId)) {
      continue;
    }

    if (!adj.has(edge.fromId)) adj.set(edge.fromId, []);
    adj.get(edge.fromId).push({
      targetId: edge.toId,
      strength: edge.strength,
      edgeType: edge.edgeType,
    });

    if (!adj.has(edge.toId)) adj.set(edge.toId, []);
    adj.get(edge.toId).push({
      targetId: edge.fromId,
      strength: edge.strength,
      edgeType: edge.edgeType,
    });
  }

  return adj;
}

/**
 * Xây dựng danh sách kề nhận biết chuỗi thời gian (lọc các cạnh hết hiệu lực)
 * Graphiti Gợi mở: Chỉ bao gồm "hiện tại có hiệu lực" các cạnh
 * @param {GraphState} graph
 * @returns {Map}
 */
export function buildTemporalAdjacencyMap(graph, options = {}) {
  const adj = new Map();
  adj.syntheticEdgeCount = 0;
  const activeNodeIds = new Set(
    graph.nodes.filter((node) => !node.archived).map((node) => node.id),
  );
  const includeTemporalLinks = options.includeTemporalLinks !== false;
  const temporalLinkStrength = Math.max(
    0,
    Math.min(1, Number(options.temporalLinkStrength) || 0.2),
  );

  for (const edge of graph.edges) {
    if (!isEdgeActive(edge)) continue;
    if (!activeNodeIds.has(edge.fromId) || !activeNodeIds.has(edge.toId)) {
      continue;
    }

    addAdjacencyPair(adj, edge.fromId, edge.toId, edge.strength, edge.edgeType);
  }

  if (includeTemporalLinks && temporalLinkStrength > 0) {
    const activeNodes = graph.nodes.filter(
      (node) => !node.archived && activeNodeIds.has(node.id),
    );
    const seenPairs = new Set();

    for (const node of activeNodes) {
      for (const neighborId of [node.prevId, node.nextId]) {
        if (!neighborId || !activeNodeIds.has(neighborId)) continue;
        const key = [node.id, neighborId].sort().join("::");
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        addAdjacencyPair(adj, node.id, neighborId, temporalLinkStrength, 0);
        adj.syntheticEdgeCount += 1;
      }
    }
  }

  return adj;
}

function addAdjacencyPair(adj, fromId, toId, strength, edgeType) {
  if (!adj.has(fromId)) adj.set(fromId, []);
  adj.get(fromId).push({
    targetId: toId,
    strength,
    edgeType,
  });

  if (!adj.has(toId)) adj.set(toId, []);
  adj.get(toId).push({
    targetId: fromId,
    strength,
    edgeType,
  });
}

function isEdgeActive(edge, now = Date.now()) {
  if (!edge) return false;
  if (edge.invalidAt && edge.invalidAt <= now) return false;
  if (edge.expiredAt && edge.expiredAt <= now) return false;
  return true;
}

/**
 * Đánh dấu cạnh là vô hiệu hóa (không xóa, giữ lại lịch sử)
 * @param {object} edge
 */
export function invalidateEdge(edge) {
  if (!edge) return;
  if (!edge.invalidAt) {
    edge.invalidAt = Date.now();
  }
}

/**
 * Lấy thông tin thống kê của biểu đồ
 * @param {GraphState} graph
 * @returns {object}
 */
export function getGraphStats(graph) {
  const activeNodes = graph.nodes.filter((n) => !n.archived);
  const archivedNodes = graph.nodes.filter((n) => n.archived);
  const typeCounts = {};
  for (const node of activeNodes) {
    typeCounts[node.type] = (typeCounts[node.type] || 0) + 1;
  }

  return {
    totalNodes: graph.nodes.length,
    activeNodes: activeNodes.length,
    archivedNodes: archivedNodes.length,
    totalEdges: graph.edges.length,
    lastProcessedSeq: graph.lastProcessedSeq,
    typeCounts,
  };
}

// ==================== Tuần tự hóa ====================

/**
 * Tuần tự hóa trạng thái biểu đồ thành JSON Chuỗi
 * @param {GraphState} graph
 * @returns {string}
 */
export function serializeGraph(graph) {
  return JSON.stringify(graph);
}

/**
 * Từ JSON Giải tuần tự hóa trạng thái biểu đồ
 * @param {string} json
 * @returns {GraphState}
 */
export function deserializeGraph(json) {
  try {
    const data = typeof json === "string" ? JSON.parse(json) : json;

    if (!data || data.version === undefined) {
      return createEmptyGraph();
    }

    if (data.version < GRAPH_VERSION) {
      console.log(`[ST-BME] Di chuyển phiên bản biểu đồ v${data.version} → v${GRAPH_VERSION}`);

      if (data.version < 2 && data.edges) {
        for (const edge of data.edges) {
          if (edge.validAt === undefined)
            edge.validAt = edge.createdTime || Date.now();
          if (edge.invalidAt === undefined) edge.invalidAt = null;
          if (edge.expiredAt === undefined) edge.expiredAt = null;
        }
      }

      if (data.version < 3) {
        if (typeof data.lastProcessedSeq !== "number") {
          data.lastProcessedSeq = -1;
        }
        for (const node of data.nodes || []) {
          if (!Array.isArray(node.seqRange)) {
            const seq = Number.isFinite(node.seq) ? node.seq : 0;
            node.seqRange = [seq, seq];
          }
        }
      }

      if (data.version < 4) {
        data.historyState = {
          ...createDefaultHistoryState(),
          ...(data.historyState || {}),
          lastProcessedAssistantFloor: Number.isFinite(data.lastProcessedSeq)
            ? data.lastProcessedSeq
            : -1,
        };
        data.vectorIndexState = {
          ...createDefaultVectorIndexState(),
          ...(data.vectorIndexState || {}),
          dirty: true,
          lastWarning: "Biểu đồ phiên bản cũ đã được di chuyển, cần tái tạo trạng thái hoạt động của vector",
        };
        data.batchJournal = Array.isArray(data.batchJournal)
          ? data.batchJournal
          : createDefaultBatchJournal();
      }

      if (data.version < 5) {
        data.historyState = {
          ...createDefaultHistoryState(),
          ...(data.historyState || {}),
          extractionCount: Number.isFinite(data?.historyState?.extractionCount)
            ? data.historyState.extractionCount
            : 0,
          lastMutationSource: String(
            data?.historyState?.lastMutationSource || "",
          ),
        };
        data.batchJournal = Array.isArray(data.batchJournal)
          ? data.batchJournal
          : createDefaultBatchJournal();
      }

      if (data.version < 6) {
        for (const node of data.nodes || []) {
          node.scope = normalizeMemoryScope(node?.scope);
        }
        for (const edge of data.edges || []) {
          edge.scope = normalizeMemoryScope(edge?.scope);
        }
      }

      data.version = GRAPH_VERSION;
    }

    data.nodes = (data.nodes || []).map((node) => {
      const seq = Number.isFinite(node.seq) ? node.seq : 0;
      return {
        level: 0,
        parentId: null,
        childIds: [],
        accessCount: 0,
        lastAccessTime: node.createdTime || Date.now(),
        prevId: null,
        nextId: null,
        clusters: [],
        ...node,
        seq,
        seqRange: Array.isArray(node.seqRange) ? node.seqRange : [seq, seq],
        scope: normalizeNodeMemoryScope(node),
      };
    });
    data.edges = (data.edges || []).map((edge) => {
      const normalizedEdge = {
        createdTime: Date.now(),
        validAt: edge?.createdTime || Date.now(),
        invalidAt: null,
        expiredAt: null,
        ...edge,
      };
      normalizedEdge.scope = normalizeEdgeMemoryScope(normalizedEdge);
      return normalizedEdge;
    });
    data.lastProcessedSeq = Number.isFinite(data.lastProcessedSeq)
      ? data.lastProcessedSeq
      : -1;
    data.lastRecallResult = Array.isArray(data.lastRecallResult)
      ? data.lastRecallResult
      : null;
    data.historyState = {
      ...createDefaultHistoryState(),
      ...(data.historyState || {}),
      lastProcessedAssistantFloor: Number.isFinite(
        data?.historyState?.lastProcessedAssistantFloor,
      )
        ? data.historyState.lastProcessedAssistantFloor
        : data.lastProcessedSeq,
      extractionCount: Number.isFinite(data?.historyState?.extractionCount)
        ? data.historyState.extractionCount
        : 0,
      lastMutationSource: String(data?.historyState?.lastMutationSource || ""),
    };
    data.vectorIndexState = {
      ...createDefaultVectorIndexState(data?.historyState?.chatId || ""),
      ...(data.vectorIndexState || {}),
    };
    data.batchJournal = Array.isArray(data.batchJournal)
      ? data.batchJournal
      : createDefaultBatchJournal();

    return normalizeGraphRuntimeState(data, data?.historyState?.chatId || "");
  } catch (e) {
    console.error("[ST-BME] Giải tuần tự hóa biểu đồ thất bại:", e);
    return createEmptyGraph();
  }
}

/**
 * Xuất dữ liệu biểu đồ (không bao gồm embedding để giảm kích thước)
 * @param {GraphState} graph
 * @returns {string} JSON Chuỗi
 */
export function exportGraph(graph) {
  const exportData = {
    ...graph,
    historyState: {
      ...createDefaultHistoryState(graph?.historyState?.chatId || ""),
      lastProcessedAssistantFloor:
        graph?.historyState?.lastProcessedAssistantFloor ??
        graph?.lastProcessedSeq ??
        -1,
    },
    vectorIndexState: {
      ...createDefaultVectorIndexState(graph?.historyState?.chatId || ""),
      dirty: true,
      lastWarning: "Xuất biểu đồ không bao gồm chỉ mục vector khi chạy",
    },
    batchJournal: createDefaultBatchJournal(),
    nodes: graph.nodes.map((n) => ({ ...n, embedding: null })),
  };
  return JSON.stringify(exportData, null, 2);
}

/**
 * Nhập dữ liệu biểu đồ
 * @param {string} json
 * @returns {GraphState}
 */
export function importGraph(json) {
  const graph = normalizeGraphRuntimeState(deserializeGraph(json));
  // Các nút đã nhập cần được tạo lại embedding
  for (const node of graph.nodes) {
    node.embedding = null;
  }
  graph.batchJournal = createDefaultBatchJournal();
  graph.historyState.processedMessageHashes = {};
  graph.historyState.historyDirtyFrom = null;
  graph.vectorIndexState.hashToNodeId = {};
  graph.vectorIndexState.nodeToHash = {};
  graph.vectorIndexState.dirty = true;
  graph.vectorIndexState.lastWarning = "Sau khi nhập biểu đồ cần tái tạo chỉ mục vector";
  return graph;
}
