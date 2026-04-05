// ST-BME: Mô-đun động lực học ký ức
// Thực hiện tăng cường truy cập, suy giảm theo thời gian, chấm điểm hỗn hợp — Đến từ PeroCore Đổi mới cốt lõi của

/**
 * Tăng cường truy cập: Nút được gợi nhớ/Gọi khi chèn vào
 * - accessCount += 1
 * - importance += 0.1（Giới hạn trên 10）
 * - lastAccessTime Cập nhật
 *
 * @param {object} node
 */
export function reinforceAccess(node) {
    node.accessCount = (node.accessCount || 0) + 1;
    node.importance = Math.min(10, (node.importance || 5) + 0.1);
    node.lastAccessTime = Date.now();
}

/**
 * Tính toán hệ số suy giảm theo thời gian
 * Sử dụng suy giảm logarit (PeroCore phương thức) thay vì suy giảm theo số mũ:
 * factor = 0.8 + 0.2 / (1 + ln(1 + Δt_days))
 *
 * Đặc điểm: Ký ức lâu đời nhưng quan trọng sẽ không biến mất nhanh chóng
 * - Δt = 0 Ngày → factor = 1.0
 * - Δt = 1 Ngày → factor ≈ 0.93
 * - Δt = 7 Ngày → factor ≈ 0.89
 * - Δt = 30 Ngày → factor ≈ 0.85
 * - Δt = 365 Ngày → factor ≈ 0.83
 *
 * @param {number} createdTime - Dấu thời gian tạo(ms)
 * @param {number} [now] - Dấu thời gian hiện tại(ms)
 * @returns {number} Hệ số suy giảm [0.8, 1.0]
 */
export function timeDecayFactor(createdTime, now = Date.now()) {
    const deltaDays = Math.max(0, (now - createdTime) / (1000 * 60 * 60 * 24));
    return 0.8 + 0.2 / (1 + Math.log(1 + deltaDays));
}

/**
 * Công thức chấm điểm hỗn hợp
 * FinalScore = (GraphScore×α + VecScore×β + ImportanceNorm×γ) × TimeDecay
 *
 * Trọng số mặc định:α=0.6, β=0.3, γ=0.1
 *
 * @param {object} params
 * @param {number} params.graphScore - Điểm năng lượng khuếch tán biểu đồ [0, 2]
 * @param {number} params.vectorScore - Độ tương đồng vector [0, 1]
 * @param {number} params.importance - Độ quan trọng của nút [0, 10]
 * @param {number} params.createdTime - Thời gian tạo nút
 * @param {object} [weights] - Cấu hình trọng số
 * @returns {number} Điểm cuối cùng
 */
export function hybridScore({
    graphScore = 0,
    vectorScore = 0,
    lexicalScore = 0,
    importance = 5,
    createdTime = Date.now(),
}, weights = {}) {
    const alpha = weights.graphWeight ?? 0.6;
    const beta = weights.vectorWeight ?? 0.3;
    const gamma = weights.importanceWeight ?? 0.1;
    const delta = weights.lexicalWeight ?? 0;

    // Chuẩn hóa
    const normGraph = Math.max(0, Math.min(1, graphScore / 2.0)); // PEDSA Phạm vi năng lượng [-2, 2] → [0, 1]
    const normVec = Math.max(0, Math.min(1, vectorScore));
    const normLexical = Math.max(0, Math.min(1, lexicalScore));
    const normImportance = Math.max(0, Math.min(1, importance / 10.0));
    const totalWeight = Math.max(
        1e-6,
        Math.max(0, alpha) + Math.max(0, beta) + Math.max(0, gamma) + Math.max(0, delta),
    );

    const baseScore =
        (normGraph * alpha +
            normVec * beta +
            normLexical * delta +
            normImportance * gamma) /
        totalWeight;
    const decay = timeDecayFactor(createdTime);

    return baseScore * decay;
}

/**
 * Suy giảm trọng số cạnh: Các cạnh lâu ngày không được kích hoạt sẽ giảm cường độ
 * Chỉ giảm đến mức thấp nhất 0.1，Sẽ không về không
 *
 * @param {object[]} edges
 * @param {Set<string>} activatedEdgeIds - Cạnh được kích hoạt gần đây (xuất hiện trên đường dẫn khuếch tán) ID
 * @param {number} [decayRate=0.02] - Lượng suy giảm mỗi lần gọi
 */
export function decayEdgeWeights(edges, activatedEdgeIds = new Set(), decayRate = 0.02) {
    for (const edge of edges) {
        if (activatedEdgeIds.has(edge.id)) {
            // Cạnh được kích hoạt sẽ tăng cường nhẹ
            edge.strength = Math.min(1.0, edge.strength + decayRate * 0.5);
        } else {
            // Cạnh không được kích hoạt sẽ suy giảm nhẹ
            edge.strength = Math.max(0.1, edge.strength - decayRate);
        }
    }
}

/**
 * Thực hiện tăng cường truy cập hàng loạt cho các nút được chọn
 * @param {object[]} nodes - Danh sách các nút được gợi nhớ
 */
export function reinforceAccessBatch(nodes) {
    for (const node of nodes) {
        reinforceAccess(node);
    }
}
