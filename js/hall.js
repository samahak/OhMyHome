// 둘러보기 출발점(현관 밖) 공용 홀 — 엘리베이터 한 대 · 계단실(위·아래층으로 가는 꺾인 계단) · 바깥 전경이 보이는 큰 창 ·
// 홀 아래·위로 이어지는 우리 동 코어 외벽. tour.js가 Tour.group에 넣고, 나갈 때 함께 치운다(지오메트리·재질·텍스처 모두 버린다).
//
// 좌표: 홀 로컬 x = 현관문 줄 방향(u), z = 바깥(entrance.out) 방향, 원점 = 현관문 가운데(바닥). 묶음을 돌려 놓아서
// 안의 모든 것은 로컬 m로 만든다. 홀 바닥은 로컬 사각형 안에서 집 바깥 칸(isOutside)만 깐다 — 현관이 들어간 자리(오목한 곳)에서는
// 집 벽이 홀 옆벽이 된다. 뒷벽(엘리베이터·계단 입구·큰 창)은 집 바깥 사각형보다 beyond만큼 밖이라 늘 집과 겹치지 않는다.
import * as THREE from 'three';
import { FLOOR_H } from './scenery.js';
import { buildWindow } from './models3d.js';

const M = 0.001;
/**
 * 홀 크기(mm, 로컬). left/right: 현관문 가운데에서 홀 양 끝까지 · minDepth: 현관문에서 뒷벽까지 최소 거리 ·
 * beyond: 집 바깥 사각형에서 뒷벽까지 · core: 계단실(뒷벽 너머, x0부터 폭 w, 깊이 d) · carX: 엘리베이터 가운데 x(출발점 바로 뒤) ·
 * win: 큰 창(x0~x1, 바닥에서 sill~top)
 */
export const HALL = {
  left: 3900, right: 5000, minDepth: 3600, beyond: 2200, cell: 100,
  core: { x0: -3900, w: 2600, d: 4300 },
  carX: 300, car: { w: 1000, h: 2000 },
  win: { x0: 2100, x1: 4750, sill: 400, top: 2150 },
};

const lambert = (color, o = {}) => new THREE.MeshLambertMaterial({ color, ...o });
const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...o });

