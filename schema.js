// ST-BME: Loại nút Schema Định nghĩa
// Định nghĩa loại nút, trường, chiến lược chèn vào và cấu hình nén được hỗ trợ trong biểu đồ

/**
 * Chế độ nén
 */
export const COMPRESSION_MODE = {
  NONE: "none",
  HIERARCHICAL: "hierarchical",
};

/**
 * Loại nút mặc định Schema
 * Mỗi loại định nghĩa:
 * - id: Định danh duy nhất
 * - label: Tên hiển thị
 * - tableName: Tên bảng khi chèn vào
 * - columns: Danh sách trường [{name, hint, required}]
 * - alwaysInject: Có chèn vào thường trực không (true=Core, false=cần gợi nhớ)
 * - latestOnly: Có chỉ giữ lại phiên bản mới nhất không (dùng cho nhân vật/địa điểm và các thực thể khác cập nhật theo thời gian)
 * - forceUpdate: Mỗi lần trích xuất có bắt buộc tạo ra loại nút này không
 * - compression: Cấu hình nén
 */
export const DEFAULT_NODE_SCHEMA = [
  {
    id: "event",
    label: "Sự kiện",
    tableName: "event_table",
    columns: [
      { name: "title", hint: "Tên sự kiện ngắn (đề xuất 6-18 chữ, dùng để hiển thị biểu đồ)", required: false },
      { name: "summary", hint: "Tóm tắt sự kiện, bao gồm quan hệ nhân quả và kết quả", required: true },
      { name: "participants", hint: "Tên nhân vật tham gia, phân cách bằng dấu phẩy", required: false },
      {
        name: "status",
        hint: "Trạng thái sự kiện:ongoing/resolved/blocked",
        required: false,
      },
    ],
    alwaysInject: true,
    latestOnly: false,
    forceUpdate: true,
    compression: {
      mode: COMPRESSION_MODE.HIERARCHICAL,
      threshold: 9,
      fanIn: 3,
      maxDepth: 10,
      keepRecentLeaves: 6,
      instruction:
        "Nén nút sự kiện thành tóm tắt cột mốc cốt truyện có giá trị cao. Giữ lại quan hệ nhân quả, kết quả không thể đảo ngược và các tình tiết chưa giải quyết.",
    },
  },
  {
    id: "character",
    label: "Nhân vật",
    tableName: "character_table",
    columns: [
      { name: "name", hint: "Tên nhân vật (chỉ tên chuẩn)", required: true },
      { name: "traits", hint: "Đặc điểm tính cách và dấu hiệu ngoại hình ổn định", required: false },
      { name: "state", hint: "Trạng thái hoặc hoàn cảnh hiện tại", required: false },
      { name: "goal", hint: "Mục tiêu hoặc động cơ hiện tại", required: false },
      { name: "inventory", hint: "Vật phẩm quan trọng mang theo hoặc sở hữu", required: false },
      { name: "core_note", hint: "Ghi chú quan trọng đáng nhớ lâu dài", required: false },
    ],
    alwaysInject: false,
    latestOnly: true,
    forceUpdate: false,
    compression: {
      mode: COMPRESSION_MODE.NONE,
      threshold: 0,
      fanIn: 0,
      maxDepth: 0,
      keepRecentLeaves: 0,
      instruction: "",
    },
  },
  {
    id: "location",
    label: "Địa điểm",
    tableName: "location_table",
    columns: [
      { name: "name", hint: "Tên địa điểm (chỉ tên chuẩn)", required: true },
      { name: "state", hint: "Trạng thái hoặc điều kiện môi trường hiện tại", required: false },
      { name: "features", hint: "Đặc điểm, tài nguyên hoặc dịch vụ quan trọng", required: false },
      { name: "danger", hint: "Mức độ nguy hiểm hoặc mối đe dọa", required: false },
    ],
    alwaysInject: false,
    latestOnly: true,
    forceUpdate: false,
    compression: {
      mode: COMPRESSION_MODE.NONE,
      threshold: 0,
      fanIn: 0,
      maxDepth: 0,
      keepRecentLeaves: 0,
      instruction: "",
    },
  },
  {
    id: "rule",
    label: "Quy tắc",
    tableName: "rule_table",
    columns: [
      { name: "title", hint: "Tên quy tắc ngắn", required: true },
      { name: "constraint", hint: "Nội dung quy tắc không thể vi phạm", required: true },
      { name: "scope", hint: "Phạm vi áp dụng/Cảnh", required: false },
      {
        name: "status",
        hint: "Tính hợp lệ hiện tại:active/suspended/revoked",
        required: false,
      },
    ],
    alwaysInject: true,
    latestOnly: false,
    forceUpdate: false,
    compression: {
      mode: COMPRESSION_MODE.NONE,
      threshold: 0,
      fanIn: 0,
      maxDepth: 0,
      keepRecentLeaves: 0,
      instruction: "",
    },
  },
  {
    id: "thread",
    label: "Cốt truyện chính",
    tableName: "thread_table",
    columns: [
      { name: "title", hint: "Tên cốt truyện chính", required: true },
      { name: "summary", hint: "Tóm tắt tiến độ hiện tại", required: false },
      {
        name: "status",
        hint: "Trạng thái:active/completed/abandoned",
        required: false,
      },
    ],
    alwaysInject: true,
    latestOnly: false,
    forceUpdate: false,
    compression: {
      mode: COMPRESSION_MODE.HIERARCHICAL,
      threshold: 6,
      fanIn: 3,
      maxDepth: 5,
      keepRecentLeaves: 3,
      instruction: "Nén nút cốt truyện chính thành tóm tắt tiến độ theo giai đoạn. Giữ lại bước ngoặt quan trọng và mục tiêu hiện tại.",
    },
  },
  // ====== v2 Thêm loại nút mới ======
  {
    id: "synopsis",
    label: "Tóm tắt toàn cục",
    tableName: "synopsis_table",
    columns: [
      {
        name: "summary",
        hint: "Tóm tắt toàn cục của câu chuyện hiện tại (tóm tắt diễn biến)",
        required: true,
      },
      { name: "scope", hint: "Phạm vi tầng mà tóm tắt bao phủ", required: false },
    ],
    alwaysInject: true, // Chèn vào thường trực (MemoRAG Gợi mở)
    latestOnly: true, // Chỉ giữ lại phiên bản mới nhất
    forceUpdate: false,
    compression: {
      mode: COMPRESSION_MODE.NONE,
      threshold: 0,
      fanIn: 0,
      maxDepth: 0,
      keepRecentLeaves: 0,
      instruction: "",
    },
  },
  {
    id: "reflection",
    label: "Phản tư",
    tableName: "reflection_table",
    columns: [
      { name: "insight", hint: "Phản tư siêu nhận thức về hành vi của nhân vật hoặc tình tiết", required: true },
      { name: "trigger", hint: "Sự kiện kích hoạt phản tư/Mâu thuẫn", required: false },
      { name: "suggestion", hint: "Đề xuất cho cốt truyện tiếp theo", required: false },
    ],
    alwaysInject: false, // Cần được gợi nhớ
    latestOnly: false,
    forceUpdate: false,
    compression: {
      mode: COMPRESSION_MODE.HIERARCHICAL,
      threshold: 6,
      fanIn: 3,
      maxDepth: 3,
      keepRecentLeaves: 3,
      instruction: "Hợp nhất các mục phản tư thành nguyên tắc hướng dẫn cốt truyện cấp cao.",
    },
  },
  {
    id: "pov_memory",
    label: "Ký ức chủ quan",
    tableName: "pov_memory_table",
    columns: [
      { name: "summary", hint: "Góc nhìn này ghi nhớ sự việc này như thế nào", required: true },
      { name: "belief", hint: "Cô ấy/Anh ấy nghĩ chuyện gì đã xảy ra", required: false },
      { name: "emotion", hint: "Phản ứng cảm xúc chủ quan", required: false },
      { name: "attitude", hint: "Thái độ đối với nhân vật hoặc sự kiện", required: false },
      {
        name: "certainty",
        hint: "Độ chắc chắn:certain/unsure/mistaken",
        required: false,
      },
      { name: "about", hint: "Đối tượng liên kết hoặc thẻ tham chiếu", required: false },
    ],
    alwaysInject: false,
    latestOnly: false,
    forceUpdate: false,
    compression: {
      mode: COMPRESSION_MODE.HIERARCHICAL,
      threshold: 8,
      fanIn: 3,
      maxDepth: 4,
      keepRecentLeaves: 4,
      instruction:
        "Nén các ký ức chủ quan dưới cùng một góc nhìn, cùng một nhân vật thành tóm tắt ký ức góc nhìn thứ nhất ổn định hơn, giữ lại những hiểu lầm, cảm xúc và sự thay đổi thái độ.",
    },
  },
];

