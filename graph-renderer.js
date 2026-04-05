// ST-BME: Canvas Trình kết xuất biểu đồ hướng lực
// Không phụ thuộc, thuần túy Canvas 2D Thực hiện

import { getNodeColors } from './themes.js';
import { getGraphNodeLabel, getNodeDisplayName } from './node-labels.js';
import { normalizeMemoryScope } from './memory-scope.js';

/**
 * @typedef {Object} GraphNode
 * @property {string} id
 * @property {string} type
 * @property {string} name
 * @property {number} importance
 * @property {number} x
 * @property {number} y
 * @property {number} vx
 * @property {number} vy
 * @property {boolean} pinned
 */

const DEFAULT_FORCE_CONFIG = {
    repulsion: 500,         // Hằng số lực đẩy Coulomb
    springLength: 120,      // Chiều dài tự nhiên của lò xo
    springK: 0.08,          // Độ cứng của lò xo
    damping: 0.85,          // Hệ số cản
    centerGravity: 0.01,    // Lực hút hướng tâm
    maxIterations: 300,     // Khung hình lặp tối đa hướng lực
    minNodeRadius: 6,       // Bán kính nút tối thiểu
    maxNodeRadius: 18,      // Bán kính nút tối đa
    labelFontSize: 10,
    gridSpacing: 40,
    gridColor: 'rgba(255,255,255,0.03)',
};

const SCOPE_OUTLINE_COLORS = {
    objective: '#57c7ff',
    character: '#ffb347',
    user: '#7dff9b',
};

export class GraphRenderer {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {string|object} [options] - Chuỗi tên chủ đề (tương thích ngược) hoặc đối tượng cấu hình
     *   options.theme {string} - Tên chủ đề
     *   options.forceConfig {object} - Ghi đè tham số hướng lực
     *   options.onNodeClick {function} - Lệnh gọi lại khi nhấp vào nút
     *   options.onNodeDoubleClick {function} - Lệnh gọi lại khi nhấp đúp vào nút
     */
    constructor(canvas, options = 'crimson') {
        const isLegacy = typeof options === 'string';
        const themeName = isLegacy ? options : (options?.theme || 'crimson');
        const forceOverride = isLegacy ? {} : (options?.forceConfig || {});

        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.nodes = [];
        this.edges = [];
        this.nodeMap = new Map();
        this.colors = getNodeColors(themeName);
        this.themeName = themeName;
        this.config = { ...DEFAULT_FORCE_CONFIG, ...forceOverride };

        // View transform
        this.scale = 1;
        this.offsetX = 0;
        this.offsetY = 0;

        // Interaction state
        this.dragNode = null;
        this.hoveredNode = null;
        this.selectedNode = null;
        this.isDragging = false;
        this.isPanning = false;
        this.lastMouse = { x: 0, y: 0 };

        // Animation
        this.iteration = 0;
        this.animating = false;
        this.animId = null;

        // Callbacks
        this.onNodeSelect = isLegacy ? null : (options?.onNodeSelect || null);
        this.onNodeClick = isLegacy ? null : (options?.onNodeClick || null);
        this.onNodeDoubleClick = isLegacy ? null : (options?.onNodeDoubleClick || null);

        this._bindEvents();
        this._resizeObserver = new ResizeObserver(() => this._resize());
        this._resizeObserver.observe(canvas.parentElement);
        this._resize();
    }

    /**
     * Tải dữ liệu biểu đồ
     * @param {object} graph - Hoàn chỉnh graph state
     */
    loadGraph(graph) {
        this.nodeMap.clear();
        const dpr = window.devicePixelRatio || 1;
        const viewportWidth = this.canvas.width / dpr;
        const viewportHeight = this.canvas.height / dpr;

        // Chuyển đổi nút
        const activeNodes = graph.nodes.filter(n => !n.archived);
        this.nodes = activeNodes.map((n, i) => {
            const angle = (2 * Math.PI * i) / activeNodes.length;
            const r = Math.min(viewportWidth, viewportHeight) * 0.3;
            const node = {
                id: n.id,
                type: n.type || 'event',
                name: getNodeDisplayName(n),
                label: getGraphNodeLabel(n),
                importance: n.importance || 5,
                x: viewportWidth / 2 + r * Math.cos(angle) + (Math.random() - 0.5) * 40,
                y: viewportHeight / 2 + r * Math.sin(angle) + (Math.random() - 0.5) * 40,
                vx: 0,
                vy: 0,
                pinned: false,
                raw: n,
            };
            this.nodeMap.set(n.id, node);
            return node;
        });

        // Chuyển đổi cạnh
        this.edges = graph.edges
            .filter(e => !e.invalidAt && !e.expiredAt && this.nodeMap.has(e.fromId) && this.nodeMap.has(e.toId))
            .map(e => ({
                from: this.nodeMap.get(e.fromId),
                to: this.nodeMap.get(e.toId),
                strength: e.strength || 0.5,
                relation: e.relation || 'related',
            }));

        this.iteration = 0;
        this.startAnimation();
    }

