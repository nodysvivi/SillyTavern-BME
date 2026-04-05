// ST-BME: Prompt Mô-đun chèn vào
// Định dạng kết quả tìm kiếm thành bảng và chèn vào LLM trong ngữ cảnh

import { getSchemaType } from "./schema.js";

/**
 * Chuyển đổi kết quả tìm kiếm thành văn bản chèn vào
 *
 * @param {object} retrievalResult - retriever.retrieve() giá trị trả về của
 * @param {object[]} schema - Loại nút Schema
 * @returns {string} Văn bản chèn vào
 */
export function formatInjection(retrievalResult, schema) {
  const { coreNodes, recallNodes, groupedRecallNodes, scopeBuckets } =
    retrievalResult;
  const parts = [];
  const appended = new Set();

  if (scopeBuckets && typeof scopeBuckets === "object") {
    appendScopeSection(
      parts,
      "[Memory - Character POV]",
      scopeBuckets.characterPov,
      schema,
      appended,
    );
    appendScopeSection(
      parts,
      "[Memory - User POV / Not Character Facts]",
      scopeBuckets.userPov,
      schema,
      appended,
      "Đây là người dùng/Ký ức chủ quan từ phía người chơi, không đồng nghĩa với sự thật mà nhân vật đã biết; chỉ có thể dùng làm tài liệu tham khảo cho mối quan hệ, lời hứa, cảm xúc và bối cảnh tương tác dài hạn.",
    );
    appendScopeSection(
      parts,
      "[Memory - Objective / Current Region]",
      scopeBuckets.objectiveCurrentRegion,
      schema,
      appended,
    );
    appendScopeSection(
      parts,
      "[Memory - Objective / Global]",
      scopeBuckets.objectiveGlobal,
      schema,
      appended,
    );

    if (parts.length > 0) {
      return parts.join("\n");
    }
  }

  // ========== Core Chèn vào thường trực ==========
  if (coreNodes.length > 0) {
    parts.push("[Memory - Core]");

    const grouped = groupByType(coreNodes);

    for (const [typeId, nodes] of grouped) {
      const typeDef = getSchemaType(schema, typeId);
      if (!typeDef) continue;

      const table = formatTable(nodes, typeDef, appended);
      if (table) parts.push(table);
    }
  }

  // ========== Recall Chèn vào gợi nhớ ==========
  if (recallNodes.length > 0) {
    parts.push("");
    parts.push("[Memory - Recalled]");

    const buckets = groupedRecallNodes || {
      state: recallNodes.filter(
        (n) => n.type === "character" || n.type === "location",
      ),
      episodic: recallNodes.filter(
        (n) => n.type === "event" || n.type === "thread",
      ),
      reflective: recallNodes.filter(
        (n) => n.type === "reflection" || n.type === "synopsis",
      ),
      rule: recallNodes.filter((n) => n.type === "rule"),
      other: recallNodes.filter(
        (n) =>
          ![
            "character",
            "location",
            "event",
            "thread",
            "reflection",
            "synopsis",
            "rule",
          ].includes(n.type),
      ),
    };

    appendBucket(parts, "Ký ức trạng thái hiện tại", buckets.state, schema, appended);
    appendBucket(parts, "Ký ức sự kiện tình huống", buckets.episodic, schema, appended);
    appendBucket(parts, "Phản tư và điểm neo dài hạn", buckets.reflective, schema, appended);
    appendBucket(parts, "Quy tắc và ràng buộc", buckets.rule, schema, appended);
    appendBucket(parts, "Ký ức liên kết khác", buckets.other, schema, appended);
  }

  return parts.join("\n");
}

function appendScopeSection(parts, title, nodes, schema, appended, note = "") {
  if (!Array.isArray(nodes) || nodes.length === 0) return;
  if (parts.length > 0) {
    parts.push("");
  }
  parts.push(title);
  if (note) {
    parts.push(note);
  }

  const grouped = groupByType(nodes);
  for (const [typeId, groupedNodes] of grouped) {
    const typeDef = getSchemaType(schema, typeId);
    if (!typeDef) continue;
    const table = formatTable(groupedNodes, typeDef, appended);
    if (table) parts.push(table);
  }
}

/**
 * Nhóm các nút theo loại
 */
function groupByType(nodes) {
  const map = new Map();
  for (const node of nodes) {
    if (!map.has(node.type)) map.set(node.type, []);
    map.get(node.type).push(node);
  }
  return map;
}

function appendBucket(parts, title, nodes, schema, appended) {
  if (!nodes || nodes.length === 0) return;
  parts.push(`## ${title}`);

  const grouped = groupByType(nodes);
  for (const [typeId, groupedNodes] of grouped) {
    const typeDef = getSchemaType(schema, typeId);
    if (!typeDef) continue;

    const table = formatTable(groupedNodes, typeDef, appended);
    if (table) parts.push(table);
  }
}

/**
 * Định dạng các nút cùng loại thành Markdown Bảng
 */
function formatTable(nodes, typeDef, appended = new Set()) {
  if (!Array.isArray(nodes) || nodes.length === 0) return "";

  const uniqueNodes = nodes.filter((node) => {
    if (!node?.id || appended.has(node.id)) return false;
    appended.add(node.id);
    return true;
  });

  if (uniqueNodes.length === 0) return "";

  // Xác định các cột cần hiển thị (các cột có dữ liệu thực tế)
  const activeCols = typeDef.columns.filter((col) =>
    uniqueNodes.some(
      (n) => n.fields?.[col.name] != null && n.fields[col.name] !== "",
    ),
  );

  if (activeCols.length === 0) return "";

  // Tiêu đề bảng
  const header = `| ${activeCols.map((c) => c.name).join(" | ")} |`;
  const separator = `| ${activeCols.map(() => "---").join(" | ")} |`;

  // Hàng dữ liệu
  const rows = uniqueNodes.map((node) => {
    const cells = activeCols.map((col) => {
      const val = node.fields?.[col.name] ?? "";
      // Thoát ký tự ống (pipe), giới hạn độ dài ô
      return String(val)
        .replace(/\|/g, "\\|")
        .replace(/\n/g, " ")
        .slice(0, 200);
    });
    return `| ${cells.join(" | ")} |`;
  });

  return `${typeDef.tableName}:\n${header}\n${separator}\n${rows.join("\n")}`;
}

/**
 * Lấy tổng số lời nhắc chèn vào token Ước tính
 * Ước tính sơ bộ:1 cái token ≈ 2 ký tự tiếng Trung hoặc 4 ký tự tiếng Anh
 *
 * @param {string} injectionText
 * @returns {number} Ước tính token số
 */
export function estimateTokens(injectionText) {
  if (!injectionText) return 0;
  // Ước tính đơn giản: tiếng Trung 2 ký tự/token，tiếng Anh 4 ký tự/token
  const cnChars = (injectionText.match(/[\u4e00-\u9fff]/g) || []).length;
  const otherChars = injectionText.length - cnChars;
  return Math.ceil(cnChars / 2 + otherChars / 4);
}
