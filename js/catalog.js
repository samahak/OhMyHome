// 샘플 가구 — 크기는 mm (가로 W × 깊이 D × 높이 H). 시판 제품의 흔한 크기를 기본값으로 둔다.
// shape는 models3d.js의 3D 모양 이름이다. 예전에 사진으로 만든 '내 가구'(library)도 이 중 하나의 모양으로 그린다.

export const SHAPES = {
  fridge_side: { label: '양문형 냉장고' },
  fridge_top: { label: '일반 냉장고' },
  kimchi: { label: '뚜껑형 김치냉장고' },
  kimchi_stand: { label: '스탠드형 김치냉장고' },
  washer: { label: '드럼 세탁기/건조기' },
  top_washer: { label: '통돌이 세탁기' },
  wash_tower: { label: '타워형 세탁건조기' },
  wardrobe: { label: '붙박이장/옷장' },
  shoe_cabinet: { label: '신발장' },
  microwave_cabinet: { label: '전자레인지 장' },
  curtain: { label: '커튼' },
  curtain_rod: { label: '커튼 봉', dims: { w: '봉 길이 (벽 사이)', d: '깊이 (브래킷)' } },
  middle_door: { label: '중문', dims: { w: '폭 (문틀 바깥)', d: '문틀 깊이' } },
  drawer: { label: '서랍장' },
  vanity: { label: '화장대' },
  shelf: { label: '책장' },
  wood_shelf: { label: '나무 선반' },
  shelf_cabinet: { label: '선반장' },
  plant: { label: '식물' },
  tvstand: { label: '거실장' },
  tv: { label: 'TV' },
  wallpad: { label: '월패드' },
  aircon: { label: '스탠드 에어컨' },
  aircon_outdoor: { label: '에어컨 실외기' },
  erv: { label: '전열교환기' },
  wall_light: { label: '벽등' },
  bed: { label: '침대' },
  sofa: { label: '소파' },
  table: { label: '식탁/테이블' },
  desk: { label: '책상' },
  chair: { label: '의자' },
  toilet: { label: '변기' },
  basin: { label: '세면대' },
  bathtub: { label: '욕조' },
  shower: { label: '샤워부스' },
  bath_shelf: { label: '철제 선반' },
  bath_upper_shelf: { label: '욕실 상부 선반' },
  kitchen_counter: { label: '주방 싱크대' },
  kitchen_l: { label: 'ㄱ자 주방 싱크대', dims: { w: '가로 길이 (뒤쪽)', d: '세로 길이 (꺾인 쪽)' } },
  water_purifier: { label: '정수기' },
  box: { label: '상자(기본)' },
};

/** TV 화면 크기(인치, 16:9 대각선) → 겉 크기(mm). 베젤은 가로 12mm · 세로 22mm로 어림한다. */
export const TV_INCHES = [43, 50, 55, 65, 75, 85];
const TV_DIAG = Math.hypot(16, 9);
export function tvSizeFromInch(inch) {
  const diag = inch * 25.4;
  return { w: Math.round((diag * 16) / TV_DIAG + 12), h: Math.round((diag * 9) / TV_DIAG + 22) };
}
/** 가로 크기로 거꾸로 짐작한 인치 (크기를 직접 고쳤을 때 보여 주는 값) */
export function inchFromTvWidth(w) {
  return Math.round((((w - 12) * TV_DIAG) / 16 / 25.4) * 10) / 10;
}

/** 소파 인원 → 가로(mm). 한 자리 580mm + 양쪽 팔걸이 180mm씩 (3인 2,100mm) */
const SOFA_SEAT_MM = 580, SOFA_ARMS_MM = 360;
export function sofaWidthFromSeats(n) { return SOFA_ARMS_MM + SOFA_SEAT_MM * n; }
export function seatsFromSofaWidth(w) { return Math.max(1, Math.round((w - SOFA_ARMS_MM) / SOFA_SEAT_MM)); }