/**
 * Loại mối quan hệ được chuẩn hóa
 */
export const RELATION_TYPES = [
  "related", // Liên kết chung
  "involved_in", // Tham gia sự kiện
  "occurred_at", // Xảy ra tại địa điểm
  "advances", // Thúc đẩy cốt truyện chính
  "updates", // Cập nhật trạng thái thực thể
  "contradicts", // Mâu thuẫn/Xung đột (dùng để ức chế cạnh)
  "evolves", // A-MEM Liên kết tiến hóa (mới→cũ)
  "temporal_update", // Cập nhật theo trình tự thời gian (Graphiti：trạng thái mới thay thế trạng thái cũ)
];

/**
 * Xác minh Schema Tính hợp lệ của cấu hình
 * @param {Array} schema
 * @returns {{valid: boolean, errors: string[]}}
 */
export function validateSchema(schema) {
  const errors = [];

  if (!Array.isArray(schema) || schema.length === 0) {
    errors.push("Schema Phải là mảng không rỗng");
    return { valid: false, errors };
  }

  const ids = new Set();
  const tableNames = new Set();

  for (const type of schema) {
    if (!type || typeof type !== "object") {
      errors.push("Schema Định nghĩa loại phải là đối tượng");
      continue;
    }

    if (!type.id || typeof type.id !== "string") {
      errors.push("Mỗi loại phải có id");
      continue;
    }

    if (ids.has(type.id)) {
      errors.push(`Loại ID Trùng lặp:${type.id}`);
    }
    ids.add(type.id);

    if (!type.label || typeof type.label !== "string") {
      errors.push(`Loại ${type.id}：Thiếu label`);
    }

    if (!type.tableName || typeof type.tableName !== "string") {
      errors.push(`Loại ${type.id}：Thiếu tableName`);
    } else if (tableNames.has(type.tableName)) {
      errors.push(`Trùng lặp tên bảng:${type.tableName}`);
    } else {
      tableNames.add(type.tableName);
    }

    if (!Array.isArray(type.columns) || type.columns.length === 0) {
      errors.push(`Loại ${type.id}：Cần ít nhất một cột`);
      continue;
    }

    const columnNames = new Set();
    for (const column of type.columns) {
      if (!column?.name || typeof column.name !== "string") {
        errors.push(`Loại ${type.id}：Tồn tại thiếu name định nghĩa cột của`);
        continue;
      }
      if (columnNames.has(column.name)) {
        errors.push(`Loại ${type.id}：Trùng lặp tên cột ${column.name}`);
      }
      columnNames.add(column.name);
    }

    const hasRequired = type.columns.some((c) => c?.required);
    if (!hasRequired) {
      errors.push(`Loại ${type.id}：Cần ít nhất một required Cột`);
    }

    if (type.latestOnly) {
      const hasPrimaryLikeField = ["name", "title", "summary"].some(
        (fieldName) =>
          type.columns.some((column) => column?.name === fieldName),
      );
      if (!hasPrimaryLikeField) {
        errors.push(
          `Loại ${type.id}：latestOnly Loại cần ít nhất name/title/summary một trong số đó làm trường định danh chính`,
        );
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Lấy Schema định nghĩa của một loại nào đó trong
 * @param {Array} schema
 * @param {string} typeId
 * @returns {object|null}
 */
export function getSchemaType(schema, typeId) {
  return schema.find((t) => t.id === typeId) || null;
}
