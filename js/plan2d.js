// 2D 도면 편집기 — 캔버스 하나에 도면 이미지·방·벽·가구를 그리고 도구별 마우스 입력을 받는다.
// 좌표: 도면 mm. 화면 px = mm * view.s + view.o
import {
  state, ui, on, checkpoint, select, uid, removeItem, emit,
  selectFurniture, selectedFurnitureIds, isFurnitureSelected, toggleFurnitureSelection, beginFurnitureDrag, dragFurnitureTo, furnitureLocked,
} from './store.js';
import * as G from './geometry.js';
import { windowDefaults, middleDoorPanels, MIDDLE_LEAF, wardrobeLeaves, WARDROBE_LEAF, bedStorage, BED_STORAGE } from './catalog.js';
import { doorGeometry, slidingPanels, doorStyle, isHinged, swingLeaves, moveDoorAlong, SLIDE } from './doors.js';

export const ROOM_COLORS = ['#f6c48b', '#9fd3c7', '#b5c7f2', '#f2a9b5', '#c9e29b', '#d7b8f0', '#f5dd8b'];
const SNAP_PX = 12;

export const fmtMM = (v) => `${Math.round(v).toLocaleString('ko-KR')}`;

const HINTS = {
  select: '가구·벽·방을 눌러 선택하고, 가구는 끌어서 옮깁니다. Shift+클릭이나 Shift+끌기로 가구 여러 개를 함께 고릅니다. 빈 곳을 끌면 화면 이동, 휠로 확대·축소.',
  wall: '클릭할 때마다 벽이 이어집니다. 더블클릭·Esc·오른쪽 클릭으로 끝. Shift를 누르면 자유 각도.',
  room: '방 꼭짓점을 차례로 찍으세요. 첫 점을 다시 누르거나 더블클릭하면 방이 완성됩니다.',
  scale: '방 안을 한 번 누르면 벽 사이 가로·세로가 지금 몇 mm로 보이는지 나옵니다. 도면 치수로 고치면 전체 크기가 바뀝니다. (Shift+클릭: 두 점으로 재기)',
  measure: '두 점을 찍어 길이를 잽니다. Shift를 누르면 자유 각도.',
  erase: '지울 가구·문·창·벽·방을 누르세요.',
  door: '문을 달 틈(벽이 끊긴 곳)을 누르세요. 누른 쪽으로 열리는 문이 생깁니다(마지막에 고른 여닫이·미닫이 모양). 달린 문을 누르면 고릅니다.',
  window: '창을 낼 벽을 누르면 그 자리에 1.2m 창이 생기고, 벽이 끊긴 틈을 누르면 틈 전체가 창이 됩니다.',
  pick: '도면에서 벽 부분을 누르면 그 색과 비슷한 곳을 벽으로 찾습니다.',
  entrance: '현관문 자리(벽이 끊긴 곳)를 누르세요. 그곳에서 문을 열고 들어가며 둘러보기를 시작합니다.',
};

export class PlanEditor {
  constructor(canvas, hooks = {}) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.hooks = hooks;
    this.view = { s: 0.06, ox: 40, oy: 40 };
    this.tool = 'select';
    this.doorStyle = 'swing';   // 🚪 문 도구로 새로 다는 문 모양 (속성에서 마지막에 고른 모양을 따른다)
    this.temp = null;
    this.mouse = null;     // 마지막 커서 위치 (mm)
    this.snapMark = null;
    this.shift = false;
    this.space = false;
    this.img = null;
    this.imgSrc = null;
    this.imageOpacity = 0.75;
    this.showDims = true;
    this.collisions = new Set();

    canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerup', (e) => this.onUp(e));
    // 터치·펜 끌기를 OS가 끊으면 pointerup이 안 온다 — 끌기·옮기기·사각형 고르기를 끝낸다(안 그러면 가구가 커서를 따라다닌다)
    const cancel = () => {
      if (!this.pan && !this.drag && !this.doorDrag && !this.box) return;
      this.pan = this.drag = this.doorDrag = this.box = null;
      this.cv.style.cursor = this.tool === 'select' ? 'default' : 'crosshair';
      this.draw();
    };
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('lostpointercapture', cancel);
    // 키를 누른 채 다른 창으로 가면 keyup이 안 온다 — Space(손 모드)·Shift가 눌린 채로 남지 않게
    window.addEventListener('blur', () => { this.space = this.shift = false; });
    canvas.addEventListener('pointerleave', () => { this.mouse = null; this.hooks.cursor?.(''); this.draw(); });
    canvas.addEventListener('dblclick', (e) => this.onDblClick(e));
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => { this.shift = e.shiftKey; if (e.code === 'Space' && !isTyping()) this.space = true; });
    window.addEventListener('keyup', (e) => { this.shift = e.shiftKey; if (e.code === 'Space') this.space = false; });

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    on('plan', () => { this.syncImage(); this.draw(); });
    on('furniture', () => this.draw());
    on('selection', () => this.draw());
    this.syncImage();
  }

  /* ---------- 좌표 ---------- */
  toMM(sx, sy) { return { x: (sx - this.view.ox) / this.view.s, y: (sy - this.view.oy) / this.view.s }; }
  toScr(p) { return { x: p.x * this.view.s + this.view.ox, y: p.y * this.view.s + this.view.oy }; }
  evtPt(e) {
    const r = this.cv.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  }

  resize() {
    const p = this.cv.parentElement;
    if (!p.clientWidth || !p.clientHeight) return;
    const dpr = window.devicePixelRatio || 1;
    const first = !this.w;
    this.w = p.clientWidth; this.h = p.clientHeight;
    this.cv.width = Math.round(this.w * dpr);
    this.cv.height = Math.round(this.h * dpr);
    this.dpr = dpr;
    if (first) this.fit();
    this.draw();
  }

  /**
   * 2D 도면을 그림(W×H, scale배 해상도)으로. 기본은 도면 전체가 들어오게, house면 벽·방·가구(집 부분)만 꽉 차게 맞춘다
   * (도면 그림의 제목·설명·바깥 치수는 화면 밖으로 빠진다). 화면의 확대·위치, 그리던 선, 마우스 표시는 건드리지 않는다.
   */
  capture(W = 1920, H = 1080, scale = 2, { house = false, type = 'image/png', quality = 0.92 } = {}) {
    const keep = { ctx: this.ctx, w: this.w, h: this.h, dpr: this.dpr, view: this.view, mouse: this.mouse, snapMark: this.snapMark, temp: this.temp };
    const cv = document.createElement('canvas');
    cv.width = W * scale; cv.height = H * scale;
    Object.assign(this, { ctx: cv.getContext('2d'), w: W, h: H, dpr: scale, view: { ...this.view }, mouse: null, snapMark: null, temp: null });
    try {
      this.fit(house ? this.houseBounds() : null, house ? 24 : 40);
      this.render();
      return cv.toDataURL(type, quality);
    } finally {
      Object.assign(this, keep);
      this.draw();
    }
  }

  /** 도면 전체가 보이게 맞춘다 (b: 맞출 범위, 없으면 도면 전체) */
  fit(b = null, pad = 40) {
    if (!this.w) return;
    b = b || this.contentBounds();
    const s = Math.min((this.w - pad * 2) / Math.max(b.w, 1000), (this.h - pad * 2) / Math.max(b.h, 1000));
    this.view.s = s;
    this.view.ox = (this.w - b.w * s) / 2 - b.minX * s;
    this.view.oy = (this.h - b.h * s) / 2 - b.minY * s;
    this.draw();
  }

  /** 집 부분 범위: 벽(두께 포함)·방·가구. 아무것도 없으면 도면 전체 */
  houseBounds() {
    const p = state.plan;
    const pts = p.walls.flatMap((w) => G.wallCorners(w));
    for (const r of p.rooms) pts.push(...r.pts);
    for (const f of state.furniture) pts.push(...G.furnitureCorners(f));
    return pts.length ? G.boundsOf(pts) : this.contentBounds();
  }

  contentBounds() {
    const p = state.plan;
    const pts = [];
    if (p.image) pts.push({ x: 0, y: 0 }, { x: p.image.width * p.mmPerPx, y: p.image.height * p.mmPerPx });
    for (const w of p.walls) pts.push(w.a, w.b);
    for (const r of p.rooms) pts.push(...r.pts);
    for (const f of state.furniture) pts.push({ x: f.x - f.w / 2, y: f.y - f.d / 2 }, { x: f.x + f.w / 2, y: f.y + f.d / 2 });
    return G.boundsOf(pts) || { minX: 0, minY: 0, w: 10000, h: 8000 };
  }

  /** 화면 가운데의 도면 좌표 — 새 가구를 놓을 자리 */
  viewCenter() {
    return this.w ? this.toMM(this.w / 2, this.h / 2) : null;
  }

  syncImage() {
    const src = state.plan.image?.src || null;
    if (src === this.imgSrc) return;
    this.imgSrc = src;
    this.img = null;
    if (!src) return;
    const im = new Image();
    im.onload = () => { if (this.imgSrc === src) { this.img = im; this.draw(); } };
    im.src = src;
  }

  setTool(tool) {
    this.tool = tool;
    this.temp = null;
    this.hooks.closeMeasure?.();
    this.cv.style.cursor = tool === 'select' ? 'default' : 'crosshair';
    this.hooks.toolChanged?.(tool);
    this.hooks.status?.((HINTS[tool] || '') + (tool === 'select' ? '' : ' · 도구 끄기: Esc(그리는 중이면 두 번) 또는 도구 버튼 한 번 더'));
    this.draw();
  }

  /** 진행 중인 그리기를 끝낸다 (Esc) */
  cancel() {
    this.hooks.closeMeasure?.();
    if (this.temp) { this.temp = null; this.draw(); return true; }
    return false;
  }

  /* ---------- 스냅 ---------- */
  snap(p, from, ortho = true) {
    let q = { x: p.x, y: p.y };
    if (from && ortho && !this.shift) {
      if (Math.abs(q.x - from.x) > Math.abs(q.y - from.y)) q.y = from.y; else q.x = from.x;
    }
    const tol = SNAP_PX / this.view.s;
    let best = null;
    const cand = [];
    for (const w of state.plan.walls) cand.push(w.a, w.b);
    for (const r of state.plan.rooms) cand.push(...r.pts);
    if (this.temp?.pts) cand.push(...this.temp.pts);
    for (const c of cand) {
      const d = G.dist(p, c);
      if (d < tol && (!best || d < best.d)) best = { d, c };
    }
    this.snapMark = null;
    if (best) { q = { x: best.c.x, y: best.c.y }; this.snapMark = q; }
    else { q.x = Math.round(q.x / 10) * 10; q.y = Math.round(q.y / 10) * 10; }
    return q;
  }

  /* ---------- 찾기 ---------- */
  /** 누른 점의 가구 — 겹쳐 있으면 기본 포함이 아닌 가구를 먼저 고른다(기본 포함 가구는 맨 뒤에 그린다) */
  hitFurniture(p) {
    let back = null;
    for (let i = state.furniture.length - 1; i >= 0; i--) {
      const f = state.furniture[i];
      if (!G.furnitureParts(f).some((poly) => G.pointInPoly(p, poly))) continue;
      if (!f.builtin) return f;
      back ??= f;
    }
    return back;
  }
  hitWall(p) {
    const tol = 4 / this.view.s;
    for (let i = state.plan.walls.length - 1; i >= 0; i--) {
      const w = state.plan.walls[i];
      if (G.pointInPoly(p, G.wallCorners(w, -tol))) return w;
    }
    return null;
  }
  hitWindow(p) {
    const tol = 4 / this.view.s;
    for (let i = state.plan.windows.length - 1; i >= 0; i--) {
      const w = state.plan.windows[i];
      if (G.pointInPoly(p, G.wallCorners({ ...w, cap: false }, -tol))) return w;
    }
    return null;
  }
  hitDoor(p) {
    const tol = 4 / this.view.s;
    for (let i = state.plan.doors.length - 1; i >= 0; i--) {
      const d = state.plan.doors[i];
      if (G.pointInPoly(p, G.wallCorners({ ...d, cap: false }, -tol))) return d;
      if (!isHinged(d)) {   // 벽 면 밖에 붙은 문짝까지
        if (G.pointInPoly(p, G.wallCorners({ ...d, t: 2 * slidingPanels(d).reach, cap: false }, -tol))) return d;
        continue;
      }
      if (swingLeaves(d).some(({ g }) => G.distToSegment(p, g.hinge, g.tip).dist < tol * 1.5)) return d;   // 열린 문짝 선
    }
    return null;
  }
  hitRoom(p) {
    for (let i = state.plan.rooms.length - 1; i >= 0; i--) {
      if (G.pointInPoly(p, state.plan.rooms[i].pts)) return state.plan.rooms[i];
    }
    return null;
  }
  hitAny(p) {
    const f = this.hitFurniture(p);
    if (f) return { kind: 'furniture', id: f.id, obj: f };
    const win = this.hitWindow(p);   // 창은 벽 위에 있으니 벽보다 먼저 본다
    if (win) return { kind: 'window', id: win.id, obj: win };
    const door = this.hitDoor(p);
    if (door) return { kind: 'door', id: door.id, obj: door };
    const w = this.hitWall(p);
    if (w) return { kind: 'wall', id: w.id, obj: w };
    const r = this.hitRoom(p);
    if (r) return { kind: 'room', id: r.id, obj: r };
    return null;
  }

  /* ---------- 마우스 ---------- */
  onDown(e) {
    const { sx, sy } = this.evtPt(e);
    const p = this.toMM(sx, sy);
    this.cv.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2 || this.space) {
      this.pan = { sx, sy, ox: this.view.ox, oy: this.view.oy, moved: false, button: e.button };
      return;
    }
    if (e.button !== 0) return;

    switch (this.tool) {
      case 'select': {
        const hit = this.hitAny(p);
        if (hit?.kind === 'furniture') {
          // Shift+클릭: 선택에 더하거나 빼기. 이미 고른 가구를 누르면 고른 것 전체를 함께 끈다
          if (e.shiftKey) { if (!toggleFurnitureSelection(hit.id)) break; }
          else if (!isFurnitureSelected(hit.id)) select({ kind: 'furniture', id: hit.id });
          this.drag = beginFurnitureDrag(selectedFurnitureIds(), p);
          this.cv.style.cursor = 'grabbing';
        } else if (hit?.kind === 'door' && doorStyle(hit.obj) === 'middle' && !e.shiftKey) {
          // 중문: 끌면 양옆 벽을 따라 앞뒤로만 움직인다 (처음 실제로 움직일 때 checkpoint)
          select({ kind: 'door', id: hit.id });
          const d = hit.obj, len = G.dist(d.a, d.b) || 1;
          this.doorDrag = { id: d.id, p0: p, orig: { a: d.a, b: d.b }, n: { x: -(d.b.y - d.a.y) / len, y: (d.b.x - d.a.x) / len }, k: 0, started: false };
          this.cv.style.cursor = 'grabbing';
        } else if (e.shiftKey) {
          // Shift+빈 곳 끌기: 사각형 안에 가운데가 든 가구를 선택에 더한다
          this.box = { a: p, b: p, base: selectedFurnitureIds() };
        } else {
          select(hit ? { kind: hit.kind, id: hit.id } : null);
          this.pan = { sx, sy, ox: this.view.ox, oy: this.view.oy, moved: false, button: 0 };
        }
        break;
      }
      case 'erase': {
        const hit = this.hitAny(p);
        if (hit && !(hit.kind === 'furniture' && furnitureLocked())) { checkpoint(); removeItem(hit.kind, hit.id); }
        break;
      }
      case 'wall': {
        const last = this.temp?.pts?.[this.temp.pts.length - 1];
        const q = this.snap(p, last);
        if (!this.temp) { this.temp = { pts: [q] }; break; }
        if (G.dist(last, q) >= 20) {
          checkpoint();
          state.plan.walls.push({ id: uid('w'), a: last, b: q, t: this.hooks.wallThickness?.() || 150, cap: true, auto: false });
          this.temp.pts.push(q);
          emit('plan');
        }
        break;
      }
      case 'room': {
        const pts = this.temp?.pts || [];
        const q = this.snap(p, pts[pts.length - 1], false);
        if (pts.length >= 3 && G.dist(this.toScr(q), this.toScr(pts[0])) < SNAP_PX) { this.finishRoom(); break; }
        if (!this.temp) this.temp = { pts: [] };
        const prev = pts[pts.length - 1];
        if (!prev || G.dist(prev, q) > 1) this.temp.pts.push(q);
        break;
      }
      case 'scale': {
        if (this.temp?.a && !this.temp.b) {
          // 두 점 모드의 두 번째 점
          this.temp.b = this.snap(p, this.temp.a);
          this.temp.lines = [{ label: '길이', a: this.temp.a, b: this.temp.b }];
          this.hooks.openMeasure?.(this.temp.lines, sx, sy);
          break;
        }
        this.measureAt(p, sx, sy);
        break;
      }
      case 'measure': {
        if (!this.temp || this.temp.b) { this.temp = { a: this.snap(p, null) }; break; }
        this.temp.b = this.snap(p, this.temp.a);
        break;
      }
      case 'pick':
        this.hooks.pickColor?.(p);
        break;
      case 'entrance':
        this.hooks.pickEntrance?.(p);
        break;
      case 'window':
        this.addWindow(p);
        break;
      case 'door':
        this.addDoor(p);
        break;
    }
    this.draw();
  }

  onMove(e) {
    const { sx, sy } = this.evtPt(e);
    const p = this.toMM(sx, sy);
    this.mouse = p;
    this.hooks.cursor?.(`${fmtMM(p.x)}, ${fmtMM(p.y)} mm`);

    if (this.pan) {
      const dx = sx - this.pan.sx, dy = sy - this.pan.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.pan.moved = true;
      if (this.pan.moved) {
        this.view.ox = this.pan.ox + dx;
        this.view.oy = this.pan.oy + dy;
        this.cv.style.cursor = 'grabbing';
      }
      this.draw();
      return;
    }
    if (this.drag) {
      dragFurnitureTo(this.drag, p);
      return;
    }
    if (this.doorDrag) {
      const dd = this.doorDrag, door = state.plan.doors.find((x) => x.id === dd.id);
      const k = Math.round(((p.x - dd.p0.x) * dd.n.x + (p.y - dd.p0.y) * dd.n.y) / 10) * 10;
      if (!door || k === dd.k) return;
      const r = moveDoorAlong({ ...door, ...dd.orig }, state.plan.walls, k);
      if (!r) return;   // 양옆 벽이 없는 자리(복도로 나가거나 벽 속)로는 가지 않는다
      if (!dd.started) { checkpoint(); dd.started = true; }
      dd.k = k;
      Object.assign(door, r, { auto: false });
      emit('plan');
      return;
    }
    if (this.box) {
      this.box.b = p;
      const x0 = Math.min(this.box.a.x, p.x), x1 = Math.max(this.box.a.x, p.x);
      const y0 = Math.min(this.box.a.y, p.y), y1 = Math.max(this.box.a.y, p.y);
      const inside = state.furniture.filter((f) => f.x >= x0 && f.x <= x1 && f.y >= y0 && f.y <= y1).map((f) => f.id);
      selectFurniture([...this.box.base, ...inside]);
      this.draw();
      return;
    }
    if (this.tool === 'select') {
      const door = !this.hitFurniture(p) && this.hitDoor(p);
      this.cv.style.cursor = this.hitFurniture(p) || (door && doorStyle(door) === 'middle') ? 'grab' : 'default';
    }
    if (this.temp) {
      const last = this.temp.pts?.[this.temp.pts.length - 1] || (this.temp.b ? null : this.temp.a);
      this.temp.cursor = this.snap(p, last, this.tool === 'wall' || this.tool === 'measure');
    } else if (['wall', 'room', 'scale', 'measure'].includes(this.tool)) {
      this.snap(p, null);
    } else {
      this.snapMark = null;
    }
    this.draw();
  }

  onUp(e) {
    if (this.pan) {
      const wasClick = !this.pan.moved;
      const btn = this.pan.button;
      this.pan = null;
      this.cv.style.cursor = this.tool === 'select' ? 'default' : 'crosshair';
      if (wasClick && btn === 2 && (this.tool === 'wall' || this.tool === 'room')) this.onDblClick(e);
      return;
    }
    if (this.drag || this.doorDrag) {
      this.drag = this.doorDrag = null;
      this.cv.style.cursor = 'grab';
    }
    if (this.box) { this.box = null; this.draw(); }
  }

  onDblClick() {
    if (this.tool === 'wall') { this.temp = null; this.draw(); }
    if (this.tool === 'room' && this.temp?.pts?.length >= 3) this.finishRoom();
  }

  onWheel(e) {
    e.preventDefault();
    const { sx, sy } = this.evtPt(e);
    const before = this.toMM(sx, sy);
    const k = Math.exp(-e.deltaY * 0.0015);
    this.view.s = Math.min(2, Math.max(0.005, this.view.s * k));
    this.view.ox = sx - before.x * this.view.s;
    this.view.oy = sy - before.y * this.view.s;
    this.draw();
  }

  finishRoom() {
    const pts = this.temp.pts;
    this.temp = null;
    const area = G.polygonArea(pts) / 1e6;
    const name = window.prompt(`방 이름을 입력하세요 (면적 ${area.toFixed(2)}㎡)`, `방 ${state.plan.rooms.length + 1}`);
    if (name === null) { this.draw(); return; }
    checkpoint();
    const room = { id: uid('r'), name: name.trim() || `방 ${state.plan.rooms.length + 1}`, pts };
    state.plan.rooms.push(room);
    emit('plan');
    select({ kind: 'room', id: room.id });
  }

  /**
   * 치수 도구: 누른 자리에서 좌우·위아래 벽까지 재어 지금 보이는 크기를 띄운다.
   * 벽 사이가 아니면(또는 Shift) 두 점으로 재는 방식으로 넘어간다. 값을 고쳐 적용하는 것은 main.js가 한다.
   */
  async measureAt(p, sx, sy) {
    this.hooks.closeMeasure?.();
    this.temp = null;
    const span = this.shift ? null : await this.hooks.spanAt?.(p);
    if (this.tool !== 'scale') return;
    if (span) {
      const lines = [];
      if (span.h) lines.push({ label: '가로', ...span.h });
      if (span.v) lines.push({ label: '세로', ...span.v });
      this.temp = { lines };
      const missing = [!span.h && '가로', !span.v && '세로'].filter(Boolean);
      this.hooks.openMeasure?.(lines, sx, sy, missing);
    } else {
      this.temp = { a: this.snap(p, null) };
      this.hooks.status?.('두 점으로 잽니다. 끝점을 한 번 더 찍으세요. (방 안을 누르면 벽 사이를 바로 잽니다)');
    }
    this.draw();
  }

  /* ---------- 그리기 ---------- */
  draw() {
    if (!this.w) return;
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); });
  }

  render() {
    const c = this.ctx, v = this.view, plan = state.plan;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#fbfcfd';
    c.fillRect(0, 0, this.w, this.h);
    this.drawGrid();

    if (this.img && plan.image) {
      c.globalAlpha = this.imageOpacity;
      const o = this.toScr({ x: 0, y: 0 });
      c.imageSmoothingQuality = 'high';
      c.drawImage(this.img, o.x, o.y, plan.image.width * plan.mmPerPx * v.s, plan.image.height * plan.mmPerPx * v.s);
      c.globalAlpha = 1;
    }

    const sel = ui.selection;
    // 방
    plan.rooms.forEach((r, i) => {
      const color = ROOM_COLORS[i % ROOM_COLORS.length];
      this.poly(r.pts);
      if (r.hidden) {   // 도면 이미지에 이미 그려진 방: 고를 때만 테두리를 보인다
        if (sel?.id === r.id) { c.lineWidth = 2.5; c.strokeStyle = '#2f6fed'; c.stroke(); }
        return;
      }
      c.fillStyle = hexA(color, 0.35);
      c.fill();
      c.lineWidth = sel?.id === r.id ? 2.5 : 1;
      c.strokeStyle = sel?.id === r.id ? '#2f6fed' : hexA(color, 0.9);
      c.stroke();
      const ct = this.toScr(G.polygonCentroid(r.pts));
      const area = G.polygonArea(r.pts) / 1e6;
      c.fillStyle = '#334';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = '600 13px sans-serif';
      c.fillText(r.name, ct.x, ct.y - 8);
      c.font = '12px sans-serif';
      c.fillText(`${area.toFixed(1)}㎡ · ${(area / 3.3058).toFixed(1)}평`, ct.x, ct.y + 8);
    });

    // 벽
    for (const w of plan.walls) {
      this.poly(G.wallCorners(w));
      const on = sel?.id === w.id;
      c.fillStyle = on ? '#2f6fed' : w.auto ? 'rgba(60,70,85,.82)' : 'rgba(40,45,55,.92)';
      c.fill();
    }
    if (this.showDims) {
      for (const w of plan.walls) {
        if (w.auto && sel?.id !== w.id) continue;
        this.wallLabel(w);
      }
    } else if (sel?.kind === 'wall') {
      const w = plan.walls.find((x) => x.id === sel.id);
      if (w) this.wallLabel(w);
    }

    // 가구 배치 금지 구역(도면 빗금 — 샤프트 등): 연한 회색 + 빗금 + 점선 테두리
    for (const z of plan.blocked || []) {
      const shape = new Path2D();
      z.pts.forEach((p, i) => { const q = this.toScr(p); i ? shape.lineTo(q.x, q.y) : shape.moveTo(q.x, q.y); });
      shape.closePath();
      c.fillStyle = 'rgba(120,128,140,.16)';
      c.fill(shape);
      this.hatch(shape, z.pts, 'rgba(90,98,110,.5)', 8);
      c.strokeStyle = 'rgba(90,98,110,.7)'; c.lineWidth = 1; c.setLineDash([4, 3]);
      c.stroke(shape);
      c.setLineDash([]);
    }

    for (const w of plan.windows) this.drawWindow(w, sel?.id === w.id);
    for (const d of plan.doors) this.drawDoor(d, sel?.id === d.id);
    this.drawScaleRef();
    this.drawEntrance();

    // 가구
    this.collisions = G.findCollisions(state.furniture, plan.walls, plan.blocked);
    // 기본 포함 가구를 맨 뒤(먼저)에, 그다음 띄운 높이 순
    const sorted = [...state.furniture].sort((a, b) => !!b.builtin - !!a.builtin || a.elev - b.elev);
    for (const f of sorted) this.drawFurniture(f, isFurnitureSelected(f.id), this.collisions.has(f.id));

    this.drawTool();
    this.drawBox();

    if (this.snapMark) {
      const s = this.toScr(this.snapMark);
      c.strokeStyle = '#e8590c';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(s.x, s.y, 6, 0, Math.PI * 2);
      c.stroke();
    }
    this.drawScaleBar();
  }

  drawGrid() {
    const c = this.ctx, s = this.view.s;
    const tl = this.toMM(0, 0), br = this.toMM(this.w, this.h);
    const lines = (step, color) => {
      if (step * s < 6) return;
      c.strokeStyle = color;
      c.lineWidth = 1;
      c.beginPath();
      for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
        const X = Math.round(x * s + this.view.ox) + 0.5;
        c.moveTo(X, 0); c.lineTo(X, this.h);
      }
      for (let y = Math.floor(tl.y / step) * step; y <= br.y; y += step) {
        const Y = Math.round(y * s + this.view.oy) + 0.5;
        c.moveTo(0, Y); c.lineTo(this.w, Y);
      }
      c.stroke();
    };
    lines(100, '#f0f2f5');
    lines(1000, '#dfe4ea');
  }

  /**
   * 창 내기: 벽 위를 누르면 그 벽 방향으로 1,200mm(벽이 짧으면 벽 길이) 창을, 벽이 끊긴 틈을 누르면 틈 전체를 창으로.
   */
  addWindow(p) {
    let win = null;
    const w = this.hitWall(p);
    if (w) {
      const d = G.dist(w.a, w.b), ux = (w.b.x - w.a.x) / d, uy = (w.b.y - w.a.y) / d;
      const t = Math.max(0, Math.min(d, (p.x - w.a.x) * ux + (p.y - w.a.y) * uy)), half = Math.min(600, d / 2);
      const c = Math.max(half, Math.min(d - half, t));
      win = { a: { x: w.a.x + ux * (c - half), y: w.a.y + uy * (c - half) }, b: { x: w.a.x + ux * (c + half), y: w.a.y + uy * (c + half) }, t: w.t };
    } else {
      const g = G.findDoorGap(p, state.plan.walls, { min: 300, max: 6000, near: 800 });
      if (g) win = { a: g.a, b: g.b, t: g.t };
    }
    if (!win) { this.hooks.status?.('벽 위나 벽이 끊긴 틈을 눌러 주세요.'); return; }
    checkpoint();
    const obj = { id: uid('n'), ...win, ...windowDefaults(G.dist(win.a, win.b)), auto: false };
    state.plan.windows.push(obj);
    emit('plan');
    select({ kind: 'window', id: obj.id });
  }

  /** 문 달기: 이미 달린 문을 누르면 고르고, 아니면 근처 틈에 누른 쪽으로 열리는 문을 단다 */
  addDoor(p) {
    const hit = this.hitDoor(p);
    if (hit) { select({ kind: 'door', id: hit.id }); return; }
    const g = G.findDoorGap(p, state.plan.walls, { min: 400, max: 2000, near: 900 });
    if (!g) { this.hooks.status?.('벽이 끊긴 틈을 눌러 주세요.'); return; }
    if (state.plan.doors.some((d) => G.dist({ x: (d.a.x + d.b.x) / 2, y: (d.a.y + d.b.y) / 2 }, { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 }) < 150)) {
      this.hooks.status?.('이 틈에는 이미 문이 있습니다.');
      return;
    }
    // 누른 점이 틈의 어느 쪽인지로 여는 방향을 정한다
    const ux = g.b.x - g.a.x, uy = g.b.y - g.a.y;
    const swing = -uy * (p.x - g.a.x) + ux * (p.y - g.a.y) >= 0 ? 1 : -1;
    checkpoint();
    // 직접 다시 단 자리는 '지운 문' 목록에서 뺀다
    const m = { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 };
    state.plan.doorsRemoved = state.plan.doorsRemoved.filter((r) => G.dist(r, m) >= 300);
    const obj = { id: uid('d'), a: g.a, b: g.b, t: g.t, swing, auto: false, ...(this.doorStyle !== 'swing' ? { style: this.doorStyle } : {}) };
    state.plan.doors.push(obj);
    emit('plan');
    select({ kind: 'door', id: obj.id });
  }

  /** 문: 틈 자리를 비우고 문짝 선 + 여닫는 호 (도면 기호, 양여닫이는 양 끝에서 둘). 미닫이는 벽 면에 붙은 문짝 + 열리는 쪽 화살표 */
  drawDoor(d, selected) {
    const c = this.ctx;
    this.poly(G.wallCorners({ ...d, cap: false }));
    c.fillStyle = '#ffffff';
    c.fill();
    const col = selected ? '#2f6fed' : '#8b5e34';
    if (!isHinged(d)) { this.drawSlidingDoor(d, col, selected); return; }
    c.strokeStyle = col;
    for (const { g } of swingLeaves(d)) {
      c.lineWidth = selected ? 2.5 : 1.2;
      c.setLineDash([4, 3]);
      c.beginPath();
      for (let deg = 0; deg <= 90; deg += 5) { const s = this.toScr(g.arc(deg)); deg ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); }
      c.stroke();
      c.setLineDash([]);
      c.lineWidth = selected ? 4 : 3;
      const h = this.toScr(g.hinge), t = this.toScr(g.tip);
      c.beginPath(); c.moveTo(h.x, h.y); c.lineTo(t.x, t.y); c.stroke();
    }
  }

  /** 미닫이·미서기·중문: 닫힌 자리 문짝(미서기는 벽 두께 안 엇갈린 두 짝, 중문은 레일 셋에 유리 세 짝) + 열리는 쪽 화살표 */
  drawSlidingDoor(d, col, selected) {
    const c = this.ctx, s = slidingPanels(d), h = SLIDE.t / 2, glass = doorStyle(d) === 'middle';
    if (glass && !selected) col = '#3d4a57';
    c.strokeStyle = col;
    c.fillStyle = selected ? 'rgba(47,111,237,.18)' : glass ? 'rgba(120,180,220,.35)' : 'rgba(139,94,52,.18)';
    c.lineWidth = selected ? 2.5 : 1.5;
    for (const pn of s.panels) {
      this.poly([s.at(pn.s0, pn.off - h), s.at(pn.s1, pn.off - h), s.at(pn.s1, pn.off + h), s.at(pn.s0, pn.off + h)]);
      c.fill(); c.stroke();
    }
    // 열리는 쪽 화살표: 문짝 가운데에서 미는 쪽으로 (가장 바깥 문짝보다 조금 더 떨어진 줄 위)
    for (const pn of s.panels.filter((x) => x.arrow)) {
      const w = pn.s1 - pn.s0, m = (pn.s0 + pn.s1) / 2, o = s.reach + 70, dir = Math.sign(pn.shift);
      const from = this.toScr(s.at(m - dir * w * 0.2, o)), to = this.toScr(s.at(m + dir * w * 0.25, o));
      const ax = to.x - from.x, ay = to.y - from.y, al = Math.hypot(ax, ay) || 1, ux = ax / al, uy = ay / al, k = Math.min(7, al * 0.4);
      c.beginPath();
      c.moveTo(from.x, from.y); c.lineTo(to.x, to.y);
      c.moveTo(to.x - ux * k - uy * k * 0.6, to.y - uy * k + ux * k * 0.6); c.lineTo(to.x, to.y);
      c.lineTo(to.x - ux * k + uy * k * 0.6, to.y - uy * k - ux * k * 0.6);
      c.stroke();
    }
  }

  /** 창: 벽 자리를 하얗게 비우고 가는 선 세 줄 (도면 기호) */
  drawWindow(w, selected) {
    const c = this.ctx;
    this.poly(G.wallCorners({ ...w, cap: false }));
    c.fillStyle = '#ffffff';
    c.fill();
    c.lineWidth = selected ? 2.5 : 1;
    c.strokeStyle = selected ? '#2f6fed' : '#4a90c2';
    c.stroke();
    const len = G.dist(w.a, w.b) || 1, nx = -(w.b.y - w.a.y) / len, ny = (w.b.x - w.a.x) / len;
    c.beginPath();
    for (const k of [-0.25, 0, 0.25]) {
      const a = this.toScr({ x: w.a.x + nx * w.t * k, y: w.a.y + ny * w.t * k }), b = this.toScr({ x: w.b.x + nx * w.t * k, y: w.b.y + ny * w.t * k });
      c.moveTo(a.x, a.y); c.lineTo(b.x, b.y);
    }
    c.stroke();
  }

  /** 현관문: 초록 선 + 안쪽을 가리키는 화살표 */
  drawEntrance() {
    const e = state.plan.entrance;
    if (!e) return;
    const c = this.ctx, a = this.toScr(e.a), b = this.toScr(e.b);
    c.strokeStyle = '#16a34a';
    c.lineWidth = 5;
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const ix = -e.out.x, iy = -e.out.y, L = 26;
    const tip = { x: m.x + ix * L, y: m.y + iy * L };
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(m.x - ix * 10, m.y - iy * 10); c.lineTo(tip.x, tip.y);
    c.moveTo(tip.x, tip.y); c.lineTo(tip.x - ix * 9 - iy * 7, tip.y - iy * 9 + ix * 7);
    c.moveTo(tip.x, tip.y); c.lineTo(tip.x - ix * 9 + iy * 7, tip.y - iy * 9 - ix * 7);
    c.stroke();
    this.tag('현관문', m.x + e.out.x * 18, m.y + e.out.y * 18, 0, '#16a34a');
  }

  /** 축척을 맞춘 기준 치수선 */
  drawScaleRef() {
    const r = state.plan.scaleRef;
    if (!r || !state.plan.image) return;
    const c = this.ctx, a = this.toScr(r.a), b = this.toScr(r.b);
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len * 7, ny = (b.x - a.x) / len * 7;
    c.strokeStyle = '#e8590c';
    c.lineWidth = 2;
    c.setLineDash([6, 4]);
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    c.setLineDash([]);
    c.beginPath();
    for (const p of [a, b]) { c.moveTo(p.x - nx, p.y - ny); c.lineTo(p.x + nx, p.y + ny); }
    c.stroke();
    let ang = Math.atan2(b.y - a.y, b.x - a.x);
    if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
    this.tag(`기준 ${fmtMM(r.mm)}mm`, (a.x + b.x) / 2 - nx * 2.2, (a.y + b.y) / 2 - ny * 2.2, ang, '#e8590c');
  }

  drawScaleBar() {
    const c = this.ctx;
    const steps = [100, 200, 500, 1000, 2000, 5000, 10000];
    const len = steps.find((m) => m * this.view.s >= 70) || 10000;
    const L = len * this.view.s, x = 14, y = this.h - 16;
    c.strokeStyle = '#334';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x, y - 5); c.lineTo(x, y); c.lineTo(x + L, y); c.lineTo(x + L, y - 5);
    c.stroke();
    c.fillStyle = '#334';
    c.font = '11px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'bottom';
    c.fillText(len >= 1000 ? `${len / 1000}m` : `${len}mm`, x + L / 2, y - 3);
  }

  poly(pts) {
    const c = this.ctx;
    c.beginPath();
    pts.forEach((p, i) => { const s = this.toScr(p); i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); });
    c.closePath();
  }

  wallLabel(w) {
    const len = G.wallLength(w);
    if (len * this.view.s < 40) return;
    const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l, ny = dx / l;
    const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    const s = this.toScr(mid);
    const off = (w.t / 2) * this.view.s + 10;
    let ang = Math.atan2(dy, dx);
    if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
    this.tag(fmtMM(len), s.x - nx * off, s.y - ny * off, ang, '#2b3440');
  }

  tag(text, x, y, ang = 0, color = '#2b3440') {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(ang);
    c.font = '600 11px sans-serif';
    const tw = c.measureText(text).width + 8;
    c.fillStyle = 'rgba(255,255,255,.88)';
    c.fillRect(-tw / 2, -8, tw, 16);
    c.fillStyle = color;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, 0, 0);
    c.restore();
  }

  drawFurniture(f, selected, bad) {
    const c = this.ctx;
    // 바닥 모양 경로 하나로 칠하기·빗금 자르기·테두리를 함께 쓴다
    const shape = new Path2D();
    if (f.type === 'plant') {   // 식물은 둥글게 그린다 (겹침 판정은 다른 가구처럼 사각형)
      const ct = this.toScr(f);
      shape.ellipse(ct.x, ct.y, (f.w / 2) * this.view.s, (f.d / 2) * this.view.s, f.rot * G.DEG, 0, Math.PI * 2);
    } else {
      G.furnitureOutline(f).forEach((p, i) => { const q = this.toScr(p); i ? shape.lineTo(q.x, q.y) : shape.moveTo(q.x, q.y); });
      shape.closePath();
    }
    // 식물의 색상은 화분 색이라 2D는 잎 색으로 칠한다
    // 비활성화한 가구: 아주 연한 색 + 점선 테두리(앞면 선도 점선)
    const off = !!f.disabled;
    // 중문의 색상은 문틀 색이라 바닥은 유리처럼 연하게 칠하고 문짝을 따로 그린다
    const fill = f.type === 'plant' ? '#7fb27a' : f.type === 'middle_door' ? '#cfe3ee' : f.color || '#cccccc';
    c.fillStyle = bad ? 'rgba(229,72,64,.45)' : hexA(fill, off ? 0.18 : f.elev > 0 ? 0.55 : 0.85);
    c.fill(shape);
    if (f.builtin) this.hatch(shape, G.furnitureCorners(f), off ? 'rgba(40,52,66,.18)' : 'rgba(40,52,66,.38)');
    c.lineWidth = selected ? 2.5 : 1.2;
    c.strokeStyle = selected ? '#2f6fed' : bad ? '#d9443b' : off ? 'rgba(30,40,50,.4)' : 'rgba(30,40,50,.75)';
    c.setLineDash(off ? [6, 4] : f.elev > 0 ? [5, 3] : []);
    c.stroke(shape);
    c.setLineDash([]);
    if (f.type === 'middle_door') this.drawMiddleDoorPanels(f, selected, off);
    // 앞면 표시 (로컬 +y 변, ㄱ자는 안쪽으로 꺾인 두 변). 식물·중문은 앞뒤가 없다
    else if (f.type !== 'plant') {
      c.strokeStyle = selected ? '#2f6fed' : off ? 'rgba(31,40,51,.4)' : '#1f2833';
      c.lineWidth = off ? 2 : 3;
      c.setLineDash(off ? [6, 4] : []);
      c.beginPath();
      G.furnitureFront(f).forEach((q, i) => { const s = this.toScr(q); i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); });
      c.stroke();
      c.setLineDash([]);
      if (f.type === 'wardrobe') this.drawWardrobeSwing(f, selected, off);
      if (f.type === 'bed') this.drawBedStorage(f, selected, off);
    }

    // 이름은 첫 조각 가운데에 쓴다 (보통 가구는 전체, ㄱ자는 뒤쪽 가로 — 전체 가운데는 비어 있는 안쪽 모서리다)
    const [x0, y0, x1, y1] = G.furnitureRects(f)[0];
    const lp = G.rotatePt((x0 + x1) / 2, (y0 + y1) / 2, f.rot * G.DEG);
    const ct = this.toScr({ x: f.x + lp.x, y: f.y + lp.y });
    const minSide = Math.min(x1 - x0, y1 - y0) * this.view.s;
    if (minSide > 18) {
      c.fillStyle = '#1f2833';
      c.font = `600 ${Math.min(13, Math.max(10, minSide / 4))}px sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      // 가로×깊이는 선택과 상관없이 늘 쓴다 (두 줄이 들어갈 만큼 클 때).
      // 맞춤 제작 가구는 그 아래에 '🛠️ 맞춤' 꼬리표 (세 줄이 안 들어가면 치수 줄 끝에 🛠️만, 치수 줄도 없으면 목록·속성에서만 보인다)
      const size = minSide > 30, tag = f.custom && minSide > 46;
      const lift = tag ? 7 : 0;
      c.fillText(f.name, ct.x, ct.y - (size ? 7 : 0) - lift);
      if (size) {
        c.font = '11px sans-serif';
        c.fillStyle = selected ? '#1f2833' : '#4a5563';
        c.fillText(`${fmtMM(f.w)}×${fmtMM(f.d)}${f.custom && !tag ? ' 🛠️' : ''}`, ct.x, ct.y + 8 - lift);
      }
      if (tag) this.customTag(ct.x, ct.y + 9 + 7, off);
    }
  }

  /** 붙박이장 예상 문 열림: 문짝마다(catalog.wardrobeLeaves) 앞면 경첩에서 90° 열린 문짝 선 + 닫힌 자리까지 점선 호 (방문 기호와 같은 꼴, 연하게) */
  drawWardrobeSwing(f, selected, off) {
    const leaves = wardrobeLeaves(f);
    if (!leaves.length) return;
    const c = this.ctx, y = f.d / 2, a = (WARDROBE_LEAF.open * Math.PI) / 180;
    const at = (x, yy) => { const p = G.rotatePt(x, yy, f.rot * G.DEG); return this.toScr({ x: f.x + p.x, y: f.y + p.y }); };
    c.save();
    c.strokeStyle = selected ? '#2f6fed' : off ? 'rgba(139,94,52,.3)' : 'rgba(139,94,52,.7)';
    for (const l of leaves) {
      const w = l.x1 - l.x0, dir = l.hinge === l.x0 ? 1 : -1;
      c.lineWidth = 1;
      c.setLineDash([4, 3]);
      c.beginPath();
      for (let i = 0; i <= 18; i++) {
        const t = (a * i) / 18, s = at(l.hinge + dir * w * Math.cos(t), y + w * Math.sin(t));
        i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y);
      }
      c.stroke();
      c.setLineDash([]);
      c.lineWidth = selected ? 2 : 1.5;
      const h = at(l.hinge, y), tip = at(l.hinge + dir * w * Math.cos(a), y + w * Math.sin(a));
      c.beginPath(); c.moveTo(h.x, h.y); c.lineTo(tip.x, tip.y); c.stroke();
    }
    c.restore();
  }

  /**
   * 수납 침대 서랍(catalog.bedStorage): 서랍 나오는 옆면을 머리 쪽 반 · 발 쪽 반으로 나눈 눈금 + 칸마다 다 뺐을 때 자리(점선 사각형, 벙커형은 깊게)와
   * '벙커'·'서랍' 글자. 붙박이장 예상 문 열림처럼 연하게 그려 옆에 비울 자리를 보인다.
   */
  drawBedStorage(f, selected, off) {
    const st = bedStorage(f);
    if (!st) return;
    const c = this.ctx, x = (st.side * f.w) / 2;
    const at = (lx, ly) => { const p = G.rotatePt(lx, ly, f.rot * G.DEG); return this.toScr({ x: f.x + p.x, y: f.y + p.y }); };
    const ink = selected ? '#2f6fed' : off ? 'rgba(139,94,52,.3)' : 'rgba(139,94,52,.7)';
    c.save();
    c.strokeStyle = ink;
    for (const m of st.mods) {
      const ins = 20, a = m.y0 + ins, b = m.y1 - ins, out = x + st.side * m.pull;
      c.lineWidth = 1.5;   // 옆면 서랍 앞판 자리
      c.beginPath();
      const p0 = at(x - st.side * 40, a), p1 = at(x - st.side * 40, b);
      c.moveTo(p0.x, p0.y); c.lineTo(p1.x, p1.y);
      c.stroke();
      c.lineWidth = 1;     // 다 뺐을 때 자리
      c.setLineDash([4, 3]);
      c.beginPath();
      [[x, a], [out, a], [out, b], [x, b]].forEach(([lx, ly], i) => { const q = at(lx, ly); i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y); });
      c.stroke();
      c.setLineDash([]);
      const mid = at((x + out) / 2, (a + b) / 2);
      if (Math.min(m.pull, b - a) * this.view.s > 26) {
        c.fillStyle = ink;
        c.font = '600 10px sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(BED_STORAGE.parts[m.kind].short, mid.x, mid.y);
      }
    }
    c.restore();
  }

  /** 중문 가구: 양옆 문틀(칠한 칸)과 레일마다 닫힌 유리 문짝(가는 사각형) — 원슬라이딩 한 짝 · 2연동 · 3연동(catalog.middleDoorPanels)
   *  + 앞쪽에 열리는 쪽 화살표(미는 끝 짝 가운데에서, f.mirror면 오른쪽으로) */
  drawMiddleDoorPanels(f, selected, off) {
    const c = this.ctx, T = MIDDLE_LEAF.t / 2, J = MIDDLE_LEAF.jamb;
    const rect = (x0, y0, x1, y1) => {
      c.beginPath();
      [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].forEach(([x, y], i) => {
        const p = G.rotatePt(x, y, f.rot * G.DEG), q = this.toScr({ x: f.x + p.x, y: f.y + p.y });
        i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y);
      });
      c.closePath();
    };
    const ink = selected ? '#2f6fed' : off ? 'rgba(31,40,51,.4)' : '#3b3f45';
    c.setLineDash(off ? [6, 4] : []);
    c.fillStyle = ink;
    for (const s of [-1, 1]) { rect(s * f.w / 2, -f.d / 2, s * (f.w / 2 - J), f.d / 2); c.fill(); }
    c.lineWidth = 1.2;
    c.strokeStyle = ink;
    c.fillStyle = off ? 'rgba(255,255,255,.4)' : 'rgba(255,255,255,.85)';
    const panels = middleDoorPanels(f);
    for (const p of panels) { rect(p.x0, p.y - T, p.x1, p.y + T); c.fill(); c.stroke(); }
    c.setLineDash([]);
    const lead = panels.find((p) => p.lead), m = (lead.x0 + lead.x1) / 2, w = lead.x1 - lead.x0, y = f.d / 2 + 70;
    const at = (x) => { const p = G.rotatePt(x, y, f.rot * G.DEG); return this.toScr({ x: f.x + p.x, y: f.y + p.y }); };
    const from = at(m - lead.open * w * 0.2), to = at(m + lead.open * w * 0.25);
    const ax = to.x - from.x, ay = to.y - from.y, al = Math.hypot(ax, ay) || 1, ux = ax / al, uy = ay / al, k = Math.min(7, al * 0.4);
    c.lineWidth = selected ? 2 : 1.5;
    c.beginPath();
    c.moveTo(from.x, from.y); c.lineTo(to.x, to.y);
    c.moveTo(to.x - ux * k - uy * k * 0.6, to.y - uy * k + ux * k * 0.6); c.lineTo(to.x, to.y);
    c.lineTo(to.x - ux * k + uy * k * 0.6, to.y - uy * k - ux * k * 0.6);
    c.stroke();
  }

  /** 빗금 — 경로(shape) 안을 45° 가는 선으로 채운다(선 간격은 화면 px로 늘 같다). pts: 경로를 덮는 도면 점들(mm) — 기본 포함 가구·배치 금지 구역 */
  hatch(shape, pts, color, gap = 7) {
    const c = this.ctx;
    const b = G.boundsOf(pts.map((p) => this.toScr(p)));
    c.save();
    c.clip(shape);
    c.strokeStyle = color;
    c.lineWidth = 1;
    c.beginPath();
    // 왼쪽 아래 → 오른쪽 위로 가는 선: x - y가 일정. 상자를 다 덮도록 x0 - (높이)부터 x1까지
    for (let k = b.minX - b.h; k <= b.maxX; k += gap) {
      c.moveTo(k, b.maxY);
      c.lineTo(k + b.h, b.minY);
    }
    c.stroke();
    c.restore();
  }

  /** 맞춤 제작 꼬리표 — 주황 둥근 칸에 '🛠️ 맞춤' (가운데 x, y) */
  customTag(x, y, faded) {
    const c = this.ctx, text = '🛠️ 맞춤';
    c.save();
    c.globalAlpha = faded ? 0.5 : 1;
    c.font = '600 10px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const w = c.measureText(text).width + 10, h = 15;
    c.beginPath();
    c.roundRect(x - w / 2, y - h / 2, w, h, 7);
    c.fillStyle = '#fff1e0';
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = '#e8590c';
    c.stroke();
    c.fillStyle = '#b4520a';
    c.fillText(text, x, y + 0.5);
    c.restore();
  }

  /** Shift+끌기 선택 사각형 */
  drawBox() {
    if (!this.box) return;
    const c = this.ctx, a = this.toScr(this.box.a), b = this.toScr(this.box.b);
    c.fillStyle = 'rgba(47,111,237,.08)';
    c.strokeStyle = '#2f6fed';
    c.lineWidth = 1;
    c.setLineDash([5, 3]);
    c.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    c.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    c.setLineDash([]);
  }

  drawTool() {
    const c = this.ctx, t = this.temp;
    if (!t) return;
    c.strokeStyle = '#e8590c';
    c.fillStyle = '#e8590c';
    c.lineWidth = 2;
    if (this.tool === 'wall' && t.pts.length && t.cursor) {
      const a = t.pts[t.pts.length - 1], b = t.cursor;
      const th = this.hooks.wallThickness?.() || 150;
      this.poly(G.wallCorners({ a, b, t: th, cap: true }));
      c.fillStyle = 'rgba(232,89,12,.35)';
      c.fill();
      const sa = this.toScr(a), sb = this.toScr(b);
      this.tag(`${fmtMM(G.dist(a, b))} mm`, (sa.x + sb.x) / 2, (sa.y + sb.y) / 2 - 16, 0, '#e8590c');
    }
    if (this.tool === 'room' && t.pts.length) {
      const pts = t.cursor ? [...t.pts, t.cursor] : t.pts;
      c.beginPath();
      pts.forEach((p, i) => { const s = this.toScr(p); i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); });
      c.setLineDash([6, 4]);
      c.stroke();
      c.setLineDash([]);
      for (const p of t.pts) { const s = this.toScr(p); c.fillRect(s.x - 3, s.y - 3, 6, 6); }
      if (pts.length >= 3) {
        const area = G.polygonArea(pts) / 1e6;
        const s = this.toScr(G.polygonCentroid(pts));
        this.tag(`${area.toFixed(2)}㎡`, s.x, s.y, 0, '#e8590c');
      }
    }
    if (t.lines) {
      for (const l of t.lines) this.dimLine(l.a, l.b, `${l.label} ${fmtMM(G.dist(l.a, l.b))}`);
    } else if ((this.tool === 'scale' || this.tool === 'measure') && t.a) {
      const b = t.b || t.cursor;
      if (!b) return;
      const d = G.dist(t.a, b);
      this.dimLine(t.a, b, `${fmtMM(d)} mm (${(d / 1000).toFixed(2)} m)`);
    }
  }

  /** 주황 치수선: 양 끝 눈금 + 가운데 길이 */
  dimLine(a, b, text) {
    const c = this.ctx, sa = this.toScr(a), sb = this.toScr(b);
    const len = Math.hypot(sb.x - sa.x, sb.y - sa.y) || 1;
    const nx = (-(sb.y - sa.y) / len) * 7, ny = ((sb.x - sa.x) / len) * 7;
    c.strokeStyle = '#e8590c';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(sa.x, sa.y); c.lineTo(sb.x, sb.y);
    for (const s of [sa, sb]) { c.moveTo(s.x - nx, s.y - ny); c.lineTo(s.x + nx, s.y + ny); }
    c.stroke();
    let ang = Math.atan2(sb.y - sa.y, sb.x - sa.x);
    if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
    this.tag(text, (sa.x + sb.x) / 2 - nx * 2, (sa.y + sb.y) / 2 - ny * 2, ang, '#e8590c');
  }
}

export function hexA(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function isTyping() {
  const el = document.activeElement;
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}