/** 식탁 인원 → 크기(mm). 긴 변 한 자리 600mm + 여유 200mm, 인원이 많을수록 조금 깊게 (4인 1,400×800) */
export function tableSizeFromPeople(n) {
  return { w: Math.max(800, Math.ceil(n / 2) * 600 + 200), d: n <= 2 ? 750 : n <= 4 ? 800 : n <= 6 ? 900 : 1000 };
}
export function peopleFromTableWidth(w) { return Math.max(2, Math.round((w - 200) / 600) * 2); }

/**
 * 숫자 하나로 크기를 정하는 가구 (TV 인치, 소파 인원).
 * 속성 패널은 이 표를 보고 입력칸과 빠른 선택 버튼을 그린다. 가구 항목에는 f[key]로 남는다.
 *   size(v)  → 바꿀 크기 { w, h, ... }      guess(f) → key가 없을 때(크기를 직접 고친 뒤) 짐작한 값
 *   affects  → 이 칸을 직접 고치면 f[key]를 지운다
 */
export const SIZE_PRESETS = {
  tv: {
    key: 'inch', label: '화면 크기 (인치)', unit: '"', unitText: '인치', card: 'TV', pick: '인치 선택',
    options: TV_INCHES, min: 10, max: 150,
    size: tvSizeFromInch, guess: (f) => inchFromTvWidth(f.w), affects: ['w', 'h'],
    name: (v) => `${v}인치 TV`, namePattern: /^\d+(\.\d+)?인치 TV$/, note: '16:9 화면 + 베젤 어림값',
  },
  sofa: {
    key: 'seats', label: '인원 (인용)', unit: '인', unitText: '인', card: '소파', pick: '인원 선택',
    options: [2, 3, 4, 5, 6], min: 1, max: 8,
    size: (n) => ({ w: sofaWidthFromSeats(n) }), guess: (f) => seatsFromSofaWidth(f.w), affects: ['w'],
    name: (v) => `${v}인 소파`, namePattern: /^\d+인 소파$/, note: '한 자리 580mm + 팔걸이',
  },
  table: {
    key: 'people', label: '인원 (인용)', unit: '인', unitText: '인', card: '식탁', pick: '인원 선택',
    options: [2, 4, 6, 8], min: 1, max: 12,
    size: tableSizeFromPeople, guess: (f) => peopleFromTableWidth(f.w), affects: ['w', 'd'],
    name: (v) => `${v}인 식탁`, namePattern: /^\d+인 식탁$/, note: '긴 변 한 자리 600mm',
  },
};

/**
 * ㄱ자 주방 싱크대: w = 가로(뒤쪽) 길이, d = 세로(꺾인 쪽) 길이 — 세로가 가로보다 길어도 된다. 상판 깊이는 f.counterD(없으면 기본 600).
 * 꺾인 쪽은 앞에서 볼 때 오른쪽, f.mirror면 왼쪽.
 */
export const L_COUNTER = { depth: 600, minDepth: 400, maxDepth: 900, minArm: 300 };
export function lCounterDepth(f) { return f.counterD || L_COUNTER.depth; }
/** 꺾인 쪽(세로) 깊이 — f.legD가 없으면 상판 깊이와 같다(위 조리대 600 · 옆 선반 740처럼 다를 때 쓴다) */
export function lLegDepth(f) { return f.legD || lCounterDepth(f); }

/**
 * 식물 종류 — 놓은 뒤 속성 패널에서 바꾼다. 가구 항목에는 f.plant(키)로 남고, 크기는 화분 포함 겉 크기(mm).
 * 색상(f.color)은 화분 색이다. 3D 모양은 models3d.js의 PLANT_SHAPES.
 */