    /**
     * Chuyển đổi chủ đề
     */
    setTheme(themeName) {
        this.themeName = themeName;
        this.colors = getNodeColors(themeName);
        this._render();
    }

    /**
     * Làm nổi bật nút chỉ định
     */
    highlightNode(nodeId) {
        this.selectedNode = this.nodeMap.get(nodeId) || null;
        this._render();
    }

    // ==================== Tính toán hướng lực ====================

    _applyForces() {
        const { nodes, edges, config } = this;
        const W = this.canvas.width / window.devicePixelRatio;
        const H = this.canvas.height / window.devicePixelRatio;
        const cx = W / 2, cy = H / 2;

        // Lực đẩy (đẩy lùi giữa các nút)
        for (let i = 0; i < nodes.length; i++) {
            for (let j = i + 1; j < nodes.length; j++) {
                const a = nodes[i], b = nodes[j];
                let dx = b.x - a.x, dy = b.y - a.y;
                let dist = Math.sqrt(dx * dx + dy * dy) || 1;
                let force = config.repulsion / (dist * dist);
                let fx = (dx / dist) * force;
                let fy = (dy / dist) * force;
                if (!a.pinned) { a.vx -= fx; a.vy -= fy; }
                if (!b.pinned) { b.vx += fx; b.vy += fy; }
            }
        }

        // Lực lò xo (lực hút của cạnh)
        for (const edge of edges) {
            const { from, to, strength } = edge;
            let dx = to.x - from.x, dy = to.y - from.y;
            let dist = Math.sqrt(dx * dx + dy * dy) || 1;
            let displacement = dist - config.springLength;
            let force = config.springK * displacement * strength;
            let fx = (dx / dist) * force;
            let fy = (dy / dist) * force;
            if (!from.pinned) { from.vx += fx; from.vy += fy; }
            if (!to.pinned)   { to.vx -= fx; to.vy -= fy; }
        }

        // Lực hướng tâm
        for (const node of nodes) {
            if (node.pinned) continue;
            node.vx += (cx - node.x) * config.centerGravity;
            node.vy += (cy - node.y) * config.centerGravity;
        }

        // Cập nhật vị trí
        for (const node of nodes) {
            if (node.pinned) continue;
            node.vx *= config.damping;
            node.vy *= config.damping;
            node.x += node.vx;
            node.y += node.vy;
            // Ràng buộc ranh giới
            node.x = Math.max(20, Math.min(W - 20, node.x));
            node.y = Math.max(20, Math.min(H - 20, node.y));
        }
    }

    // ==================== Kết xuất ====================

