// 둘러보기 — 현관 앞에서 문을 열고 들어가 방들을 차례로 돌아본다. 언제든 직접 걸을 수 있다.
//   자동: 현관 앞 → 문 열기 → 현관 안쪽 → 들를 곳마다 걸어가서 한 바퀴 둘러보기
//   직접: WASD·방향키로 걷기, 화면을 끌어서 고개 돌리기 (벽·가구는 통과하지 않는다)
// 좌표는 도면 mm(x, y), 카메라는 3D m(x, 눈높이, y)로 바꿔 쓴다.
import * as THREE from 'three';
import { state } from './store.js';
import * as G from './geometry.js';
import { buildGrid, isFree, nearestFree, findPath, roomCenters, orderByWalk, clearance, zonesOf, walkSteps, cellOf, centerOf } from './walkGrid.js';
import { innerBox } from './fixtures.js';
import { buildScenery } from './scenery.js';
import { buildHall } from './hall.js';
import { DOOR } from './catalog.js';
import { setGhost, buildSteelDoor, STEEL_DOOR } from './models3d.js';

const M = 0.001;
const EYE = 1.55;          // 눈높이 m
const SPEED = 1100;        // 자동으로 걷는 속도 mm/s
const WALK = 1400;         // 직접 걸을 때 mm/s
const TURN = 1.6;          // 방향키로 돌 때 rad/s
const LOOK_SEC = 12;       // 한 곳에서 한 바퀴 둘러보는 시간 s (걷는 속도와 따로. 천천히 시작·끝나서 가장 빠를 때 약 1 rad/s)
const DOOR_SEC = 1.8;
const MIDDLE_SEC = 0.9;    // 중문 가구가 옆으로 밀려 열리고 닫히는 시간 s
const ROOM_DOOR_SEC = 1.0; // 방문이 열리고 닫히는 시간 s
const ROOM_DOOR_NEAR = 1200;  // 문 틈에서 이만큼(mm) 가까이 오면 방문을 연다
const ROOM_DOOR_FAR = 2000;   // 이만큼(mm) 멀어지면 닫는다 (그 사이에서는 그대로 — 문 앞에서 서성여도 덜컹이지 않게)
const WARDROBE_SEC = 0.8;     // 붙박이장 문이 열리고 닫히는 시간 s
const WARDROBE_NEAR = 1200;   // 붙박이장 앞면에서 이만큼(mm) 가까이 오면 문을 연다
const WARDROBE_FAR = 1800;    // 이만큼 멀어지면 닫는다
const PITCH_OUT = -0.04;   // 현관 밖에서 시선 (거의 정면 — 현관문이 보이게)
const PITCH_WALK = -0.14;  // 집 안에서 걸을 때 시선 (약 8° 아래)
const PITCH_LOOK = -0.24;  // 들른 곳에서 둘러볼 때 시선 (약 14° 아래 — 바닥에 놓인 가구가 화면 가운데쯤 오게)
const DOOR_H = DOOR.h * M;  // 문 높이 m
const COFFER_INSET = 450;  // 우물천장: 벽에서 안쪽으로 들어온 폭 mm
const COFFER_DEPTH = 0.15; // 우물천장: 가운데가 올라간 높이 m
const COFFER_ROOMS = /거실/;      // 우물천장은 거실만(이 이름의 방, 없으면 아래쪽에서 가로가 가장 넓은 공간). 다른 방은 네모난 LED 방등

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const angDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export class Tour {
  constructor(view, { onExit, onRepick }) {
    this.view = view;
    this.onExit = onExit;
    this.onRepick = onRepick;
    this.keys = new Set();
    this.group = new THREE.Group();
  }

  /* ---------- 시작 · 끝 ---------- */
  start() {
    const plan = state.plan, e = plan.entrance;
    this.door = e;
    this.mid = { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 };
    // 들어온 뒤에는 현관문을 닫힌 것으로 쳐서 다시 밖으로 나가지 않게 한다. 창(틈에 낸 창 포함)도 벽으로 친다
    const solid = plan.walls.concat(plan.windows.map((w) => ({ a: w.a, b: w.b, t: w.t, cap: false })));
    const closed = solid.concat([{ a: e.a, b: e.b, t: e.t, cap: false }]);
    this.grid = buildGrid(closed, state.furniture);
    this.closedWalls = closed;
    this._closedPolys = null;
    // 집 바깥(공용 홀) — 벽·창·현관문과 모든 틈을 막은 칸 지도에서 테두리부터 채운 곳. 문짝 투명(updateDoorsGhost)이 쓴다
    const closers = G.findWindowGaps(plan.walls, { skip: [], outsideOnly: false }).map((g) => ({ ...g, cap: false }));
    this.isOutside = G.outsideTester(closed.concat(closers).map((w) => G.wallCorners({ ...w, cap: !!w.cap })));
    // 직접 걷기는 현관문이 열린 지도로 — 닫힌 지도를 쓰면 현관 앞(빈 칸)에서 문으로 못 들어간다
    this.walkGrid = buildGrid(solid, state.furniture);
    this.outside = { x: this.mid.x + e.out.x * 1400, y: this.mid.y + e.out.y * 1400 };
    this.inside = nearestFree(this.grid, { x: this.mid.x - e.out.x * 900, y: this.mid.y - e.out.y * 900 })
      || { x: this.mid.x - e.out.x * 900, y: this.mid.y - e.out.y * 900 };
    this.planPlaces(closed);

    // 엘리베이터에서 내린 쪽(공용 홀 뒷벽 — hall.js)을 보고 시작해 현관문 쪽으로 돌아선다
    this.pos = { ...this.outside };
    this.yaw = Math.atan2(e.out.y, e.out.x);
    this.pitch = PITCH_OUT;
    this.steps = [
      { type: 'turn', t: 3.4, hold: 1.4, to: Math.atan2(-e.out.y, -e.out.x), text: '엘리베이터에서 내려 현관 앞에 섰습니다' },
      { type: 'door', t: DOOR_SEC, text: '현관문을 엽니다' },
      { type: 'go', via: [this.mid], to: this.inside, text: '들어갑니다' },
      { type: 'look', t: LOOK_SEC, text: '현관 둘러보는 중' },
      ...this.places.flatMap((p, i) => [
        { type: 'go', to: p, text: `${p.name}(으)로 갑니다`, place: i },
        { type: 'look', t: LOOK_SEC, text: `${p.name} 둘러보는 중`, place: i },
      ]),
    ];
    this.si = 0;
    this.auto = true;
    this.finished = false;
    this.ghosted = null;  // 현관을 지나 집 안에 있는지 (바뀔 때만 문짝 모습을 바꾼다)

    const v = this.view;
    this.saved = { pos: v.camera.position.clone(), target: v.controls.target.clone(), fov: v.camera.fov, far: v.camera.far };
    v.controls.enabled = false;
    v.camera.fov = 70;
    v.camera.far = 6000;            // 창밖 먼 산까지
    v.camera.updateProjectionMatrix();
    v.scene.fog = new THREE.Fog('#dbe6ee', 500, 4200);   // 먼 산·시가지는 뿌옇게
    v.setTourMode(true);
    this.buildScene();
    v.scene.add(this.group);

    this.makeHud();
    this.bind();
    this.applyCamera();
    this.updateHud();
  }

  exit() {
    const v = this.view;
    if (this.isFull()) this.toggleFull();   // 나가면 전체 화면도 끈다
    this.unbind();
    this.hud?.remove();
    v.scene.remove(this.group);
    this.group.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); }
    });
    this.scenery?.dispose();
    v.scene.fog = null;
    v.setTourMode(false);
    v.camera.fov = this.saved.fov;
    v.camera.far = this.saved.far;
    v.camera.position.copy(this.saved.pos);
    v.controls.target.copy(this.saved.target);
    v.camera.updateProjectionMatrix();
    v.controls.enabled = true;
    v.controls.update();
    this.onExit?.();
  }

  /**
   * 들를 곳(this.places)과 거실(this.living)을 정한다.
   * 방문(중문 포함)을 모두 닫은 벽 지도에서 이어진 빈 칸을 구역으로 나눈다 — 가장 넓은 구역이 거실·주방·복도가 트인 공간이고,
   * 나머지(방문 너머)는 방이다. 방은 모두 들르고, 트인 공간에서는 거실과 주방을 한 번씩 들른다. 현관은 들어가자마자 둘러본다.
   * 방문이 하나도 없으면 구역이 안 나뉘므로 예전처럼 빈 칸 봉우리(roomCenters)로 고른다.
   */
  planPlaces(closed) {
    const plan = state.plan, g = this.grid, cell = g.cell;
    const roomDoors = plan.doors.filter((d) => G.dist(d.a, d.b) > 0);
    const zg = buildGrid(closed.concat(roomDoors.map((d) => ({ a: d.a, b: d.b, t: d.t, cap: false }))), []);
    const { label, sizes } = zonesOf(zg);
    const zoneAt = (p) => { const q = isFree(zg, p) ? p : nearestFree(zg, p, 5); if (!q) return -1; const [i, j] = cellOf(zg, q); return label[j * zg.nx + i]; };
    const steps = walkSteps(g, this.inside), clr = clearance(g);
    // 구역마다 걸어서 닿는 칸과 무게중심
    const zones = sizes.map((n, z) => ({ z, area: n * cell * cell, cells: [], sx: 0, sy: 0 }));
    for (let k = 0; k < label.length; k++) {
      const z = label[k];
      if (z < 0) continue;
      const c = centerOf(zg, k % zg.nx, Math.floor(k / zg.nx));
      zones[z].sx += c.x; zones[z].sy += c.y;
    }
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const k = j * g.nx + i;
      if (!isFinite(steps[k])) continue;
      const c = centerOf(g, i, j), z = zoneAt(c);
      if (z >= 0) zones[z].cells.push({ ...c, clr: clr[k] });
    }
    /** 구역 안에서 target에 가장 가까운, 몸 둘레가 넉넉한(가구·벽에서 30cm 더) 칸. 그런 칸이 없으면 가장 넉넉한 칸 */
    const spotIn = (zone, target) => {
      const roomy = zone.cells.filter((c) => c.clr >= 3);
      const pool = roomy.length ? roomy : zone.cells;
      let best = null, bd = Infinity;
      for (const c of pool) {
        const d = roomy.length ? Math.hypot(c.x - target.x, c.y - target.y) : -c.clr;
        if (d < bd) { bd = d; best = c; }
      }
      return best && { x: best.x, y: best.y };
    };
    const centroid = (zone) => { const n = sizes[zone.z]; return { x: zone.sx / n, y: zone.sy / n }; };
    const fzone = state.furniture.map((f) => ({ f, z: zoneAt(f) }));
    // 빈 칸이 하나도 없는 지도(벽이 한 줄뿐인 도면 등)는 구역이 없다 — 빈 구역으로 두어 아래에서 들를 곳만 비게 한다
    const main = zones.reduce((a, b) => (b.area > a.area ? b : a), zones[0]) || { z: -2, area: 0, cells: [], sx: 0, sy: 0 };
    const entr = zoneAt(this.inside);

    const places = [];
    const has = (re) => places.some((p) => re.test(p.name));
    const add = (p, name, zone) => { if (p && !places.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 600)) places.push({ ...p, name, zone }); };
    // 방문 너머 구역 = 방 (몸이 설 만한 넓이가 있는 곳만 — 붙박이 창고·실외기실은 뺀다)
    if (roomDoors.length) {
      for (const zone of zones) {
        if (zone === main || zone.z === entr || zone.area < 1e6 || !zone.cells.length) continue;
        const p = spotIn(zone, centroid(zone));
        const named = p && plan.rooms.find((r) => G.pointInPoly(p, r.pts));
        if (named && /복도|현관/.test(named.name)) continue;
        add(p, named?.name || this.guessRoom(fzone.filter((x) => x.z === zone.z).map((x) => x.f)), zone.z);
      }
    }
    // 이름 붙은 방은 꼭 들른다 — 욕실처럼 설비로 좁아져 '방 한가운데'가 안 잡히는 방도 변기·세면대를 보여 준다
    for (const r of plan.rooms) {
      if (places.some((p) => p.name === r.name) || /복도|현관/.test(r.name) || G.polygonArea(r.pts) < 1.5e6) continue;
      const p = this.roomSpot(r);
      if (p && findPath(g, this.inside, p)) add(p, r.name, zoneAt(p));
    }
    // 트인 공간: 거실 한 번 · 주방 한 번
    this.places = places;
    this.living = this.findLiving();
    if (!has(/거실/) && this.living) {
      const lb = this.living.box || innerBox(this.living.room, plan.walls);
      if (lb) {
        const zone = zones[zoneAt({ x: (lb.minX + lb.maxX) / 2, y: (lb.minY + lb.maxY) / 2 })] || main;
        add(spotIn(zone, { x: (lb.minX + lb.maxX) / 2, y: (lb.minY + lb.maxY) / 2 }), '거실', zone.z);
      }
    }
    if (!has(/주방|부엌/)) {
      const k = fzone.find((x) => /^kitchen/.test(x.f.type) && x.z === main.z) || fzone.find((x) => /^fridge/.test(x.f.type) && x.z === main.z);
      if (k) {
        // 싱크대 앞 80cm쯤 (ㄱ자는 꺾인 안쪽이 바로 서는 자리라 가운데)
        const f = k.f, a = f.rot * G.DEG, off = f.type === 'kitchen_l' ? 0 : f.d / 2 + 800;
        add(spotIn(main, { x: f.x - Math.sin(a) * off, y: f.y + Math.cos(a) * off }), '주방', main.z);
      }
    }
    // 방문이 없는 도면(방이 안 나뉨)이거나 거실·주방을 못 찾았으면 빈 칸 봉우리로 채운다
    // ('같은 방' 판단은 가구를 빼고 벽만 본다 — 침대가 방 가운데를 가로막아도 한 방이다)
    const peaks = roomCenters(g, this.inside, { sightGrid: buildGrid(closed, []) });
    const wantMain = roomDoors.length ? 2 : Infinity;
    for (const p of peaks) {
      const z = zoneAt(p);
      if (places.filter((q) => q.zone === main.z).length >= wantMain) break;
      if (z !== main.z && roomDoors.length) continue;
      if (places.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 2500)) continue;
      add(p, this.placeName(p, places.length), z);
    }
    // 같은 이름이 여럿이면 번호를 붙인다 (침실 1 · 침실 2)
    this.places = orderByWalk(g, this.inside, places);
    const count = {}, seen = {};
    for (const p of this.places) count[p.name] = (count[p.name] || 0) + 1;
    for (const p of this.places) if (count[p.name] > 1) p.name = `${p.name} ${(seen[p.name] = (seen[p.name] || 0) + 1)}`;
    if (this.living?.box) {
      const b = this.living.box, inBox = (q) => q.x > b.minX && q.x < b.maxX && q.y > b.minY && q.y < b.maxY;
      this.living.place = this.places.find((p) => p.name === '거실') || this.places.find(inBox);
      if (this.living.place && /^공간 \d+$/.test(this.living.place.name)) this.living.place.name = '거실';
    }
  }

  /** 방 이름이 없을 때 그 방 가구로 짐작한 이름 */
  guessRoom(fs) {
    const t = new Set(fs.map((f) => f.type));
    if (['toilet', 'bathtub', 'shower', 'basin', 'bath_shelf', 'bath_upper_shelf'].some((x) => t.has(x))) return '욕실';
    if (t.has('bed')) return '침실';
    if ([...t].some((x) => /^(kitchen|microwave)/.test(x))) return '주방';
    if (t.has('wardrobe') || t.has('drawer') || t.has('vanity')) return '드레스룸';
    if (['washer', 'top_washer', 'wash_tower'].some((x) => t.has(x))) return '다용도실';
    if (t.has('aircon_outdoor') || t.has('erv')) return '실외기실';
    if ([...t].some((x) => /^(kimchi|fridge)/.test(x))) return '펜트리';
    if (t.has('desk')) return '서재';
    return '방';
  }

  /** 방 안에서 설 자리: 방 가운데에 가장 가까운 빈 칸 (방이 꽉 찼으면 문 앞쯤) */
  roomSpot(room) {
    const g = this.grid, b = G.boundsOf(room.pts);
    let c = G.polygonCentroid(room.pts);
    if (!G.pointInPoly(c, room.pts)) c = { x: b.minX + b.w / 2, y: b.minY + b.h / 2 };
    let best = null;
    for (let y = b.minY + g.cell / 2; y < b.maxY; y += g.cell) {
      for (let x = b.minX + g.cell / 2; x < b.maxX; x += g.cell) {
        const p = { x, y };
        if (!isFree(g, p) || !G.pointInPoly(p, room.pts)) continue;
        const d = Math.hypot(x - c.x, y - c.y);
        if (!best || d < best.d) best = { p, d };
      }
    }
    if (best) return best.p;
    const p = nearestFree(g, c, 15);
    return p && Math.hypot(p.x - c.x, p.y - c.y) < 1500 ? p : null;
  }

  /** 방 이름: 그려 둔 방 안이면 그 이름, 아니면 '공간 n' */
  /**
   * 거실 자리. 이름이 '거실'인 방이 있으면 그 방, 없으면 **도면 아래쪽(아래 바깥벽에 닿은) 공간 가운데 가로가 가장 넓은 곳**.
   * 가로·세로 2.4m가 안 되는 곳(긴 발코니 등)은 뺀다. 반환: { room } | { box, place? } | null
   */
  findLiving() {
    const plan = state.plan;
    const named = plan.rooms.find((r) => COFFER_ROOMS.test(r.name));
    if (named) return { room: named };
    const bottom = this.grid.bounds.maxY;   // 벽 중심선의 바깥 사각형 아랫변
    if (plan.rooms.length) {
      const c = plan.rooms.map((room) => ({ room, b: innerBox(room, plan.walls) }))
        .filter(({ b }) => b && bottom - b.maxY < 800 && b.maxX - b.minX >= 2400 && b.maxY - b.minY >= 2400)
        .sort((x, y) => (y.b.maxX - y.b.minX) - (x.b.maxX - x.b.minX))[0];
      return c ? { room: c.room } : null;
    }
    // 방이 없으면 아래 바깥벽 80cm 안쪽 줄을 가로로 훑어 벽 사이 구간을 공간으로 본다. 아래쪽 방들은 바깥벽까지 닿는
    // 칸막이벽으로 나뉘므로 이 줄에서는 문 틈으로 새지 않는다 (방 가운데에서 재면 문 틈으로 옆방까지 잰다)
    const polys = this.closedPolys(), b = this.grid.bounds, y0 = bottom - 800;
    const free = (x) => !polys.some((poly) => G.pointInPoly({ x, y: y0 }, poly));
    let best = null, start = null;
    for (let x = b.minX; x <= b.maxX + 50; x += 50) {
      const f = x <= b.maxX && free(x);
      if (f && start === null) start = x;
      if (!f && start !== null) { if (!best || x - start > best.w) best = { x0: start, x1: x - 50, w: x - 50 - start }; start = null; }
    }
    if (!best || best.w < 2400) return null;
    const p = { x: (best.x0 + best.x1) / 2, y: y0 };
    const reach = (dx, dy) => Math.min(...polys.map((poly) => G.rayHit(p, dx, dy, poly)));
    const down = reach(0, 1), up = reach(0, -1);
    if (!isFinite(down) || !isFinite(up) || up + down < 2400) return null;
    // 위쪽이 주방으로 트여 있으면 끝없이 길어지므로 깊이는 가로의 1.2배(최소 3m)까지만
    const maxY = y0 + down, box = { minX: best.x0, maxX: best.x1, minY: maxY - Math.min(up + down, Math.max(3000, best.w * 1.2)), maxY };
    const inBox = (q) => q.x > box.minX && q.x < box.maxX && q.y > box.minY && q.y < box.maxY;
    const cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;
    const place = this.places.filter(inBox).sort((u, v) => Math.hypot(u.x - cx, u.y - cy) - Math.hypot(v.x - cx, v.y - cy))[0];
    return { box, place };
  }

  /** 창·현관문 틈까지 막은 벽 다각형 (재기용) */
  closedPolys() {
    return (this._closedPolys ||= this.closedWalls.map((w) => G.wallCorners(w)));
  }

  placeName(p, i) {
    const r = state.plan.rooms.find((room) => G.pointInPoly(p, room.pts));
    return r ? r.name : `공간 ${i + 1}`;
  }

  /* ---------- 3D: 현관문 · 문틀 위 벽 · 천장 ---------- */
  buildScene() {
    const e = this.door, H = state.plan.wallHeight * M;
    // 현관문은 두꺼운 철문(models3d.buildSteelDoor)이고 집 밖(공용 홀) 쪽으로 열린다. 경첩 끝을 축으로 돈다.
    // 경첩은 도면의 현관문(plan.doors 가운데 현관 자리, a = 경첩 끝)을 따르고, 없으면 entrance의 a 끝
    const pd = (state.plan.doors || []).find((d) => G.distToSegment({ x: (d.a.x + d.b.x) / 2, y: (d.a.y + d.b.y) / 2 }, e.a, e.b).dist < 200);
    const [hinge, latch] = pd && G.dist(pd.a, e.b) < G.dist(pd.a, e.a) ? [e.b, e.a] : [e.a, e.b];
    const dx = latch.x - hinge.x, dy = latch.y - hinge.y, len = Math.hypot(dx, dy);
    const ang = -Math.atan2(dy, dx);
    this.pivot = new THREE.Group();
    this.pivot.position.set(hinge.x * M, 0, hinge.y * M);
    this.pivot.rotation.y = ang;
    // 문짝 로컬 +z는 도면에서 경첩→끝 방향의 왼쪽 법선 (-dy, dx) — 그쪽이 바깥이면 바깥 면(도어록 번호 키)을 +z에
    const outZ = (-dy * e.out.x + dx * e.out.y) >= 0 ? 1 : -1;
    const leaf = buildSteelDoor(len * M - 0.02, DOOR_H, STEEL_DOOR.t, outZ);
    leaf.position.x = 0.01;
    this.pivot.add(leaf);
    // 바깥(공용 홀) 쪽으로 열리도록 돌릴 방향을 고른다
    const tryAng = (s) => {
      const r = ang + s * (Math.PI / 2);
      const cx = Math.cos(-r), cy = Math.sin(-r); // 문짝이 향하는 방향 (도면 좌표)
      return cx * e.out.x + cy * e.out.y;
    };
    this.doorOpen = (tryAng(1) > tryAng(-1) ? 1 : -1) * (Math.PI / 2) * 0.95;
    this.doorBase = ang;
    this.group.add(this.pivot);
    // 문 위 벽 (문 높이 ~ 천장)
    if (H > DOOR_H) {
      const head = new THREE.Mesh(new THREE.BoxGeometry(len * M, H - DOOR_H, e.t * M), new THREE.MeshStandardMaterial({ color: '#f5f2ec', roughness: 0.9 }));
      head.position.set(this.mid.x * M, (H + DOOR_H) / 2, this.mid.y * M);
      head.rotation.y = ang;
      this.group.add(head);
    }
    this.buildCeiling(H);
    // 현관 밖 공용 홀: 엘리베이터 · 계단실 · 바깥이 보이는 큰 창 (출발점 뒤쪽)
    this.hall = buildHall({ entrance: e, walls: state.plan.walls, isOutside: this.isOutside, H, floor: state.plan.floor || 10 });
    this.group.add(this.hall.group);
    // 창밖 풍경: 층수만큼 아래에 땅, 앞 도로·빌라, 사방 아파트, 먼 산
    const b = this.grid.bounds, t = 100;   // 벽 중심선 바깥 사각형 + 바깥벽 두께 절반
    this.scenery = buildScenery({ minX: (b.minX - t) * M, maxX: (b.maxX + t) * M, minZ: (b.minY - t) * M, maxZ: (b.maxY + t) * M, floor: state.plan.floor || 10 });
    this.group.add(this.scenery.group);
    // 실내 조명: 은은한 전체광 + 눈 위에서 따라다니는 등
    this.group.add(new THREE.AmbientLight('#fffaf2', 0.35));
    this.lamp = new THREE.PointLight('#fff4e0', 1.8, 8, 1.2);
    this.group.add(this.lamp);
  }

  /**
   * 방을 안 그린 도면에서 들를 곳 p(공간 한가운데)를 둘러싼 칸. 창·현관문 틈은 막고, 축마다 양쪽 벽까지 잰 거리 중
   * **짧은 쪽**으로 p를 가운데 둔 칸을 만든다 — 반대쪽은 문 틈으로 새어 옆방 벽까지 잴 수 있어서다.
   */
  spanBox(p) {
    const polys = this.closedPolys();
    const reach = (dx, dy) => Math.min(...polys.map((poly) => G.rayHit(p, dx, dy, poly)));
    const hx = Math.min(reach(1, 0), reach(-1, 0)), hy = Math.min(reach(0, 1), reach(0, -1));
    if (!isFinite(hx) || !isFinite(hy)) return null;
    return { minX: p.x - hx, maxX: p.x + hx, minY: p.y - hy, maxY: p.y + hy };
  }

  /** 우물천장을 둘 칸: 거실 자리(findLiving). 그것도 없고 방을 하나도 안 그렸으면 가장 넓은 들를 곳(가로·세로 2.4m 이상) 하나 */
  cofferBoxes() {
    const plan = state.plan, raw = [], lv = this.living;
    if (lv?.room) {
      const b = innerBox(lv.room, plan.walls);
      if (b) raw.push(b);
    } else if (lv?.box) {
      raw.push(lv.box);
    } else if (!plan.rooms.length) {
      const big = this.places.map((p) => this.spanBox(p))
        .filter((b) => b && b.maxX - b.minX >= 2400 && b.maxY - b.minY >= 2400)
        .sort((a, b) => (b.maxX - b.minX) * (b.maxY - b.minY) - (a.maxX - a.minX) * (a.maxY - a.minY));
      if (big[0]) raw.push(big[0]);
    }
    const out = [];
    for (const b of raw) {
      const c = { minX: b.minX + COFFER_INSET, maxX: b.maxX - COFFER_INSET, minY: b.minY + COFFER_INSET, maxY: b.maxY - COFFER_INSET };
      if (c.maxX - c.minX < 1000 || c.maxY - c.minY < 1000) continue;
      if (out.some((o) => c.minX < o.maxX && o.minX < c.maxX && c.minY < o.maxY && o.minY < c.maxY)) continue;
      out.push(c);
    }
    return out;
  }

  /** 천장: 우물천장 자리는 구멍을 내고, 한 단 위에 판 + 옆면 + 간접조명 띠를 붙인다 */
  buildCeiling(H) {
    const b = this.grid.bounds, pad = 2000;
    const rect = (x0, y0, x1, y1) => [new THREE.Vector2(x0 * M, y0 * M), new THREE.Vector2(x1 * M, y0 * M), new THREE.Vector2(x1 * M, y1 * M), new THREE.Vector2(x0 * M, y1 * M)];
    const shape = new THREE.Shape(rect(b.minX - pad, b.minY - pad, b.maxX + pad, b.maxY + pad));
    const coffers = this.cofferBoxes();
    for (const c of coffers) shape.holes.push(new THREE.Path(rect(c.minX, c.minY, c.maxX, c.maxY).reverse()));
    // 천장은 조명과 무관하게 밝게 (MeshBasic). Shape의 (x, y)를 회전해 3D (x, H, y)에 놓는다.
    const flat = (geo, color, y) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      m.rotation.x = Math.PI / 2;
      m.position.y = y;
      this.group.add(m);
      return m;
    };
    flat(new THREE.ShapeGeometry(shape), '#ebe7e0', H);
    for (const c of coffers) {
      flat(new THREE.ShapeGeometry(new THREE.Shape(rect(c.minX, c.minY, c.maxX, c.maxY))), '#f7f3ec', H + COFFER_DEPTH);
      const side = new THREE.MeshBasicMaterial({ color: '#ddd7cd', side: THREE.DoubleSide });
      const led = new THREE.MeshBasicMaterial({ color: '#ffe3b3' });
      const w = (c.maxX - c.minX) * M, d = (c.maxY - c.minY) * M, cx = (c.minX + c.maxX) / 2 * M, cz = (c.minY + c.maxY) / 2 * M;
      for (const [len, x, z, rotY, inX, inZ] of [
        [w, cx, c.minY * M, 0, 0, 1], [w, cx, c.maxY * M, 0, 0, -1],
        [d, c.minX * M, cz, Math.PI / 2, 1, 0], [d, c.maxX * M, cz, Math.PI / 2, -1, 0],
      ]) {
        const face = new THREE.Mesh(new THREE.PlaneGeometry(len, COFFER_DEPTH), side);
        face.position.set(x, H + COFFER_DEPTH / 2, z);
        face.rotation.y = rotY;
        this.group.add(face);
        // 간접조명: 올라간 판 가장자리를 따라 빛나는 띠
        const strip = new THREE.Mesh(new THREE.BoxGeometry(rotY ? 0.03 : len, 0.02, rotY ? len : 0.03), led);
        strip.position.set(x + inX * 0.05, H + COFFER_DEPTH - 0.02, z + inZ * 0.05);
        this.group.add(strip);
      }
    }
    this.coffers = coffers.length;
    this.buildLeds(H, coffers);
  }

  /**
   * 우물천장이 아닌 방마다 천장 가운데 네모난 LED 방등 (방 짧은 변에 따라 600 / 450 / 300mm).
   * 방 영역이 있으면 방마다(방 안쪽 상자 가운데), 없으면 들를 곳마다. 등 밑에 은은한 빛도 하나씩 둔다.
   */
  buildLeds(H, coffers) {
    const plan = state.plan;
    const inCoffer = (p) => coffers.some((c) => p.x > c.minX && p.x < c.maxX && p.y > c.minY && p.y < c.maxY);
    // 벽등(가구 wall_light)이 있는 방은 그 등이 방을 밝히므로 천장 방등을 달지 않는다 (예: 실외기실 — 문 들어가서 오른쪽 벽 등)
    const wallLights = state.furniture.filter((f) => f.type === 'wall_light' && !f.disabled);
    const lit = (r) => wallLights.some((f) => G.pointInPoly(f, r.pts));
    // 방 영역이 있으면 방 안쪽 상자 가운데, 없으면 들를 곳(그 공간의 한가운데) 자리. 크기는 둘레 칸의 짧은 변으로
    const cand = plan.rooms.length
      ? plan.rooms.filter((r) => r !== this.living?.room && !lit(r)).map((r) => innerBox(r, plan.walls)).filter(Boolean)
        .map((b) => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, b }))
      : this.places.filter((p) => !wallLights.some((f) => Math.hypot(f.x - p.x, f.y - p.y) < 1500)).map((p) => ({ x: p.x, y: p.y, b: this.spanBox(p) }));
    const spots = [];
    for (const { x, y, b } of cand) {
      const short = b ? Math.min(b.maxX - b.minX, b.maxY - b.minY) : 2000;
      if (inCoffer({ x, y }) || spots.some((q) => Math.hypot(q.x - x, q.y - y) < 1200)) continue;
      spots.push({ x, y, size: short >= 2600 ? 600 : short >= 1600 ? 450 : 300 });
    }
    const frame = new THREE.MeshBasicMaterial({ color: '#f1f0ec' });
    const panel = new THREE.MeshBasicMaterial({ color: '#fffef8' });
    const edge = new THREE.MeshBasicMaterial({ color: '#dcd9d2' });
    // 벽등 빛: 등 앞(로컬 +y) 30cm, 등 높이에서. 빛 개수 한도(열 개)는 벽등이 먼저 쓴다
    for (const f of wallLights.slice(0, 10)) {
      const fwd = G.rotatePt(0, f.d / 2 + 300, (f.rot || 0) * G.DEG);
      const light = new THREE.PointLight('#fff1dc', 0.5, 4, 1.5);
      light.position.set((f.x + fwd.x) * M, ((f.elev || 0) + f.h / 2) * M, (f.y + fwd.y) * M);
      this.group.add(light);
    }
    const lightLeft = Math.max(0, 10 - wallLights.length);
    for (const [i, s] of spots.entries()) {
      const L = s.size * M, x = s.x * M, z = s.y * M;
      const body = new THREE.Mesh(new THREE.BoxGeometry(L + 0.03, 0.035, L + 0.03), frame);   // 테두리 틀
      body.position.set(x, H - 0.0175, z);
      const rim = new THREE.Mesh(new THREE.BoxGeometry(L + 0.012, 0.004, L + 0.012), edge);    // 틀과 발광면 사이 홈
      rim.position.set(x, H - 0.036, z);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(L, L), panel);                         // 발광면 (아래를 본다)
      face.rotation.x = Math.PI / 2;
      face.position.set(x, H - 0.039, z);
      this.group.add(body, rim, face);
      if (i < lightLeft) {   // 빛은 벽등과 합쳐 열 개까지만 (많으면 셰이더가 무거워진다)
        const light = new THREE.PointLight('#fff6e8', 0.45, 4.5, 1.5);
        light.position.set(x, H - 0.25, z);
        this.group.add(light);
      }
    }
    this.leds = spots.length;
  }

  /* ---------- 매 프레임 ---------- */
  update(dt) {
    dt = Math.min(dt, 0.1);
    this.manual(dt);
    if (this.auto && !this.finished) this.autoStep(dt);
    this.updateDoorsGhost();
    this.updateMiddleDoors(dt);
    this.updateRoomDoors(dt);
    this.updateWardrobeDoors(dt);
    this.applyCamera();
  }

  /**
   * 중문 가구(middle_door): 가까이 가면(문 앞뒤 1.5m, 문 폭 양옆 60cm 안) 문짝을 옆으로 밀어 열고, 멀어지면 닫는다.
   * 짝마다 catalog.middleDoorPanels의 shift만큼 민다(models3d가 leaf.userData.slide에 남긴다). 여닫는 데 MIDDLE_SEC.
   * 열린 정도는 가구 3D 묶음의 userData.openK — 도면을 다시 그려 묶음을 새로 만들면 닫힌 자리에서 다시 시작한다.
   */
  updateMiddleDoors(dt) {
    for (const f of state.furniture) {
      if (f.type !== 'middle_door' || f.disabled) continue;
      const obj = this.view.fmap.get(f.id)?.obj;
      if (!obj) continue;
      const l = G.rotatePt(this.pos.x - f.x, this.pos.y - f.y, -f.rot * G.DEG);
      const near = Math.abs(l.y) < 1500 && Math.abs(l.x) < f.w / 2 + 600;
      const k0 = obj.userData.openK || 0, k = Math.max(0, Math.min(1, k0 + (near ? dt : -dt) / MIDDLE_SEC));
      if (k === k0) continue;
      obj.userData.openK = k;
      const e = ease(k);
      for (const leaf of obj.children) {
        const s = leaf.userData.slide;
        if (s) leaf.position.x = s.x + s.shift * e;
      }
    }
  }

  /**
   * 붙박이장(wardrobe, 문 있는 것 — 냉장고장 위 장 포함): 앞면에서 WARDROBE_NEAR 안(앞쪽, 장 폭 바깥은 그만큼 거리로)에 들어오면
   * 여닫이 문짝(models3d — 경첩 축 그룹의 userData.swing)을 열고 WARDROBE_FAR보다 멀어지면 닫는다. 안(userData.inside — 선반·옷)은 열려 있을 때만 보인다.
   * 열린 정도는 가구 3D 묶음의 userData.openK — 가구를 다시 그리면 닫힌 자리에서 다시 시작한다.
   */
  updateWardrobeDoors(dt) {
    for (const f of state.furniture) {
      if (f.type !== 'wardrobe' || f.noDoor || f.disabled) continue;
      const obj = this.view.fmap.get(f.id)?.obj;
      if (!obj) continue;
      let u = obj.userData;
      if (!u.leaves) {
        u.leaves = []; u.insides = [];
        obj.traverse((o) => { if (o.userData.swing !== undefined) u.leaves.push(o); if (o.userData.inside) u.insides.push(o); });
      }
      if (!u.leaves.length) continue;
      const l = G.rotatePt(this.pos.x - f.x, this.pos.y - f.y, -f.rot * G.DEG);
      const front = l.y - f.d / 2, side = Math.max(0, Math.abs(l.x) - f.w / 2);
      const d = front < -50 ? Infinity : Math.hypot(Math.max(0, front), side);   // 장 뒤(벽 너머)에서는 열지 않는다
      if (d < WARDROBE_NEAR) u.want = true;
      else if (d > WARDROBE_FAR) u.want = false;
      const k0 = u.openK || 0, k = Math.max(0, Math.min(1, k0 + (u.want ? dt : -dt) / WARDROBE_SEC));
      if (k === k0) continue;
      u.openK = k;
      const e = ease(k);
      for (const leaf of u.leaves) leaf.rotation.y = leaf.userData.swing * e;
      for (const o of u.insides) o.visible = k > 0;
    }
  }

  /**
   * 방문(현관문 빼고 plan.doors 전부 — 여닫이·양여닫이·미닫이·미서기·중문): 둘러보기는 닫힌 채 시작하고,
   * 문 틈(문 폭 선분)에서 ROOM_DOOR_NEAR 안에 들어오면 열고 ROOM_DOOR_FAR보다 멀어지면 닫는다.
   * 다 열리면 view.poseDoor가 문짝을 형태만 보이게 한다. 문짝은 길 찾기 장애물이 아니라 닫혀 있어도 지나갈 수 있다.
   */
  updateRoomDoors(dt) {
    for (const c of this.view.roomDoors || []) {
      const dx = this.pos.x - c.mid.x, dy = this.pos.y - c.mid.y;
      const along = Math.max(0, Math.abs(dx * c.u.x + dy * c.u.y) - c.half), across = dx * c.u.y - dy * c.u.x;
      const d = Math.hypot(along, across);
      if (d < ROOM_DOOR_NEAR) c.want = true;
      else if (d > ROOM_DOOR_FAR) c.want = false;
      const k = Math.max(0, Math.min(1, c.k + (c.want ? dt : -dt) / ROOM_DOOR_SEC));
      if (k !== c.k) this.view.poseDoor(c, k, ease(k));
    }
  }

  /**
   * 집 안에 들어오면 현관문 문짝을 형태만 보이게 해 문 너머가 보이도록 한다(방문은 updateRoomDoors가 다 열렸을 때만).
   * 밖은 집 바깥 칸(this.isOutside)과 현관문 문턱(현관문 줄에서 안쪽 30cm까지, 문 폭 안)만 친다.
   * 현관문 줄만 보면 그보다 바깥쪽에 있는 방(A1-real·A2-real 실외기실·발코니 등)에 가까이 갈 때 밖으로 잘못 보고 투명이 풀린다.
   */
  updateDoorsGhost() {
    const e = this.door, dx = this.pos.x - this.mid.x, dy = this.pos.y - this.mid.y;
    const out = dx * e.out.x + dy * e.out.y, side = Math.abs(dx * e.out.y - dy * e.out.x);
    const half = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) / 2;
    const inside = !((this.isOutside?.(this.pos) ?? out >= -300) || (out >= -300 && out <= e.t && side <= half + 100));
    if (inside === this.ghosted) return;
    this.ghosted = inside;
    setGhost(this.pivot, inside);
  }

  autoStep(dt) {
    const s = this.steps[this.si];
    if (!s) { this.finish(); return; }
    s.elapsed = (s.elapsed || 0) + dt;
    if (s.type === 'wait') {
      if (s.elapsed >= s.t) this.nextStep();
    } else if (s.type === 'turn') {   // hold초 그대로 있다가 남은 시간 동안 to 방향으로 돌아선다
      if (s.start === undefined) s.start = this.yaw;
      const k = Math.max(0, Math.min(1, (s.elapsed - (s.hold || 0)) / (s.t - (s.hold || 0))));
      this.yaw = s.start + angDiff(s.start, s.to) * ease(k);
      if (s.elapsed >= s.t) this.nextStep();
    } else if (s.type === 'door') {
      const k = ease(Math.min(1, s.elapsed / s.t));
      this.pivot.rotation.y = this.doorBase + this.doorOpen * k;
      if (s.elapsed >= s.t + 0.3) this.nextStep();
    } else if (s.type === 'go') {
      if (!s.pts) {
        s.pts = s.via ? [this.pos, ...s.via, s.to] : findPath(this.grid, this.pos, s.to);
        s.seg = 1;
        if (!s.pts) { this.nextStep(); return; }   // 갈 길이 없으면 건너뛴다
      }
      this.follow(s, dt);
    } else if (s.type === 'look') {
      if (s.start === undefined) s.start = this.yaw;
      const k = Math.min(1, s.elapsed / s.t);
      this.yaw = s.start + Math.PI * 2 * ease(k);
      this.pitch += (PITCH_LOOK - this.pitch) * Math.min(1, dt * 2);
      if (k >= 1) this.nextStep();
    }
  }

  /** 꺾은선을 따라 걷는다. 고개는 가는 쪽으로 부드럽게 돌린다. */
  follow(s, dt) {
    let move = SPEED * dt;
    while (move > 0 && s.seg < s.pts.length) {
      const t = s.pts[s.seg];
      const dx = t.x - this.pos.x, dy = t.y - this.pos.y, d = Math.hypot(dx, dy);
      if (d < 1) { s.seg++; continue; }
      const want = Math.atan2(dy, dx);
      this.yaw += angDiff(this.yaw, want) * Math.min(1, dt * 4);
      // 너무 엇나간 방향이면 먼저 돌아선다
      if (Math.abs(angDiff(this.yaw, want)) > 1.2) break;
      const step = Math.min(move, d);
      this.pos = { x: this.pos.x + (dx / d) * step, y: this.pos.y + (dy / d) * step };
      move -= step;
      if (step >= d) s.seg++;
    }
    const tilt = this.ghosted ? PITCH_WALK : PITCH_OUT;   // 집 안(현관문 줄 30cm 안쪽)에 들어서면 조금 아래를 본다
    this.pitch += (tilt - this.pitch) * Math.min(1, dt * 2);
    if (s.seg >= s.pts.length) this.nextStep();
  }

  nextStep() {
    this.si++;
    if (this.si >= this.steps.length) this.finish();
    this.updateHud();
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    this.auto = false;
    this.updateHud();
  }

  /** 다음 들를 곳으로 건너뛴다 (지금 가는 중이면 그 곳 둘러보기를 건너뛴다) */
  skip() {
    if (this.si <= 2) {   // 아직 현관이면 문을 열고 안으로 바로 들어간다
      this.pivot.rotation.y = this.doorBase + this.doorOpen;
      this.pos = { ...this.inside };
      this.si = 3;
    } else {
      const cur = this.steps[this.si];
      let i = this.si + 1;
      while (i < this.steps.length && !(this.steps[i].type === 'go' && this.steps[i].place !== cur?.place)) i++;
      this.si = i;
    }
    this.resetStep();
    this.auto = true;
    this.finished = this.si >= this.steps.length;
    this.updateHud();
  }

  togglePause() {
    if (this.finished) return;
    this.auto = !this.auto;
    if (this.auto) this.resetStep();
    this.updateHud();
  }

  /** 지금 단계를 처음부터 (직접 걸은 뒤 이어 갈 때 길을 다시 찾는다) */
  resetStep() {
    const s = this.steps[this.si];
    if (!s) return;
    delete s.pts; delete s.elapsed; delete s.start;
    if (s.type === 'go' && s.via && !isFree(this.grid, this.pos)) return; // 아직 밖이면 문 쪽으로
    if (s.type === 'go' && s.via) delete s.via;                          // 이미 안이면 바로 길 찾기
  }

  /* ---------- 직접 걷기 ---------- */
  manual(dt) {
    const k = this.keys;
    const fwd = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const side = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0);
    const turn = (k.has('arrowright') || k.has('e') ? 1 : 0) - (k.has('arrowleft') || k.has('q') ? 1 : 0);
    if (!fwd && !side && !turn) return;
    if (this.auto) { this.auto = false; this.updateHud(); }
    this.yaw += turn * TURN * dt;
    if (!fwd && !side) return;
    // 문이 아직 안 열렸으면 연다
    if (this.si <= 1) { this.pivot.rotation.y = this.doorBase + this.doorOpen; this.si = 2; }
    const cx = Math.cos(this.yaw), cy = Math.sin(this.yaw);
    let mx = (cx * fwd - cy * side), my = (cy * fwd + cx * side);
    const l = Math.hypot(mx, my) || 1;
    mx = (mx / l) * WALK * dt; my = (my / l) * WALK * dt;
    // 지금 자리가 막힌 칸(도면 밖 등)이면 자유롭게. 막히면 조금씩 비껴 가 보고(문틀에 걸리면 문 안쪽으로 끌려 들어간다),
    // 그래도 안 되면 벽을 따라 한 축씩 미끄러진다
    const g = this.walkGrid, here = isFree(g, this.pos);
    const ok = (p) => !here || isFree(g, p);
    const at = (deg) => {
      const r = deg * G.DEG, c = Math.cos(r), sn = Math.sin(r);
      return { x: this.pos.x + mx * c - my * sn, y: this.pos.y + mx * sn + my * c };
    };
    for (const deg of [0, 15, -15, 30, -30, 45, -45, 60, -60]) {
      const p = at(deg);
      if (ok(p) && (deg === 0 || !here || this.leadsOn(p.x - this.pos.x, p.y - this.pos.y))) { this.pos = p; return; }
    }
    if (ok({ x: this.pos.x + mx, y: this.pos.y })) this.pos = { x: this.pos.x + mx, y: this.pos.y };
    else if (ok({ x: this.pos.x, y: this.pos.y + my })) this.pos = { x: this.pos.x, y: this.pos.y + my };
  }

  /** 비껴 간 방향 (mx, my)로 40cm 앞까지 비어 있는가 — 문틀 앞에서 문 쪽으로 틀어 들어가게 한다 */
  leadsOn(mx, my) {
    const l = Math.hypot(mx, my) || 1, ux = mx / l, uy = my / l;
    for (let d = 100; d <= 400; d += 100) if (!isFree(this.walkGrid, { x: this.pos.x + ux * d, y: this.pos.y + uy * d })) return false;
    return true;
  }

  applyCamera() {
    const cam = this.view.camera;
    const x = this.pos.x * M, z = this.pos.y * M, eye = EYE + this.view.floorAt(this.pos);   // 현관·욕실은 내린 바닥 높이만큼
    cam.position.set(x, eye, z);
    const cp = Math.cos(this.pitch);
    cam.lookAt(x + Math.cos(this.yaw) * cp, eye + Math.sin(this.pitch), z + Math.sin(this.yaw) * cp);
    this.lamp?.position.set(x, eye + 0.4, z);
  }

  /* ---------- 전체 화면 — 3D 칸(view.el)만 화면 가득. 안내판(HUD)이 그 안에 있어 함께 보인다 ---------- */
  isFull() { return (document.fullscreenElement || document.webkitFullscreenElement) === this.view.el; }
  toggleFull() {
    const el = this.view.el;
    const p = this.isFull() ? (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)
      : (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
    Promise.resolve(p).catch(() => {}).then(() => this.updateHud());   // 바뀐 뒤 버튼 글자 (fullscreenchange가 늦거나 안 와도)
  }

  /* ---------- 입력 ---------- */
  bind() {
    const dom = this.view.renderer.domElement;
    this.h = {
      down: (e) => {
        if (e.button !== 0) return;
        this.drag = { x: e.clientX, y: e.clientY };
        dom.setPointerCapture(e.pointerId);
      },
      move: (e) => {
        if (!this.drag) return;
        const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
        this.drag = { x: e.clientX, y: e.clientY };
        if (Math.abs(dx) + Math.abs(dy) > 0 && this.auto) { this.auto = false; this.updateHud(); }
        this.yaw += dx * 0.004;
        this.pitch = Math.max(-1.1, Math.min(1.1, this.pitch - dy * 0.004));
      },
      up: () => { this.drag = null; },
      keydown: (e) => {
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (document.querySelector('dialog[open]')) return;   // 공지 등 팝업이 떠 있으면 팝업이 키를 쓴다(Esc로 팝업 닫기 등)
        // Cmd·Ctrl·Alt 조합(저장·찾기 등)은 브라우저에 맡긴다. macOS는 Cmd를 누른 채 뗀 글자의 keyup이 안 와서 계속 걸어간다
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const key = e.key.toLowerCase();
        // 전체 화면이면 Esc는 전체 화면만 끈다(둘러보기는 그대로). F: 전체 화면 켜기/끄기
        if (key === 'escape') { e.preventDefault(); if (this.isFull()) this.toggleFull(); else this.exit(); return; }
        if (key === 'f') { e.preventDefault(); this.toggleFull(); return; }
        if (key === ' ') { e.preventDefault(); this.togglePause(); return; }
        if (key === 'n') { this.skip(); return; }
        if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
          e.preventDefault();
          this.keys.add(key);
        }
      },
      keyup: (e) => { if (e.key === 'Meta') this.keys.clear(); else this.keys.delete(e.key.toLowerCase()); },
      blur: () => this.keys.clear(),
      full: () => this.updateHud(),   // 전체 화면이 켜지고 꺼질 때(브라우저 Esc 포함) 버튼 글자를 바꾼다
    };
    dom.addEventListener('pointerdown', this.h.down);
    dom.addEventListener('pointermove', this.h.move);
    dom.addEventListener('pointerup', this.h.up);
    window.addEventListener('keydown', this.h.keydown, true);
    window.addEventListener('keyup', this.h.keyup, true);
    window.addEventListener('blur', this.h.blur);
    document.addEventListener('fullscreenchange', this.h.full);
    document.addEventListener('webkitfullscreenchange', this.h.full);
  }

  unbind() {
    const dom = this.view.renderer.domElement;
    dom.removeEventListener('pointerdown', this.h.down);
    dom.removeEventListener('pointermove', this.h.move);
    dom.removeEventListener('pointerup', this.h.up);
    window.removeEventListener('keydown', this.h.keydown, true);
    window.removeEventListener('keyup', this.h.keyup, true);
    window.removeEventListener('blur', this.h.blur);
    document.removeEventListener('fullscreenchange', this.h.full);
    document.removeEventListener('webkitfullscreenchange', this.h.full);
  }

  /* ---------- 화면 안내 ---------- */
  makeHud() {
    const el = document.createElement('div');
    el.className = 'tour-hud';
    el.innerHTML = `
      <div class="tour-top">
        <b>🚶 둘러보기</b><span data-text></span><span class="tour-count" data-count></span>
      </div>
      <div class="tour-btns">
        <button data-act="pause"></button>
        <button data-act="next" title="N">⏭ 다음 곳</button>
        <button data-act="full" class="full" title="F"></button>
        <button data-act="repick" title="현관문 자리를 다시 고릅니다">🚪 현관 다시 지정</button>
        <button data-act="exit" class="primary" title="Esc">✕ 나가기</button>
      </div>
      <div class="tour-help">끌기: 고개 돌리기 · W/S·↑↓: 앞뒤 · A/D: 옆걸음 · ←→: 돌기 · Space: 멈춤/계속 · F: 전체 화면 · Esc: 나가기(전체 화면이면 전체 화면만 끄기)</div>`;
    el.querySelector('[data-act=pause]').addEventListener('click', () => this.togglePause());
    el.querySelector('[data-act=next]').addEventListener('click', () => this.skip());
    el.querySelector('[data-act=full]').addEventListener('click', () => this.toggleFull());
    el.querySelector('[data-act=exit]').addEventListener('click', () => this.exit());
    el.querySelector('[data-act=repick]').addEventListener('click', () => { this.exit(); this.onRepick?.(); });
    this.view.el.appendChild(el);
    this.hud = el;
  }

  updateHud() {
    if (!this.hud) return;
    const s = this.steps[this.si];
    let text;
    if (this.finished) text = this.places.length ? '다 둘러봤습니다. 방향키·WASD로 자유롭게 걸어 보세요.' : '들를 곳을 찾지 못했습니다. 방향키·WASD로 걸어 보세요.';
    else if (!this.auto) text = '직접 걷는 중 — ▶ 자동 계속을 누르면 다시 안내합니다';
    else text = s?.text || '';
    this.hud.querySelector('[data-text]').textContent = text;
    const place = s?.place;
    this.hud.querySelector('[data-count]').textContent = place !== undefined && !this.finished ? `${place + 1} / ${this.places.length}` : '';
    const pb = this.hud.querySelector('[data-act=pause]');
    pb.textContent = this.auto ? '⏸ 멈춤' : '▶ 자동 계속';
    pb.disabled = this.finished;
    this.hud.querySelector('[data-act=full]').textContent = this.isFull() ? '🗗 전체 화면 끄기' : '⛶ 전체 화면';
  }
}
