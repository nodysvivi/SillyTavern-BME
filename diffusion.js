// ST-BME: JS Bản PEDSA Động cơ kích hoạt khuếch tán
// Từ PeroCore Của Rust CognitiveGraphEngine Chuyển thuật toán cốt lõi sang thuần JS
// Thích ứng ST Cảnh (<1 vạn nút, không cần song song/SIMD）

/**
 * PEDSA Động cơ kích hoạt khuếch tán
 *
 * Thuật toán:Parallel Energy-Decay Spreading Activation
 * Bản chất: Mô hình truyền năng lượng trên đồ thị có hướng và có trọng số
 *
 * Công thức cốt lõi:
 *   E_{t+1}(j) = Σ_{i∈N(j)} E_t(i) × W_ij × D_decay
 *
 * Đặc điểm (giữ lại từ PeroCore）：
 * - Suy giảm năng lượng: Mỗi bước truyền nhân với hệ số suy giảm
 * - Cắt tỉa động: Mỗi bước chỉ giữ lại Top-K Nút hoạt động
 * - Cơ chế ức chế: Loại cạnh đặc biệt truyền năng lượng âm
 * - Kẹp năng lượng: Giới hạn trong [-2.0, 2.0] Phạm vi
 *
 * Với PeroCore Rust Sự khác biệt của phiên bản:
 * - Không có Rayon Song song (JS Đơn luồng,ST cảnh không cần)
 * - Không có u16 Lượng tử hóa (trực tiếp f64，bộ nhớ không phải là nút thắt)
 * - Không có SIMD（phép toán mảng thông thường)
 */

/**
 * Đánh dấu loại cạnh ức chế
 */
const INHIBIT_EDGE_TYPE = 255;

/**
 * Cấu hình mặc định
 */
const DEFAULT_OPTIONS = {
  maxSteps: 2, // Số bước khuếch tán tối đa
  decayFactor: 0.6, // Hệ số suy giảm mỗi bước
  topK: 100, // Số nút hoạt động tối đa được giữ lại mỗi bước
  minEnergy: 0.01, // Năng lượng hiệu dụng tối thiểu (thấp hơn giá trị này được xem là không hoạt động)
  maxEnergy: 2.0, // Giới hạn trên của năng lượng
  minEnergy_clamp: -2.0, // Giới hạn dưới của năng lượng (ức chế)
  teleportAlpha: 0.0, // PPR Xác suất kéo về
  inhibitMultiplier: 2.0, // Tỷ lệ truyền ngược của cạnh ức chế
};

/**
 * Thực thi PEDSA Kích hoạt khuếch tán
 *
 * @param {Map<string, Array<{targetId: string, strength: number, edgeType: number}>>} adjacencyMap
 *   Danh sách kề:nodeId → [{targetId, strength, edgeType}]
 *   Có thể thông qua graph.buildAdjacencyMap() Xây dựng
 *
 * @param {Array<{id: string, energy: number}>} seedNodes
 *   Nút hạt giống ban đầu và năng lượng của nó
 *   - Các nút trúng đích từ truy xuất vector:energy = vectorScore (0~1)
 *   - Nút điểm neo thực thể:energy = 2.0（giá trị tối đa)
 *
 * @param {object} [options] - Tùy chọn cấu hình
 *
 * @returns {Map<string, number>} Năng lượng cuối cùng của tất cả các nút được kích hoạt
 *   nodeId → energy（Giá trị dương=kích hoạt, giá trị âm=Ức chế)
 */