    _render() {
        const ctx = this.ctx;
        const dpr = window.devicePixelRatio || 1;
        const W = this.canvas.width / dpr;
        const H = this.canvas.height / dpr;

        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        ctx.save();
        ctx.scale(dpr, dpr);

        // Áp dụng biến đổi chế độ xem
        ctx.translate(this.offsetX, this.offsetY);
        ctx.scale(this.scale, this.scale);

        // Lưới nền
        this._drawGrid(W, H);

        // Cạnh
        for (const edge of this.edges) {
            ctx.beginPath();
            ctx.moveTo(edge.from.x, edge.from.y);
            ctx.lineTo(edge.to.x, edge.to.y);
            ctx.strokeStyle = `rgba(255,255,255,${0.05 + edge.strength * 0.15})`;
            ctx.lineWidth = 0.5 + edge.strength * 1.5;
            ctx.stroke();
        }

        // Nút
        for (const node of this.nodes) {
            const r = this._nodeRadius(node);
            const color = this.colors[node.type] || this.colors.event;
            const isSelected = node === this.selectedNode;
            const isHovered = node === this.hoveredNode;
            const scope = normalizeMemoryScope(node.raw?.scope);
            const outlineColor = scope.layer === 'pov'
                ? (scope.ownerType === 'user'
                    ? SCOPE_OUTLINE_COLORS.user
                    : SCOPE_OUTLINE_COLORS.character)
                : SCOPE_OUTLINE_COLORS.objective;

            // Hiệu ứng phát sáng
            if (isSelected || isHovered) {
                ctx.beginPath();
                ctx.arc(node.x, node.y, r + 8, 0, Math.PI * 2);
                const glow = ctx.createRadialGradient(node.x, node.y, r, node.x, node.y, r + 8);
                glow.addColorStop(0, color + '60');
                glow.addColorStop(1, color + '00');
                ctx.fillStyle = glow;
                ctx.fill();
            }

            // Vòng tròn nút
            ctx.beginPath();
            ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
            ctx.fillStyle = isSelected ? color : color + 'cc';
            ctx.fill();

            // Viền
            ctx.strokeStyle = isSelected ? '#fff' : outlineColor;
            ctx.lineWidth = isSelected ? 2.5 : 1.5;
            ctx.stroke();

            // Nhãn
            ctx.fillStyle = `rgba(255,255,255,${isHovered || isSelected ? 0.95 : 0.65})`;
            ctx.font = `${this.config.labelFontSize}px Inter, sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText(node.label || node.name, node.x, node.y + r + 14);
        }

        ctx.restore();
    }

    _drawGrid(W, H) {
        const sp = this.config.gridSpacing;
        if (!sp || sp <= 0) return;

        const ctx = this.ctx;
        ctx.strokeStyle = this.config.gridColor;
        ctx.lineWidth = 0.5;
        const startX = Math.floor(-this.offsetX / this.scale / sp) * sp;
        const startY = Math.floor(-this.offsetY / this.scale / sp) * sp;
        const endX = startX + W / this.scale + sp * 2;
        const endY = startY + H / this.scale + sp * 2;

        for (let x = startX; x < endX; x += sp) {
            ctx.beginPath();
            ctx.moveTo(x, startY);
            ctx.lineTo(x, endY);
            ctx.stroke();
        }
        for (let y = startY; y < endY; y += sp) {
            ctx.beginPath();
            ctx.moveTo(startX, y);
            ctx.lineTo(endX, y);
            ctx.stroke();
        }
    }

    _nodeRadius(node) {
        const min = this.config.minNodeRadius;
        const max = this.config.maxNodeRadius;
        return min + ((node.importance || 5) / 10) * (max - min);
    }

    // ==================== Hoạt ảnh ====================

    startAnimation() {
        if (this.animating) return;
        this.animating = true;
        this._tick();
    }

    stopAnimation() {
        this.animating = false;
        if (this.animId) cancelAnimationFrame(this.animId);
    }

    _tick() {
        if (!this.animating) return;
        if (this.iteration < this.config.maxIterations) {
            this._applyForces();
            this.iteration++;
        }
        this._render();
        this.animId = requestAnimationFrame(() => this._tick());
    }

    // ==================== Tương tác ====================

    _bindEvents() {
        const c = this.canvas;

        c.addEventListener('mousedown', (e) => this._onMouseDown(e));
        c.addEventListener('mousemove', (e) => this._onMouseMove(e));
        c.addEventListener('mouseup', (e) => this._onMouseUp(e));
        c.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
        c.addEventListener('dblclick', (e) => this._onDoubleClick(e));

        // Touch support
        c.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) {
                const t = e.touches[0];
                this._onMouseDown({ clientX: t.clientX, clientY: t.clientY, button: 0 });
            }
        }, { passive: true });
        c.addEventListener('touchmove', (e) => {
            if (e.touches.length === 1) {
                const t = e.touches[0];
                this._onMouseMove({ clientX: t.clientX, clientY: t.clientY });
            }
        }, { passive: true });
        c.addEventListener('touchend', () => this._onMouseUp({}));
    }

    _canvasToWorld(clientX, clientY) {
        const rect = this.canvas.getBoundingClientRect();
        const x = (clientX - rect.left - this.offsetX) / this.scale;
        const y = (clientY - rect.top - this.offsetY) / this.scale;
        return { x, y };
    }

    _findNodeAt(wx, wy) {
        for (let i = this.nodes.length - 1; i >= 0; i--) {
            const n = this.nodes[i];
            const r = this._nodeRadius(n);
            const dx = n.x - wx, dy = n.y - wy;
            if (dx * dx + dy * dy <= (r + 4) * (r + 4)) return n;
        }
        return null;
    }

    _onMouseDown(e) {
        const { x, y } = this._canvasToWorld(e.clientX, e.clientY);
        const node = this._findNodeAt(x, y);
        this.lastMouse = { x: e.clientX, y: e.clientY };
        this._dragStartMouse = { x: e.clientX, y: e.clientY };

        if (node) {
            this.dragNode = node;
            node.pinned = true;
            this.isDragging = true;
        } else {
            this.isPanning = true;
        }
    }

    _onMouseMove(e) {
        const { x, y } = this._canvasToWorld(e.clientX, e.clientY);

        if (this.isDragging && this.dragNode) {
            this.dragNode.x = x;
            this.dragNode.y = y;
            this.iteration = 0; // restart physics
            this.startAnimation();
        } else if (this.isPanning) {
            this.offsetX += e.clientX - this.lastMouse.x;
            this.offsetY += e.clientY - this.lastMouse.y;
            this._render();
        } else {
            // hover detection
            const node = this._findNodeAt(x, y);
            if (node !== this.hoveredNode) {
                this.hoveredNode = node;
                this.canvas.style.cursor = node ? 'pointer' : 'grab';
                this._render();
            }
        }
        this.lastMouse = { x: e.clientX, y: e.clientY };
    }

    _onMouseUp() {
        if (this.dragNode) {
            this.dragNode.pinned = false;
            if (this.isDragging) {
                const start = this._dragStartMouse || { x: 0, y: 0 };
                const dx = (this.lastMouse.x - start.x);
                const dy = (this.lastMouse.y - start.y);
                const movedDistance = Math.sqrt(dx * dx + dy * dy);
                // Nếu khoảng cách kéo rất nhỏ, coi như nhấp để chọn
                if (movedDistance < 6) {
                    this.selectedNode = this.dragNode;
                    if (this.onNodeSelect) this.onNodeSelect(this.dragNode);
                    if (this.onNodeClick) this.onNodeClick(this.dragNode);
                }
            }
        }
        this.dragNode = null;
        this.isDragging = false;
        this.isPanning = false;
        this._dragStartMouse = null;
    }

    _onWheel(e) {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 0.9 : 1.1;
        const newScale = Math.max(0.2, Math.min(5, this.scale * factor));

        // Thu phóng lấy điểm chuột làm trung tâm
        const rect = this.canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;

        this.offsetX = mx - (mx - this.offsetX) * (newScale / this.scale);
        this.offsetY = my - (my - this.offsetY) * (newScale / this.scale);
        this.scale = newScale;
        this._render();
    }

    _onDoubleClick(e) {
        const { x, y } = this._canvasToWorld(e.clientX, e.clientY);
        const node = this._findNodeAt(x, y);
        if (node) {
            this.selectedNode = node;
            if (this.onNodeSelect) this.onNodeSelect(node);
            if (this.onNodeDoubleClick) this.onNodeDoubleClick(node);
            this._render();
        }
    }

    // ==================== Công cụ ====================

    zoomIn()  { this.scale = Math.min(5, this.scale * 1.2); this._render(); }
    zoomOut() { this.scale = Math.max(0.2, this.scale * 0.8); this._render(); }
    resetView() {
        this.scale = 1;
        this.offsetX = 0;
        this.offsetY = 0;
        this._render();
    }

    _resize() {
        const dpr = window.devicePixelRatio || 1;
        const parent = this.canvas.parentElement;
        if (!parent) return;
        const w = parent.clientWidth;
        const h = parent.clientHeight;
        this.canvas.width = w * dpr;
        this.canvas.height = h * dpr;
        this.canvas.style.width = w + 'px';
        this.canvas.style.height = h + 'px';
        this._render();
    }

    destroy() {
        this.stopAnimation();
        this._resizeObserver?.disconnect();
    }
}