export const PLANTS = {
  monstera: { label: '몬스테라', w: 750, d: 750, h: 1100 },
  strelitzia: { label: '여인초', w: 650, d: 650, h: 1700 },
  olive: { label: '올리브나무', w: 550, d: 550, h: 1500 },
  rubber: { label: '고무나무', w: 500, d: 500, h: 1300 },
  areca: { label: '아레카야자', w: 850, d: 850, h: 1500 },
  sansevieria: { label: '산세베리아', w: 350, d: 350, h: 800 },
  zamioculcas: { label: '금전수', w: 550, d: 550, h: 800 },
  pothos: { label: '스킨답서스', w: 400, d: 400, h: 350 },
};
export function plantOf(f) { return PLANTS[f?.plant] ? f.plant : 'monstera'; }

/**
 * 붙박이장/옷장 모양 — 가구 항목에 f.wstyle(키, 없으면 'tall' = 통 옷장)로 남는다. f.noDoor면 문 없이 안이 보이는 오픈형.
 *   tall: 위아래 통 문짝 · split: 위 짧은 문 + 아래 긴 문(상하 분리형) · drawer2/drawer3: 아래 2단·3단 서랍 + 위 문
 *   fridge: 냉장고장 — 위 짧은 장만 있고 아래는 바닥까지 비어 냉장고를 넣는다(냉장고·김치냉장고와 겹쳐도 된다)
 *   mix: 믹스장 — 가로를 약 900mm 칸(mixCount)으로 나눠 칸마다 통·분리형·서랍형을 섞는다. 칸별 모양은 f.mix(왼쪽부터, 없으면 MIX_DEFAULT 차례)
 * 3D 모양은 models3d.js의 wardrobe().
 */
export const WARDROBE_STYLES = {
  tall: { label: '통 (위아래 한 문짝)' },
  split: { label: '분리형 (위·아래 문)' },
  drawer2: { label: '2단 서랍형', drawers: 2 },
  drawer3: { label: '3단 서랍형', drawers: 3 },
  fridge: { label: '냉장고장 (아래 바닥까지 트임)' },
  mix: { label: '믹스장 (칸마다 다른 모양)' },
};
export function wardrobeStyle(f) { return WARDROBE_STYLES[f?.wstyle] ? f.wstyle : 'tall'; }
/** 믹스장 한 칸에 쓸 수 있는 모양 (냉장고장·믹스장 빼고) */
export const MIX_PARTS = ['tall', 'split', 'drawer2', 'drawer3'];
const MIX_DEFAULT = ['tall', 'drawer3', 'split', 'drawer2'];
/** 믹스장 칸 수 — 가로 약 900mm마다 한 칸, 적어도 두 칸 */
export function mixCount(w) { return Math.max(2, Math.round(w / 900)); }
/** 믹스장 칸별 모양(왼쪽부터) — f.mix에 없거나 맞지 않는 칸은 기본 차례로 채운다 */
export function mixStyles(f) {
  return Array.from({ length: mixCount(f.w) }, (_, i) => (MIX_PARTS.includes(f.mix?.[i]) ? f.mix[i] : MIX_DEFAULT[i % MIX_DEFAULT.length]));
}

/** 붙박이장 여닫이 문짝: 한 짝 폭 약 w, 두께 t, 다 열린 각 open(°), 옆판 두께 side (mm) */
export const WARDROBE_LEAF = { w: 550, t: 20, open: 90, side: 18 };
/**
 * 붙박이장(wardrobe) 여닫이 문짝 자리 — 앞에서 볼 때 왼쪽부터, 로컬 mm. [{ x0, x1, hinge, sec }]
 * hinge는 경첩 쪽 끝 x(x0 또는 x1), sec는 칸 번호(믹스장은 칸마다, 나머지는 한 칸 · 냉장고장은 옆판 안쪽 위 장).
 * 칸을 약 WARDROBE_LEAF.w 폭 문짝으로 나누고 두 짝씩 마주 보고 열린다(한 짝뿐이면 왼쪽 경첩). 문 없음이면 [].
 * 2D 예상 문 열림 호(plan2d)와 3D 문짝(models3d)·둘러보기 여닫기(tour)가 함께 쓴다.
 */