function textTexture(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 사각형들(로컬 m [x0, z0, x1, z1])을 높이 y의 수평면 하나로 (위를 보는 면) */
function flatRects(rects, y) {
  const pos = [], nor = [];
  for (const [x0, z0, x1, z1] of rects) {
    pos.push(x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0);
    for (let i = 0; i < 6; i++) nor.push(0, 1, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

/**
 * @param o { entrance, walls, isOutside(p mm) → bool, H: 천장 높이 m, floor: 층 }
 * @returns { group, depth } — depth: 현관문에서 뒷벽까지(mm)
 */
export function buildHall({ entrance: e, walls, isOutside, H, floor = 10 }) {
  const group = new THREE.Group();
  const out = e.out, u = { x: out.y, y: -out.x }, mid = { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 };
  group.position.set(mid.x * M, 0, mid.y * M);
  group.rotation.y = Math.atan2(out.x, out.y);   // 로컬 +x → u, 로컬 +z → out
  const P = (x, z) => ({ x: mid.x + u.x * x + out.x * z, y: mid.y + u.y * x + out.y * z });   // 로컬 mm → 도면 mm

  // 뒷벽 자리: 집(벽 바깥 모서리)이 현관문 줄에서 바깥으로 가장 멀리 나온 곳 + beyond
  let edge = 0;
  for (const w of walls) for (const p of [w.a, w.b]) edge = Math.max(edge, (p.x - mid.x) * out.x + (p.y - mid.y) * out.y + w.t / 2);
  const Zb = Math.round(Math.max(HALL.minDepth, edge + HALL.beyond) / 100) * 100;

  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); group.add(m); return m; };
  /** 로컬 m 상자: x0~x1, y0~y1, z0~z1 */
  const slab = (x0, x1, y0, y1, z0, z1, mat) => add(new THREE.BoxGeometry(Math.max(x1 - x0, 0.001), Math.max(y1 - y0, 0.001), Math.max(z1 - z0, 0.001)), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);

  /* ---------- 바닥 칸 · 천장 · 열린 가장자리 벽 ---------- */
  const c = HALL.cell, x0 = -HALL.left, nx = Math.round((HALL.left + HALL.right) / c), nz = Math.round(Zb / c);
  const inHall = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) inHall[j * nx + i] = isOutside(P(x0 + (i + 0.5) * c, (j + 0.5) * c)) ? 1 : 0;
  const cellAt = (i, j) => i >= 0 && i < nx && j >= 0 && j < nz && inHall[j * nx + i];
  const rows = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      if (!cellAt(i, j)) continue;
      let k = i;
      while (cellAt(k + 1, j)) k++;
      rows.push([(x0 + i * c) * M, j * c * M, (x0 + (k + 1) * c) * M, (j + 1) * c * M]);
      i = k;
    }
  }
  const floorTex = textTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#d3d0c9'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#b9b5ad'; g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, w - 3, h - 3);
  });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  const floorGeo = flatRects(rows, 0.002);   // 집 나무 바닥(벽 바깥 사각형 + 20cm까지 깐다)보다 살짝 위 — 현관 오목한 자리에서 나무가 비치지 않게
  const uv = floorGeo.attributes.position.array.filter((_, i) => i % 3 !== 1).map((v) => v / 0.6);   // 600mm 타일
  floorGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  add(floorGeo, std('#ffffff', { map: floorTex, roughness: 0.35 }), 0, 0, 0).receiveShadow = true;
  add(flatRects(rows, H - 0.004), new THREE.MeshBasicMaterial({ color: '#ebe7e0', side: THREE.DoubleSide }), 0, 0, 0);

  // 홀 칸 둘레 가운데 바깥(집이 아닌 열린 곳)으로 열린 변에 벽을 세운다. 뒷벽 줄은 아래에서 따로 세운다(구멍·문이 있다)
  const wallM = lambert('#efece6');
  const runs = new Map();   // 같은 줄의 변을 이어 붙인다: key → [[a, b], ...] (mm)
  const edgeAt = (key, a, b) => { if (!runs.has(key)) runs.set(key, []); runs.get(key).push([a, b]); };
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      if (!cellAt(i, j)) continue;
      const xa = x0 + i * c, za = j * c;
      const open = (ni, nj) => !cellAt(ni, nj) && isOutside(P(x0 + (ni + 0.5) * c, (nj + 0.5) * c));
      if (open(i - 1, j)) edgeAt(`x|${xa}|-1`, za, za + c);
      if (open(i + 1, j)) edgeAt(`x|${xa + c}|1`, za, za + c);
      if (j > 0 && open(i, j - 1) || j === 0 && isOutside(P(xa + c / 2, -c / 2))) edgeAt(`z|${za}|-1`, xa, xa + c);
    }
  }
  const T = 0.12;
  for (const [key, segs] of runs) {
    const [axis, at, side] = key.split('|'), v = +at * M, s = +side;
    segs.sort((p, q) => p[0] - q[0]);
    for (let k = 0; k < segs.length; k++) {
      let [a, b] = segs[k];
      while (k + 1 < segs.length && segs[k + 1][0] <= b + 1) b = segs[++k][1];
      if (axis === 'x') slab(v + (s > 0 ? 0 : -T), v + (s > 0 ? T : 0), 0, H, a * M, b * M, wallM);
      else slab(a * M, b * M, 0, H, v - T, v, wallM);
    }
  }

  /* ---------- 뒷벽: 계단실 입구 · 엘리베이터 · 큰 창 ---------- */
  const zb = Zb * M, BT = 0.2, xl = -HALL.left * M - T, xr = HALL.right * M + T;
  const co = HALL.core, cx0 = co.x0 * M, cx1 = (co.x0 + co.w) * M, open0 = cx0 + 0.12, open1 = cx1 - 0.12, openH = 2.1;
  const wn = HALL.win, wx0 = wn.x0 * M, wx1 = wn.x1 * M, ws = wn.sill * M, wt = wn.top * M;
  slab(xl, open0, 0, H, zb, zb + BT, wallM);
  slab(open0, open1, openH, H, zb, zb + BT, wallM);           // 계단실 입구 위
  slab(open1, wx0, 0, H, zb, zb + BT, wallM);
  slab(wx0, wx1, 0, ws, zb, zb + BT, wallM);                  // 창 아래
  slab(wx0, wx1, wt, H, zb, zb + BT, wallM);                  // 창 위
  slab(wx1, xr, 0, H, zb, zb + BT, wallM);
  const win = buildWindow(wx1 - wx0, wt - ws, BT, ws);
  win.position.set((wx0 + wx1) / 2, ws, zb + BT / 2);
  group.add(win);
  // 걸레받이 (뒷벽 안쪽 면)
  const base = lambert('#9a948a');
  for (const [a, b] of [[xl + T, open0], [open1, wx0], [wx1, xr - T]]) slab(a, b, 0, 0.08, zb - 0.012, zb, base);

  // 엘리베이터 한 대 — 스테인리스 문 두 짝 + 문틀 + 위 층 표시 + 바닥 문턱, 오른쪽(창 쪽)에 호출 버튼
  const steel = std('#c5cad0', { metalness: 0.45, roughness: 0.3 }), dark = std('#1b1d21', { roughness: 0.4 });
  const ind = textTexture(256, 96, (g, w, h) => {
    g.fillStyle = '#101214'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ff9a3c'; g.font = 'bold 64px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(`▲ ${floor}`, w / 2, h / 2 + 4);
  });
  const cw = HALL.car.w * M, ch = HALL.car.h * M;
  for (const cx of [HALL.carX * M]) {
    slab(cx - cw / 2 - 0.09, cx - cw / 2, 0, ch + 0.09, zb - 0.04, zb, steel);   // 문틀
    slab(cx + cw / 2, cx + cw / 2 + 0.09, 0, ch + 0.09, zb - 0.04, zb, steel);
    slab(cx - cw / 2, cx + cw / 2, ch, ch + 0.09, zb - 0.04, zb, steel);
    for (const s of [-1, 1]) slab(cx + (s < 0 ? -cw / 2 : 0.002), cx + (s < 0 ? -0.002 : cw / 2), 0.005, ch, zb - 0.025, zb - 0.005, steel);   // 문 두 짝
    slab(cx - 0.002, cx + 0.002, 0.005, ch, zb - 0.022, zb - 0.006, dark);       // 가운데 틈
    slab(cx - cw / 2 - 0.05, cx + cw / 2 + 0.05, 0, 0.006, zb - 0.1, zb - 0.04, steel);   // 바닥 문턱
    const disp = add(new THREE.PlaneGeometry(0.3, 0.1125), new THREE.MeshBasicMaterial({ map: ind }), cx, ch + 0.16, zb - 0.002);
    disp.rotation.y = Math.PI;   // 홀(-z) 쪽을 본다
    slab(cx - 0.17, cx + 0.17, ch + 0.1, ch + 0.22, zb - 0.004, zb, dark);
  }
  const bx = HALL.carX * M + cw / 2 + 0.3;
  slab(bx - 0.05, bx + 0.05, 0.98, 1.22, zb - 0.012, zb, steel);   // 호출 버튼 판
  const glow = new THREE.MeshBasicMaterial({ color: '#e9f3ff' });
  for (const y of [1.15, 1.05]) {
    const b = add(new THREE.CylinderGeometry(0.018, 0.018, 0.01, 20), glow, bx, y, zb - 0.017);
    b.rotation.x = Math.PI / 2;
  }

  // 비상구 표지(계단실 입구 위)
  const exit = textTexture(256, 96, (g, w, h) => {
    g.fillStyle = '#1f9d55'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff'; g.font = 'bold 52px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('🏃 비상구', w / 2, h / 2 + 3);
  });
  const sign = add(new THREE.PlaneGeometry(0.36, 0.135), new THREE.MeshBasicMaterial({ map: exit }), (open0 + open1) / 2, openH + 0.1, zb - 0.003);
  sign.rotation.y = Math.PI;

  /* ---------- 계단실: 뒷벽 너머. 입구 층참 → 오른쪽 위로 가는 계단 / 왼쪽 아래로 가는 계단, 끝에 반층 층참 ---------- */
  const FH = FLOOR_H, half = FH / 2, N = 9, rise = half / N, run = 0.27;
  const z0 = zb + BT, za = z0 + 1.0, zf = za + N * run, zEnd = z0 + co.d * M, cm = (cx0 + cx1) / 2, gap = 0.05;
  const stepM = lambert('#c9c5bd'), nose = lambert('#8f8a82'), coreWall = lambert('#e9e5de');
  const landing = (y, z1, z2) => slab(cx0, cx1, y - 0.18, y, z1, z2, stepM);
  landing(0, z0 - BT, za);      // 입구 층참 (뒷벽 입구 바닥 포함)
  landing(half, zf, zEnd);      // 위 반층 층참
  landing(FH, z0, za);          // 위층 층참
  landing(-half, zf, zEnd);     // 아래 반층 층참
  landing(-FH, z0, za);         // 아래층 층참
  /** 계단 한 줄: x 범위, 첫 칸 윗면 높이 y1부터 dir(+1 올라감 · -1 내려감)으로, z는 zFrom에서 zDir 쪽으로 */
  const flight = (xa, xb, yStart, dir, zFrom, zDir) => {
    for (let k = 0; k < N; k++) {
      const top = yStart + dir * (k + 1) * rise;
      const za1 = zFrom + zDir * k * run, za2 = zFrom + zDir * (k + 1) * run;
      slab(xa, xb, top - rise - 0.14, top, Math.min(za1, za2), Math.max(za1, za2), stepM);
      const zn = zDir > 0 ? Math.min(za1, za2) : Math.max(za1, za2);   // 디딤판 앞 끝 미끄럼 방지 띠
      slab(xa, xb, top - 0.004, top + 0.002, zn + (zDir > 0 ? 0 : -0.03), zn + (zDir > 0 ? 0.03 : 0), nose);
    }
  };
  flight(cm + gap, cx1, 0, 1, za, 1);            // 오른쪽: 위로 (0 → 반층)
  flight(cx0, cm - gap, half, 1, zf, -1);        // 왼쪽: 반층 → 위층 (되돌아 올라감)
  flight(cx0, cm - gap, 0, -1, za, 1);           // 왼쪽: 아래로 (0 → -반층)
  flight(cm + gap, cx1, -half, -1, zf, -1);      // 오른쪽: -반층 → 아래층
  // 가운데 난간: 계단 기울기를 따라가는 손잡이 + 칸마다 살
  const rail = std('#3d4148', { metalness: 0.4, roughness: 0.4 }), L = N * run, ang = Math.atan2(half, L), len = Math.hypot(L, half);
  // [x, 시작 높이, 오르내림, 되돌아 오는 줄(z가 줄어드는 쪽으로 간다)]
  for (const [x, y0, dir, back] of [[cm + gap, 0, 1, false], [cm - gap, half, 1, true], [cm - gap, 0, -1, false], [cm + gap, -half, -1, true]]) {
    const hr = add(new THREE.BoxGeometry(0.04, 0.04, len), rail, x, y0 + dir * half / 2 + 0.9, (za + zf) / 2);
    hr.rotation.x = -dir * (back ? -1 : 1) * ang;   // +z 쪽 끝이 올라가면 음수
    for (let k = 0; k <= N; k++) {
      const z = back ? zf - k * run : za + k * run, y = y0 + dir * k * rise;
      slab(x - 0.01, x + 0.01, y, y + 0.9, z - 0.01, z + 0.01, rail);
    }
  }
  // 계단실 벽 · 천장 · 등
  const yLo = -FH - 0.2, yHi = FH + 2.3;
  slab(cx0 - 0.15, cx0, yLo, yHi, z0 - BT, zEnd + 0.15, coreWall);
  slab(cx1, cx1 + 0.15, yLo, yHi, z0 - BT, zEnd + 0.15, coreWall);
  slab(cx0, cx1, yLo, yHi, zEnd, zEnd + 0.15, coreWall);
  slab(cx0, cx1, H, yHi, z0 - BT, z0, coreWall);       // 홀 천장 위 · 아래로 이어지는 앞벽
  slab(cx0, cx1, yLo, -0.18, z0 - BT, z0, coreWall);
  slab(cx0, cx1, yHi, yHi + 0.02, z0 - BT, zEnd + 0.15, new THREE.MeshBasicMaterial({ color: '#e7e3dc' }));
  const coreLamp = new THREE.PointLight('#fff3df', 1.4, 9, 1.2);
  coreLamp.position.set(cm, 1.9, (z0 + zEnd) / 2);
  group.add(coreLamp);

  /* ---------- 홀 천장 등 · 빛 ---------- */
  const panel = new THREE.MeshBasicMaterial({ color: '#fffaf0' });
  for (const x of [-1.6, 0.4, 2.6]) {
    const p = add(new THREE.PlaneGeometry(0.5, 0.5), panel, x, H - 0.008, (zb - 0) * 0.55);
    p.rotation.x = Math.PI / 2;
  }
  const hallLamp = new THREE.PointLight('#fff6e6', 1.6, 10, 1.2);
  hallLamp.position.set(0.4, H - 0.4, zb * 0.55);
  group.add(hallLamp);

  /* ---------- 바깥에서 보이는 우리 동 코어: 홀 아래(땅까지) · 위(꼭대기까지) 외벽 덩어리 ---------- */
  // 안에서는 바닥 밑·천장 위라 보이지 않고, 집 창·큰 창 밖으로 보이는 건물 몸통이 된다
  const groundY = -((Math.max(1, floor) - 1) * FH + 1.0), topY = (Math.max(floor + 4, 15) - floor + 1) * FH;
  const shell = lambert('#e4e0d8');
  slab(xl, xr, groundY, -0.03, 0, z0, shell);
  slab(xl, xr, H + 0.03, topY, 0, z0, shell);
  slab(cx0 - 0.15, cx1 + 0.15, groundY, yLo - 0.01, z0, zEnd + 0.15, shell);
  slab(cx0 - 0.15, cx1 + 0.15, yHi + 0.03, topY, z0, zEnd + 0.15, shell);

  return { group, depth: Zb };
}