export function propagateActivation(adjacencyMap, seedNodes, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const teleportAlpha = clamp01(opts.teleportAlpha);

  /** @type {Map<string, number>} */
  let currentEnergy = new Map();
  /** @type {Map<string, number>} */
  const initialEnergy = new Map();

  for (const seed of seedNodes || []) {
    if (!seed?.id) continue;
    const clamped = clampEnergy(Number(seed.energy) || 0, opts);
    if (Math.abs(clamped) >= opts.minEnergy) {
      const existing = currentEnergy.get(seed.id) || 0;
      const next = clampEnergy(existing + clamped, opts);
      currentEnergy.set(seed.id, next);
      initialEnergy.set(seed.id, next);
    }
  }

  // Kết quả tích lũy (năng lượng tối đa của tất cả các bước)
  /** @type {Map<string, number>} */
  const result = new Map(currentEnergy);

  // Step 1~N: Khuếch tán từng bước
  for (let step = 0; step < opts.maxSteps; step++) {
    /** @type {Map<string, number>} */
    const nextEnergy = new Map();

    // Đối với mỗi nút hoạt động hiện tại, truyền năng lượng đến các nút lân cận
    for (const [nodeId, energy] of currentEnergy) {
      const neighbors = adjacencyMap.get(nodeId);
      if (!Array.isArray(neighbors) || neighbors.length === 0) continue;

      for (const neighbor of neighbors) {
        if (!neighbor?.targetId) continue;
        let propagated =
          energy *
          (Number(neighbor.strength) || 0) *
          opts.decayFactor *
          (1 - teleportAlpha);

        // Cạnh ức chế: truyền năng lượng âm
        if (neighbor.edgeType === INHIBIT_EDGE_TYPE) {
          propagated =
            -Math.abs(energy) *
            (Number(neighbor.strength) || 0) *
            opts.decayFactor *
            (Number(opts.inhibitMultiplier) || 1);
        }

        // Tích lũy vào các nút lân cận
        const existing = nextEnergy.get(neighbor.targetId) || 0;
        nextEnergy.set(neighbor.targetId, existing + propagated);
      }
    }

    // Kẹp + Lọc năng lượng thấp
    for (const [nodeId, energy] of nextEnergy) {
      const clamped = clampEnergy(energy, opts);
      if (Math.abs(clamped) < opts.minEnergy) {
        nextEnergy.delete(nodeId);
      } else {
        nextEnergy.set(nodeId, clamped);
      }
    }

    if (teleportAlpha > 0) {
      for (const [nodeId, seedEnergy] of initialEnergy) {
        const current = nextEnergy.get(nodeId) || 0;
        const teleported =
          (1 - teleportAlpha) * current + teleportAlpha * seedEnergy;
        const clamped = clampEnergy(teleported, opts);
        if (Math.abs(clamped) >= opts.minEnergy) {
          nextEnergy.set(nodeId, clamped);
        } else {
          nextEnergy.delete(nodeId);
        }
      }
    }

    // Cắt tỉa động: chỉ giữ lại Top-K
    if (nextEnergy.size > opts.topK) {
      const sorted = [...nextEnergy.entries()].sort(
        (a, b) => Math.abs(b[1]) - Math.abs(a[1]),
      );

      nextEnergy.clear();
      for (let i = 0; i < opts.topK && i < sorted.length; i++) {
        nextEnergy.set(sorted[i][0], sorted[i][1]);
      }
    }

    // Cập nhật kết quả tích lũy (lấy năng lượng tuyệt đối tối đa của từng bước)
    for (const [nodeId, energy] of nextEnergy) {
      const existing = result.get(nodeId) || 0;
      if (Math.abs(energy) > Math.abs(existing)) {
        result.set(nodeId, energy);
      }
    }

    // Chuẩn bị cho bước tiếp theo
    currentEnergy = nextEnergy;

    // Nếu không còn nút hoạt động nào, chấm dứt sớm
    if (currentEnergy.size === 0) break;
  }

  return result;
}

/**
 * Kẹp năng lượng
 * @param {number} energy
 * @param {object} opts
 * @returns {number}
 */
function clampEnergy(energy, opts) {
  return Math.max(opts.minEnergy_clamp, Math.min(opts.maxEnergy, energy));
}

function clamp01(value) {
  return Math.max(0, Math.min(1, Number(value) || 0));
}

/**
 * Phương pháp phím tắt: tạo khuếch tán từ danh sách hạt giống và trả về kết quả được sắp xếp theo năng lượng
 *
 * @param {Map} adjacencyMap - Danh sách kề
 * @param {Array<{id: string, energy: number}>} seeds - Nút hạt giống
 * @param {object} [options]
 * @returns {Array<{nodeId: string, energy: number}>} Sắp xếp theo năng lượng giảm dần
 */
export function diffuseAndRank(adjacencyMap, seeds, options = {}) {
  const energyMap = propagateActivation(adjacencyMap, seeds, options);

  return [...energyMap.entries()]
    .filter(([_, energy]) => energy > 0)
    .map(([nodeId, energy]) => ({ nodeId, energy }))
    .sort((a, b) => {
      if (b.energy !== a.energy) return b.energy - a.energy;
      return String(a.nodeId).localeCompare(String(b.nodeId));
    });
}