export function wardrobeLeaves(f) {
  if (f?.type !== 'wardrobe' || f.noDoor) return [];
  const st = wardrobeStyle(f), W = f.w, sd = WARDROBE_LEAF.side;
  const parts = st === 'mix' ? mixStyles(f) : [st];
  const secs = st === 'fridge' ? [[-W / 2 + sd, W / 2 - sd]] : parts.map((_, i) => [-W / 2 + (W / parts.length) * i, -W / 2 + (W / parts.length) * (i + 1)]);
  const out = [];
  secs.forEach(([a, b], sec) => {
    const n = Math.max(1, Math.round((b - a) / WARDROBE_LEAF.w)), dw = (b - a) / n;
    for (let i = 0; i < n; i++) {
      const x0 = a + dw * i, x1 = x0 + dw;
      out.push({ x0, x1, hinge: n === 1 || i % 2 === 0 ? x0 : x1, sec });
    }
  });
  return out;
}

/** 주방 싱크대 상판 높이(mm) — 3D 하부장 높이이고, 싱크대 위에 올린 정수기는 이만큼 띄운다 */
export const COUNTER_TOP = 850;
/**
 * 정수기: 바닥에 단독으로 세우면 대형(스탠드형), 가운데가 주방 싱크대 위에 오면 소형(카운터탑).
 * store.settlePurifiers()가 놓인 자리를 보고 크기·띄움·이름을 바꾸고, 싱크대 위면 f.onCounter = true.
 */
export const PURIFIER = {
  large: { name: '대형 정수기', w: 330, d: 500, h: 1200 },
  small: { name: '소형 정수기', w: 180, d: 430, h: 380 },
};

/**
 * 커튼 봉(curtain_rod)에 거는 커튼 — f.drape (없으면 open). 봉 길이는 f.manualW가 없으면 봉 방향 양쪽 벽 사이에 늘 맞춘다
 * (store.settleRods → geometry.rodSpan). 가로를 직접 고치면 manualW = true로 그 길이를 지킨다.
 */
export const ROD_DRAPES = { open: { label: '양옆으로 걷음' }, closed: { label: '쳐 둠 (가림막)' }, none: { label: '봉만' } };
export const rodDrape = (f) => (ROD_DRAPES[f.drape] ? f.drape : 'open');
/** 봉을 맞출 벽 사이 길이 범위(mm) — 이보다 짧거나 길면 맞추지 않고 그대로 둔다 */
export const ROD_SPAN = { min: 300, max: 6000 };

/**
 * 중문(middle_door) — 현관과 집 안 사이에 세우는 유리 미닫이 문. 가구 항목에는 f.mstyle(키, 없으면 'one' = 원슬라이딩)로 남는다.
 *   one: 원슬라이딩 — 큰 유리 한 짝이 벽을 따라 옆으로 밀린다 · two: 2연동 — 두 짝이 레일 둘에서 함께 움직인다 · three: 3연동 — 세 짝, 레일 셋
 * 방식을 바꾸면 문틀 깊이를 d로 맞춘다(레일 수만큼 깊어진다). 색상은 문틀(알루미늄) 색, 유리는 늘 투명.
 * 문짝은 닫힌 자리로 그린다(middleDoorPanels). 앞에서 볼 때 왼쪽(-x)으로 열리고, f.mirror면 좌우를 뒤집어 오른쪽으로 열린다.
 * 둘러보기 길은 막지 않는다(열고 지나간다 — walkGrid).
 */
export const MIDDLE_DOOR_STYLES = {
  one: { label: '원슬라이딩 (한 짝)', panels: 1, d: 100 },
  two: { label: '2연동 (두 짝)', panels: 2, d: 140 },
  three: { label: '3연동 (세 짝)', panels: 3, d: 180 },
};
export const middleDoorStyle = (f) => (MIDDLE_DOOR_STYLES[f?.mstyle] ? f.mstyle : 'one');
/** 중문 치수(mm): 문짝 두께 · 이웃 짝과 겹치는 폭 · 양옆 문틀 폭 · 위 문틀(레일 박스) 높이 */
export const MIDDLE_LEAF = { t: 36, lap: 50, jamb: 40, head: 60 };
/**
 * 중문 문짝 자리(가구 로컬 mm, 가운데 원점): [{ x0, x1, y, lead }] — 열리는 쪽 끝 짝부터. y는 그 짝 레일의 깊이 방향 가운데.
 * 레일은 깊이를 짝 수 + 1로 나눈 자리이고, 이웃 짝은 lap만큼 겹친다. lead는 손잡이를 잡고 미는 맨 끝 짝(열리는 쪽 반대 끝),
 * open은 열리는 쪽(-1 왼쪽 · 1 오른쪽, 앞에서 볼 때). f.mirror면 x를 뒤집는다(레일 순서는 그대로).
 * shift는 다 열었을 때 그 짝이 x로 밀리는 길이 — 원슬라이딩은 문짝 폭만큼(옆 벽 앞으로), 연동은 열리는 쪽 끝 짝 위로 모두 겹쳐 모인다.
 * 둘러보기가 다가가면 이만큼 밀어 연다(tour.updateMiddleDoors).
 */
export function middleDoorPanels(f) {
  const n = MIDDLE_DOOR_STYLES[middleDoorStyle(f)].panels;
  const inner = Math.max(100, f.w - 2 * MIDDLE_LEAF.jamb), lap = n > 1 ? MIDDLE_LEAF.lap : 0;
  const pw = (inner + (n - 1) * lap) / n;
  return Array.from({ length: n }, (_, i) => {
    const x0 = -inner / 2 + i * (pw - lap), y = -f.d / 2 + (f.d * (i + 1)) / (n + 1), lead = i === n - 1;
    const open = f.mirror ? 1 : -1, shift = open * (n === 1 ? pw : i * (pw - lap));
    return f.mirror ? { x0: -x0 - pw, x1: -x0, y, lead, open, shift } : { x0, x1: x0 + pw, y, lead, open, shift };
  });
}

/**
 * 무헤드 침대(bed + f.noHead): 머리판 없이 프레임 + 매트리스만. 켜면 높이를 매트리스 윗면(h)으로 맞추고, 깊이(세로 길이)는 사용자가 정한 값
 * 그대로 둔다 — 3D는 머리판 자리까지 매트리스를 늘린다(main.applyNoHead). head는 머리판 있는 침대의 3D 머리판 두께.
 */
export const BED_NOHEAD = { h: 480, head: 70 };

/**
 * 침대 크기 — 샘플 가구의 '침대' 한 장을 놓은 뒤 속성에서 고른다. 가구 항목에는 f.bedSize(키)로 남고, 크기는 프레임 겉 크기(mm), h는 머리판 높이.
 * 가로·깊이를 직접 고치면 f.bedSize를 지우고(main), 화면에는 크기가 같은 것(없으면 '직접 정한 크기')을 보인다(bedSizeOf).
 */
export const BED_SIZES = {
  single: { label: '싱글', w: 1000, d: 2050, h: 900 },
  ss: { label: '슈퍼싱글', w: 1150, d: 2050, h: 900 },
  queen: { label: '퀸', w: 1550, d: 2100, h: 1000 },
  king: { label: '킹', w: 1700, d: 2100, h: 1000 },
};
export function bedSizeOf(f) {
  if (BED_SIZES[f?.bedSize]) return f.bedSize;
  return Object.keys(BED_SIZES).find((k) => BED_SIZES[k].w === f?.w && BED_SIZES[k].d === f?.d) || 'custom';
}
/** 크기 이름으로 붙인 침대 이름('퀸 침대' · '무헤드 퀸 침대')이면 true — 크기를 바꿀 때 이름도 따라 바꾼다 */
export const BED_NAME = new RegExp(`^(무헤드 )?(${Object.values(BED_SIZES).map((s) => s.label).join('|')}) 침대$`);

/**
 * 수납 침대(bed + f.storage, 속성 '서랍 구성'): 프레임을 frame(mm)으로 높이고, 머리판 아래 끝부터 발끝까지 세로(길이)를 반으로 나눠
 * 머리 쪽 반 · 발 쪽 반마다 벙커형(깊고 큰 서랍 한 칸) 또는 서랍형(2단 서랍)을 고른다(f.storeParts = [머리 쪽, 발 쪽], 없으면 기본 벙커1 · 서랍1).
 * 서랍은 한쪽 옆면에서 나온다 — 앞(발 쪽)에서 볼 때 오른쪽(+x), f.mirror면 왼쪽. pull은 다 뺐을 때 옆으로 나오는 길이(mm, 2D 예상 열림).
 */
export const BED_STORAGE = {
  frame: 340, h: 560,
  parts: {
    bunker: { label: '벙커형 (깊고 큰 서랍 1칸)', short: '벙커', pull: 900 },
    drawer: { label: '서랍형 (2단 서랍)', short: '서랍', pull: 450 },
  },
};
const BED_STORE_DEFAULT = ['bunker', 'drawer'];
export function bedStoreParts(f) {
  return BED_STORE_DEFAULT.map((d, i) => (BED_STORAGE.parts[f?.storeParts?.[i]] ? f.storeParts[i] : d));
}
/** 수납 침대 서랍 칸 [{ kind, y0, y1, pull }] (로컬 mm — y는 머리 -d/2 → 발 +d/2) + 나오는 쪽 side(+1 오른쪽 · -1 왼쪽). 수납 침대가 아니면 null */
export function bedStorage(f) {
  if (f?.type !== 'bed' || !f.storage) return null;
  const y0 = -f.d / 2 + (f.noHead ? 0 : BED_NOHEAD.head), mid = (y0 + f.d / 2) / 2;
  const [a, b] = bedStoreParts(f);
  const pull = (k) => Math.min(BED_STORAGE.parts[k].pull, Math.max(300, f.w - 100));
  return {
    side: f.mirror ? -1 : 1,
    mods: [{ kind: a, y0, y1: mid, pull: pull(a) }, { kind: b, y0: mid, y1: f.d / 2, pull: pull(b) }],
  };
}

/** 의자 등받이 없음(f.stool, 엉덩이만 앉는 스툴)을 켜고 끌 때 맞추는 크기(mm) — 높이가 곧 앉는 면 높이다 */
export const STOOL = { w: 400, d: 400, h: 460 };

/** 문 높이(mm) — 3D에서 문 위로는 천장까지 벽을 채운다 */
export const DOOR = { h: 2100 };

/** 창 기본 높이(mm) — sill: 바닥에서 창 아래까지, h: 창 높이. 폭 2.6m 이상인 창은 바닥까지 내려오는 큰 창(거실·발코니)으로 본다 */
export function windowDefaults(width) {
  return width >= 2600 ? { sill: 0, h: 2100 } : { sill: 900, h: 1200 };
}

export const CATALOG = [
  { type: 'fridge_side', name: '양문형 냉장고', icon: '🧊', w: 912, d: 928, h: 1793, color: '#c9ced6' },
  { type: 'fridge_top', name: '일반 냉장고', icon: '🧊', w: 700, d: 700, h: 1800, color: '#e8eaee' },
  { type: 'kimchi', name: '뚜껑형 김치냉장고', icon: '🥬', w: 950, d: 650, h: 850, color: '#e9e4dc' },
  { type: 'kimchi_stand', name: '스탠드형 김치냉장고', icon: '🥬', w: 795, d: 800, h: 1855, color: '#e6e1d8' },
  { type: 'washer', name: '드럼 세탁기', icon: '🫧', w: 686, d: 830, h: 990, color: '#f1f2f4' },
  { type: 'washer', name: '건조기', icon: '🌀', w: 686, d: 800, h: 990, color: '#5b616b' },
  { type: 'top_washer', name: '통돌이 세탁기', icon: '🫧', w: 650, d: 690, h: 1050, color: '#eef0f3' },
  { type: 'wash_tower', name: '타워형 세탁건조기', icon: '🧺', w: 700, d: 830, h: 1890, color: '#e9e7e2' },
  { type: 'wardrobe', name: '붙박이장', icon: '🚪', w: 2400, d: 600, h: 2300, color: '#efe9df' },
  { type: 'wardrobe', name: '옷장', icon: '🚪', w: 1200, d: 600, h: 2000, color: '#cfb497' },
  { type: 'shoe_cabinet', name: '신발장', icon: '👟', w: 1200, d: 380, h: 2300, color: '#efe9df' },
  // 키큰 렌지대: 아래 수납 · 전자레인지 칸 · 밥솥 칸 · 위 수납
  { type: 'microwave_cabinet', name: '전자레인지 장', icon: '♨️', w: 600, d: 450, h: 1800, color: '#f2efea' },
  // 커튼: 창을 덮는 폭 × 레일 깊이 × 천장 높이. 등(-y)을 창 쪽 벽에 대고(🧲 벽에 붙이기) 쓴다. 색은 겉 커튼 천 색
  { type: 'curtain', name: '커튼', icon: '🪟', w: 2400, d: 150, h: 2300, color: '#c9b9a3' },
  // 커튼 봉: 벽과 벽 사이에 거는 봉(드레스룸·다용도실 입구 가림막 등). 가로 = 벽 사이 길이(store.settleRods가 맞춘다), 높이 = 봉 높이. 색은 커튼 천 색
  { type: 'curtain_rod', name: '커튼 봉', icon: '🪝', w: 1500, d: 80, h: 2250, color: '#d9cfc0' },
  // 중문: 현관과 집 안 사이 문틀째 세우는 유리 미닫이. 기본은 원슬라이딩, 속성에서 2연동·3연동으로 바꾼다(MIDDLE_DOOR_STYLES). 높이는 천장까지
  { type: 'middle_door', name: '중문', icon: '🚪', w: 1200, d: MIDDLE_DOOR_STYLES.one.d, h: 2300, color: '#3b3f45' },
  // 침대는 한 장 — 크기(싱글·슈퍼싱글·퀸·킹)는 놓은 뒤 속성에서 고른다(BED_SIZES)
  { type: 'bed', name: '퀸 침대', icon: '🛏️', w: 1550, d: 2100, h: 1000, color: '#9c7b5b', bedSize: 'queen' },
  { type: 'sofa', name: '3인 소파', icon: '🛋️', seats: 3, w: sofaWidthFromSeats(3), d: 900, h: 850, color: '#8a9bb0' },
  { type: 'table', name: '4인 식탁', icon: '🍽️', people: 4, ...tableSizeFromPeople(4), h: 750, color: '#a7825c' },
  { type: 'desk', name: '책상', icon: '🖥️', w: 1200, d: 600, h: 740, color: '#d8c7b0' },
  { type: 'chair', name: '의자', icon: '🪑', w: 450, d: 500, h: 850, color: '#6f7d8c' },
  { type: 'chair', name: '스툴', icon: '🪑', stool: true, w: STOOL.w, d: STOOL.d, h: STOOL.h, color: '#a58a6c' },
  { type: 'tvstand', name: '거실장', icon: '🗄️', w: 1800, d: 400, h: 450, color: '#f0ece6' },
  { type: 'tv', name: '65인치 TV', icon: '📺', inch: 65, ...tvSizeFromInch(65), d: 60, color: '#1d2025', elev: 500 },
  // 월패드(세대 단말기): 10인치 화면급, 화면 가운데가 눈높이(약 1.4m)쯤 오게 벽에 단다
  { type: 'wallpad', name: '월패드', icon: '📟', w: 270, d: 25, h: 190, color: '#f4f5f7', elev: 1300 },
  { type: 'shelf', name: '책장', icon: '📚', w: 800, d: 300, h: 1800, color: '#e3d3bd' },
  { type: 'wood_shelf', name: '나무 선반', icon: '🪵', w: 800, d: 350, h: 1500, color: '#c49a6c' },
  { type: 'shelf_cabinet', name: '선반장', icon: '🗄️', w: 800, d: 400, h: 1800, color: '#efe6da' },
  { type: 'plant', name: PLANTS.monstera.label, icon: '🪴', plant: 'monstera', w: PLANTS.monstera.w, d: PLANTS.monstera.d, h: PLANTS.monstera.h, color: '#e3dbd0' },
  { type: 'drawer', name: '서랍장', icon: '🗃️', w: 800, d: 450, h: 900, color: '#efe6da' },
  { type: 'vanity', name: '화장대', icon: '🪞', w: 800, d: 400, h: 1450, color: '#efe6da' },
  { type: 'aircon', name: '스탠드 에어컨', icon: '❄️', w: 400, d: 400, h: 1850, color: '#f6f7f9' },
  { type: 'aircon_outdoor', name: '에어컨 실외기', icon: '🌬️', w: 880, d: 330, h: 640, color: '#e8e9eb' },
  // 전열교환기(환기 장치): 실외기실·다용도실 천장에 매단다 — 위가 천장(2,300)에 닿도록 띄움 = 천장 높이 − 높이. 양옆(가로 쪽)에 덕트 넷
  { type: 'erv', name: '전열교환기', icon: '🍃', w: 800, d: 600, h: 270, color: '#eceef1', elev: 2030 },
  // 벽등(벽부등): 벽에 다는 등. 둘러보기에서 빛을 내고, 벽등이 있는 방에는 천장 LED 방등을 달지 않는다(tour.buildLeds). 등을 벽에 대고(🧲 벽에 붙이기) 쓴다
  { type: 'wall_light', name: '벽등', icon: '💡', w: 260, d: 110, h: 130, color: '#f4f2ee', elev: 1900 },
  { type: 'kitchen_counter', name: '주방 싱크대', icon: '🍳', w: 2400, d: 600, h: 2200, color: '#eeeae4' },
  { type: 'kitchen_l', name: 'ㄱ자 주방 싱크대', icon: '🍳', w: 2700, d: 1800, h: 2200, color: '#eeeae4' },
  { type: 'water_purifier', name: '정수기', icon: '💧', w: PURIFIER.large.w, d: PURIFIER.large.d, h: PURIFIER.large.h, color: '#f4f5f7' },
  { type: 'toilet', name: '변기', icon: '🚽', w: 400, d: 700, h: 780, color: '#f7f7f5' },
  { type: 'basin', name: '세면대', icon: '🚰', w: 600, d: 450, h: 850, color: '#f1efea' },
  { type: 'bathtub', name: '욕조', icon: '🛁', w: 1500, d: 750, h: 550, color: '#f7f7f5' },
  { type: 'shower', name: '샤워부스', icon: '🚿', w: 900, d: 900, h: 2000, color: '#c9ccd1' },
  { type: 'bath_shelf', name: '욕실 철제 선반', icon: '🧴', w: 450, d: 300, h: 1400, color: '#c9ccd1' },
  // 벽에 거는 선반 — 철제 선반(1,400) 위에 함께 놓도록 바닥에서 1,500 띄운다(겹침 판정도 둘은 짝으로 허용: geometry OVERLAP_OK)
  { type: 'bath_upper_shelf', name: '욕실 상부 선반', icon: '🪥', w: 600, d: 150, h: 400, color: '#f3f2ef', elev: 1500 },
  { type: 'box', name: '상자(직접 입력)', icon: '📦', w: 600, d: 600, h: 600, color: '#c9b38e' },
];

/** 모양별 기본 크기 — 사진 가구의 깊이를 정할 때 쓴다 */
export function defaultsFor(type) {
  return CATALOG.find((c) => c.type === type) || CATALOG[CATALOG.length - 1];
}

export function iconFor(type) {
  return defaultsFor(type).icon;
}

