/*
 * One quiet night. The scroll position is the time: t = 0 is 17:00, t = 1 is 07:00.
 * Everything that tells the story is a pure function of t, so scrolling back
 * rewinds the night. Only snow, twinkling and smoke run on real time.
 */
const canvas = document.getElementById("scene");
const ctx = canvas.getContext("2d");
const clock = document.getElementById("clock");
const sections = [...document.querySelectorAll("#log section")].map((el) => ({
  el,
  from: Number(el.dataset.from),
  to: Number(el.dataset.to),
  links: [...el.querySelectorAll("a, button")],
}));
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

/* When the link carries a name (see "Letters" below), one house in the village is theirs. */
let guest = null;
let home; // that house: the one still awake at midnight
let opening = false;
let opened = 0; // the parcel's lid, 0..1
let parcelAt = null; // where the parcel can be tapped, once it is morning

/* ── Helpers ── */
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (a, b, x) => {
  const k = clamp((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
/** Seeded random, so the village is the same on every visit. */
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
};
const hex = (h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, k) => a.map((v, i) => lerp(v, b[i], k));
const css = (c, a = 1) => `rgb(${c.map(Math.round).join(" ")} / ${a})`;

/* ── Light through the night ── */
const LIGHT = [
  // t,   sky top,   middle,    horizon,   snow,      trees,     walls
  [0.0, "#1b2445", "#4d4a72", "#d79a86", "#9a8fae", "#2a2b4a", "#3a3557"],
  [0.14, "#111936", "#2a315a", "#7d6a8a", "#5f648c", "#171d3a", "#232947"],
  [0.35, "#080d1f", "#121c3b", "#2b3a62", "#3f5180", "#0c1329", "#141c36"],
  [0.6, "#070c1d", "#101a37", "#263659", "#3a4c79", "#0a1126", "#121a33"],
  [0.86, "#0d1530", "#22305a", "#5a6288", "#566790", "#111a35", "#1c2645"],
  [0.92, "#3d5380", "#8a92b2", "#eab99f", "#a9acc6", "#33425f", "#5a546e"],
  [1.0, "#8fb2d0", "#cfdbe2", "#fde2c4", "#f4efee", "#5d7586", "#96786f"],
].map(([t, ...c]) => [t, c.map(hex)]);

function lightAt(t) {
  let i = 0;
  while (i < LIGHT.length - 2 && t > LIGHT[i + 1][0]) i++;
  const [t0, a] = LIGHT[i];
  const [t1, b] = LIGHT[i + 1];
  const k = clamp((t - t0) / (t1 - t0));
  const [top, mid, horizon, snow, trees, walls] = a.map((c, j) => mix(c, b[j], k));
  return { top, mid, horizon, snow, trees, walls };
}

/* ── The world, rebuilt on resize ── */
let W = 0;
let H = 0;
let wide = true;
let moon;
let stars = [];
let flakes = [];
let layers = [];
let houses = [];
let square; // the lit tree
let dog;
let groundY; // the village hill

const SLEIGH_FROM = 0.2;
const SLEIGH_TO = 0.64;

function hill(base, height, waves, phase) {
  return (x) =>
    H *
    (base -
      height *
        (Math.sin((x / W) * waves + phase) * 0.6 + Math.sin((x / W) * waves * 2.3 + phase * 2) * 0.4));
}

function pines(rand, count, width, y, size) {
  return Array.from({ length: count }, () => {
    const x = rand() * width;
    return { x, y: y(x), h: size * (0.6 + rand() * 0.7) };
  }).sort((a, b) => a.h - b.h);
}

function build() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  wide = W > H * 0.95;
  moon = wide ? { x: W * 0.73, y: H * 0.29, r: H * 0.105 } : { x: W * 0.7, y: H * 0.5, r: W * 0.115 };

  const rand = seeded(24);
  const area = W * H;
  stars = Array.from({ length: Math.round(clamp(area / 4200, 90, 380)) }, () => ({
    x: rand() * W,
    y: rand() ** 1.4 * H * 0.72,
    r: 0.4 + rand() ** 3 * 1.1,
    a: 0.25 + rand() * 0.7,
    p: rand() * 7,
  }));
  flakes = Array.from({ length: Math.round(clamp(area / 9000, 45, 150)) }, () => {
    const depth = rand();
    return { x: rand() * W, y: rand() * H, r: 0.6 + depth * 1.5, v: 9 + depth * 20, p: rand() * 7 };
  });

  // Each layer slides left as the night passes; nearer layers slide further.
  const far = hill(0.7, 0.05, 5, 0.6);
  const middle = hill(0.765, 0.028, 4, 2.2);
  const village = hill(0.85, 0.018, 3.2, 1.1);
  const front = hill(0.965, 0.028, 2.6, 4.1);
  const span = (d) => W * (1 + d) + 80;
  const perScreen = wide ? 1 : 0.55;
  layers = [
    { y: far, slide: 0.05, haze: 0.72, trees: [] },
    { y: middle, slide: 0.12, haze: 0.42, trees: pines(rand, Math.round(80 * perScreen), span(0.12), middle, H * 0.045) },
    { y: village, slide: 0.24, haze: 0.14, trees: [] },
    { y: front, slide: 0.42, haze: 0, trees: [] },
  ];

  const gap = clamp(H * 0.17, 96, 170);
  const count = Math.ceil(span(0.24) / gap);
  houses = Array.from({ length: count }, (_, i) => {
    const x = (i + 0.5 + (rand() - 0.5) * 0.45) * gap;
    const s = H * (0.036 + rand() * 0.012);
    return { x, y: village(x), s, tall: rand() > 0.6, bed: 0.2 + rand() * 0.2, up: 0.89 + rand() * 0.07, gift: null, p: rand() * 7 };
  });
  // Pines between the houses, never on top of one.
  layers[2].trees = pines(rand, Math.round(46 * perScreen), span(0.24), village, H * 0.075).filter((p) =>
    houses.every((h) => Math.abs(h.x - p.x) > h.s * 1.5 + p.h * 0.2),
  );
  // The square: the widest gap between two houses that is in view at dusk
  const gaps = houses.slice(1).map((h, i) => ({ x: (h.x + houses[i].x) / 2, room: h.x - houses[i].x }));
  const inView = gaps.filter((g) => g.x > W * 0.3 && g.x < W * 0.85);
  square = (inView.length ? inView : gaps).reduce((a, b) => (b.room > a.room ? b : a));
  square.y = village(square.x);
  square.h = H * 0.125;
  layers[2].trees = layers[2].trees.filter((p) => Math.abs(p.x - square.x) > square.h * 0.4);
  groundY = village;
  // The dog sits by a house near the middle of the view when its entry appears.
  const kennel = houses.reduce((a, b) => {
    const off = (h) => Math.abs(h.x - 0.39 * 0.24 * W - W * (wide ? 0.6 : 0.45));
    return off(b) < off(a) ? b : a;
  });
  dog = { x: kennel.x - kennel.s * 1.35, y: kennel.y + kennel.s * 0.5, s: kennel.s };
  layers[3].trees = [0.02, 0.1, 0.94, 1.03, 1.3, 1.38].map((f, i) => {
    const x = f * W;
    return { x, y: front(x) + H * 0.035, h: (wide ? H : H * 0.68) * [0.24, 0.16, 0.2, 0.3, 0.22, 0.27][i] };
  });

  // The one window still lit at midnight: the house nearest the middle of the view.
  home = houses.reduce((a, b) => {
    const off = (h) => Math.abs(h.x - 0.5 * 0.24 * W - W * 0.42);
    return off(b) < off(a) ? b : a;
  });
  home.bed = 0.63;

  // A gift leaves the sleigh when it is above the house.
  for (let t = SLEIGH_FROM; t < SLEIGH_TO; t += 0.001) {
    const s = sleighAt(t);
    for (const h of houses) if (h.gift === null && s.x >= h.x - t * 0.24 * W) h.gift = t;
  }
}

/** The sleigh climbs from low on the left, crosses the moon at midnight, and leaves. */
function sleighAt(t) {
  const k = (t - SLEIGH_FROM) / (SLEIGH_TO - SLEIGH_FROM);
  const at = moon.x / W; // passes the moon's centre here
  const x = k < 0.6818 ? lerp(-0.12, at, k / 0.6818) : lerp(at, 1.25, (k - 0.6818) / 0.3182);
  // Low while it passes under the text, then a smooth climb that levels out at the moon
  const start = H * 0.585;
  const reach = at + 0.12;
  const v = clamp((x + 0.12) / reach);
  const past = Math.max(0, x - at);
  const y = lerp(start, moon.y, v * v * (3 - 2 * v)) - past * past * H * 0.35;
  const slope = (-6 * v * (1 - v) * (start - moon.y)) / (reach * W) - (0.7 * past * H) / W;
  return { x: x * W, y, angle: Math.atan(slope), on: k > 0 && k < 1 };
}

/* ── Drawing ── */
function glow(x, y, r, color, a) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, css(color, a));
  g.addColorStop(0.4, css(color, a * 0.32));
  g.addColorStop(1, css(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function drawPine(x, y, h, color, snow) {
  const w = h * 0.2;
  ctx.fillStyle = color;
  ctx.fillRect(x - h * 0.02, y - h * 0.12, h * 0.04, h * 0.16);
  for (let i = 0; i < 4; i++) {
    const base = y - h * (0.08 + i * 0.2);
    const half = w * (1 - i * 0.21);
    const tip = base - h * 0.36;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, tip);
    ctx.quadraticCurveTo(x + half * 0.35, base - h * 0.1, x + half, base);
    ctx.quadraticCurveTo(x, base + h * 0.035, x - half, base);
    ctx.quadraticCurveTo(x - half * 0.35, base - h * 0.1, x, tip);
    ctx.fill();
    // Snow resting on the left of each tier
    ctx.fillStyle = snow;
    ctx.beginPath();
    ctx.moveTo(x, tip);
    ctx.quadraticCurveTo(x - half * 0.35, base - h * 0.1, x - half, base);
    ctx.quadraticCurveTo(x - half * 0.35, base - h * 0.05, x, tip);
    ctx.fill();
  }
}

const WARM = hex("#ffc873");
const IVORY = hex("#f6ead0");

function drawHouse(h, x, t, now, L) {
  const { s } = h;
  const y = h.y + s * 0.12;
  const wall = s * (h.tall ? 1.15 : 0.8);
  const roof = s * 0.75;
  const on = 1 - smooth(h.bed, h.bed + 0.012, t) + smooth(h.up, h.up + 0.02, t);
  const day = smooth(0.9, 1, t);

  if (on > 0) glow(x, y - wall * 0.5, s * 3.2, WARM, on * 0.34 * (1 - day * 0.8));

  if (guest && h === home) glow(x, y - wall * 0.5, s * 4.6, WARM, on * 0.26 * (1 - day)); // a little warmer than the rest

  // Chimney, and smoke while someone is up
  ctx.fillStyle = css(L.walls);
  ctx.fillRect(x + s * 0.32, y - wall - roof * 0.95, s * 0.2, roof * 0.7);
  if (on > 0) {
    ctx.strokeStyle = css(mix(L.snow, L.mid, 0.4), 0.3 * on);
    ctx.lineWidth = s * 0.11;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i <= 10; i++) {
      const sway = Math.sin(now * 0.5 + h.p - i * 0.5) * s * 0.03 * i;
      ctx.lineTo(x + s * 0.42 + sway + i * s * 0.05, y - wall - roof - i * s * 0.17);
    }
    ctx.stroke();
  }

  ctx.fillStyle = css(L.walls);
  ctx.beginPath();
  ctx.moveTo(x - s * 0.72, y + s * 0.2);
  ctx.lineTo(x - s * 0.72, y - wall);
  ctx.lineTo(x, y - wall - roof);
  ctx.lineTo(x + s * 0.72, y - wall);
  ctx.lineTo(x + s * 0.72, y + s * 0.2);
  ctx.fill();
  // Thick, rounded snow on the roof
  ctx.strokeStyle = css(mix(L.snow, [255, 255, 255], 0.16));
  ctx.lineWidth = s * 0.19;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x - s * 0.86, y - wall + s * 0.08);
  ctx.lineTo(x, y - wall - roof);
  ctx.lineTo(x + s * 0.86, y - wall + s * 0.08);
  ctx.stroke();

  const pane = css(mix(mix(L.walls, L.top, 0.55), WARM, on));
  const rows = h.tall ? [0.86, 0.42] : [0.52];
  ctx.fillStyle = pane;
  for (const r of rows) {
    for (const dx of [-0.36, 0.36]) {
      ctx.fillRect(x + dx * s - s * 0.13, y - wall * r - s * 0.14, s * 0.26, s * 0.32);
    }
  }

  // Snow drifted against the walls, so the house sits in it rather than on it
  const drift = ctx.createLinearGradient(0, y - s * 0.05, 0, y + s * 0.42);
  const bank = mix(L.snow, L.horizon, 0.14);
  drift.addColorStop(0, css(mix(bank, [255, 255, 255], 0.1)));
  drift.addColorStop(0.55, css(mix(bank, L.mid, 0.16)));
  drift.addColorStop(1, css(mix(bank, L.mid, 0.16), 0));
  ctx.fillStyle = drift;
  ctx.beginPath();
  ctx.moveTo(x - s * 1.5, y + s * 0.42);
  ctx.bezierCurveTo(x - s * 1.05, y + s * 0.2, x - s * 0.9, y - s * 0.06, x - s * 0.55, y + s * 0.02);
  ctx.bezierCurveTo(x - s * 0.1, y + s * 0.16, x + s * 0.35, y + s * 0.12, x + s * 0.62, y);
  ctx.bezierCurveTo(x + s * 0.95, y - s * 0.08, x + s * 1.1, y + s * 0.22, x + s * 1.5, y + s * 0.42);
  ctx.fill();
}

/* One reindeer about 20 units long, facing right; `run` is the gallop phase. */
function reindeer(x, run) {
  const y = Math.sin(run) * 0.9;
  ctx.beginPath();
  ctx.ellipse(x, y, 6, 2.5, -0.08, 0, 7);
  ctx.fill();
  ctx.beginPath(); // neck and head
  ctx.moveTo(x + 3.4, y + 0.6);
  ctx.lineTo(x + 7.6, y - 6);
  ctx.lineTo(x + 11.4, y - 5);
  ctx.lineTo(x + 11, y - 3.7);
  ctx.lineTo(x + 8.4, y - 3.4);
  ctx.lineTo(x + 6, y + 1);
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  const swing = Math.sin(run) * 2.4;
  for (const [hip, dir] of [[4.4, 1], [3.4, 0.6], [-4.6, -1], [-3.8, -0.6]]) {
    ctx.moveTo(x + hip, y + 1);
    ctx.lineTo(x + hip + dir * (2.2 + swing * 0.5), y + 4.6);
    ctx.lineTo(x + hip + dir * (3.4 + swing), y + 7.6);
  }
  ctx.moveTo(x + 8, y - 5.6); // antlers
  ctx.quadraticCurveTo(x + 5.6, y - 8, x + 6.6, y - 11.4);
  ctx.moveTo(x + 6.4, y - 8.6);
  ctx.lineTo(x + 4.2, y - 10.4);
  ctx.moveTo(x + 8.4, y - 5.8);
  ctx.quadraticCurveTo(x + 8, y - 8.4, x + 9.8, y - 11);
  ctx.moveTo(x - 5.6, y - 1); // tail
  ctx.lineTo(x - 7.4, y - 2);
  ctx.stroke();
}

function sleighShape(run) {
  ctx.lineCap = ctx.lineJoin = "round";
  for (let i = 0; i < 4; i++) reindeer(20 + i * 21, run + i * 1.3);
  ctx.lineWidth = 0.6; // reins
  ctx.beginPath();
  ctx.moveTo(-17, -5);
  ctx.quadraticCurveTo(8, 1, 22, -2);
  ctx.lineTo(86, -2);
  ctx.stroke();
  ctx.beginPath(); // sleigh body
  ctx.moveTo(-38, -9);
  ctx.quadraticCurveTo(-37, 4, -30, 4);
  ctx.lineTo(-14, 4);
  ctx.quadraticCurveTo(-6, 3, -6, -6);
  ctx.quadraticCurveTo(-10, -1, -16, -2);
  ctx.lineTo(-27, -2);
  ctx.quadraticCurveTo(-32, -3, -33, -10);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 1.1; // runner
  ctx.beginPath();
  ctx.moveTo(-38, 8.5);
  ctx.lineTo(-10, 8.5);
  ctx.quadraticCurveTo(-3, 8, -3.5, 2.5);
  ctx.moveTo(-31, 4);
  ctx.lineTo(-31, 8.5);
  ctx.moveTo(-15, 4);
  ctx.lineTo(-15, 8.5);
  ctx.stroke();
  ctx.beginPath(); // sack
  ctx.ellipse(-30, -7, 6, 7, -0.2, 0, 7);
  ctx.fill();
  ctx.beginPath(); // Santa
  ctx.ellipse(-19, -5, 4.2, 5.6, 0, 0, 7);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-18.4, -12, 2.6, 0, 7);
  ctx.fill();
  ctx.beginPath(); // hat, blown back
  ctx.moveTo(-15.6, -13);
  ctx.quadraticCurveTo(-18, -18, -25, -16);
  ctx.quadraticCurveTo(-21.5, -15, -21, -12.4);
  ctx.closePath();
  ctx.fill();
}

function drawSleigh(t, now, L) {
  const s = sleighAt(t);
  if (!s.on) return;
  // A thin trail of light where it has been
  for (let i = 1; i < 60; i++) {
    const past = sleighAt(t - i * 0.0016);
    if (!past.on) break;
    const wobble = Math.sin(i * 12.9) * (2 + i * 0.13);
    ctx.fillStyle = css(WARM, 0.6 * (1 - i / 60) * (0.6 + 0.4 * Math.sin(now * 2 + i * 5)));
    ctx.beginPath();
    ctx.arc(past.x - 34, past.y + wobble + i * 0.12, 0.9, 0, 7);
    ctx.fill();
  }
  const scale = clamp(H / 900, 0.75, 1.15) * (wide ? 1.15 : 0.72);
  const draw = (color) => {
    ctx.save();
    ctx.translate(s.x, s.y + Math.sin(now * 0.9) * 1.6);
    ctx.rotate(s.angle);
    ctx.scale(scale, scale);
    ctx.translate(-30, 0);
    ctx.fillStyle = ctx.strokeStyle = color;
    sleighShape(calm.matches ? t * 160 : now * 3.2);
    ctx.restore();
  };
  draw(css(IVORY));
  // In front of the moon the same shape becomes a silhouette.
  ctx.save();
  ctx.beginPath();
  ctx.arc(moon.x, moon.y, moon.r, 0, 7);
  ctx.clip();
  drawMoonDisc();
  draw(css(L.top));
  ctx.restore();
}

function drawMoonDisc() {
  ctx.fillStyle = css(IVORY);
  ctx.beginPath();
  ctx.arc(moon.x, moon.y, moon.r, 0, 7);
  ctx.fill();
  ctx.fillStyle = "rgb(214 196 164 / 0.38)";
  for (const [x, y, r] of [[-0.35, -0.25, 0.24], [0.2, -0.42, 0.13], [0.28, 0.2, 0.3], [-0.3, 0.42, 0.15]]) {
    ctx.beginPath();
    ctx.arc(moon.x + x * moon.r, moon.y + y * moon.r, r * moon.r, 0, 7);
    ctx.fill();
  }
}

/* The tree in the square: its lights come on from the top, a little after dusk. */
function drawSquare(t, shift, now, L) {
  const x = square.x - shift;
  const { y, h } = square;
  if (x < -h || x > W + h) return;
  const on = smooth(0.115, 0.15, t) * (1 - smooth(0.93, 0.98, t) * 0.6);
  if (on > 0) glow(x, y - h * 0.45, h * 1.05, WARM, 0.3 * on);
  drawPine(x, y + h * 0.04, h, css(L.trees), css(L.snow, 0.75));
  for (let i = 0; i < 22; i++) {
    const down = (i + 1) / 23;
    const lit = smooth(down * 0.7, down * 0.7 + 0.3, on);
    if (lit <= 0) continue;
    const half = h * 0.02 + h * 0.15 * down;
    ctx.globalAlpha = lit * (0.75 + 0.25 * Math.sin(now * 0.8 + i * 2.4));
    ctx.fillStyle = css(i % 3 ? WARM : IVORY);
    ctx.beginPath();
    ctx.arc(x + Math.sin(i * 2.1) * half, y - h * (0.95 - down * 0.83), Math.max(1.1, h * 0.013), 0, 7);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (on > 0) {
    glow(x, y - h * 1.03, h * 0.2, IVORY, 0.8 * on);
    ctx.fillStyle = css(IVORY, on);
    ctx.beginPath();
    ctx.arc(x, y - h * 1.03, h * 0.022, 0, 7);
    ctx.fill();
  }
}

/* A sitting dog, looking up. It wags while the sleigh is near. */
function drawDog(t, shift, now, L) {
  const u = dog.s / 26;
  ctx.save();
  ctx.translate(dog.x - shift, dog.y);
  ctx.scale(u, u);
  ctx.fillStyle = ctx.strokeStyle = css(mix(L.walls, L.trees, 0.5));
  ctx.lineCap = "round";
  ctx.lineWidth = 1.6;
  const wag = t > 0.33 && t < 0.45 ? Math.sin(now * 9) * 1.6 : 0;
  ctx.beginPath();
  ctx.moveTo(-4, -1);
  ctx.quadraticCurveTo(-8, -1.5, -8.5 + wag * 0.4, -5 + wag);
  ctx.stroke();
  ctx.beginPath(); // haunch, chest, front legs
  ctx.moveTo(-5, 0);
  ctx.quadraticCurveTo(-5.5, -6, -0.5, -9.5);
  ctx.lineTo(3, -9);
  ctx.quadraticCurveTo(4, -5, 3.6, 0);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath(); // head and muzzle, tilted to the sky
  ctx.ellipse(2.2, -11, 2.9, 2.5, -0.5, 0, 7);
  ctx.ellipse(4.8, -12.8, 2, 1.2, -0.6, 0, 7);
  ctx.fill();
  ctx.beginPath(); // ear
  ctx.ellipse(0.2, -10.2, 1.1, 2.4, 0.35, 0, 7);
  ctx.fill();
  ctx.restore();
}

/* A fox trots right to left; its prints stay until the end. */
const FOX_FROM = 0.75;
const FOX_TO = 0.835;
const foxGround = (x) => groundY(x) + H * 0.047;
const foxWorld = (t) => {
  const k = (t - FOX_FROM) / (FOX_TO - FOX_FROM);
  return lerp(1.08, -0.1, k) * W + t * 0.24 * W;
};
function drawFox(t, shift, L) {
  if (t <= FOX_FROM) return;
  const u = clamp(H / 900, 0.8, 1.2) * 1.15;
  const here = foxWorld(Math.min(t, FOX_TO));
  ctx.fillStyle = css(mix(L.mid, L.snow, 0.3), 0.85);
  const step = 9 * u;
  for (let i = Math.ceil((here + 6 * u) / step); i * step < foxWorld(FOX_FROM); i++) {
    const x = i * step - shift;
    if (x < -5 || x > W + 5) continue;
    ctx.beginPath();
    ctx.ellipse(x, foxGround(i * step) + (i % 2 ? 1.2 : -1.2) * u, 1.7 * u, 0.9 * u, 0, 0, 7);
    ctx.fill();
  }
  if (t >= FOX_TO) return;
  const run = here / (5 * u);
  ctx.save();
  ctx.translate(here - shift, foxGround(here) + Math.sin(run * 2) * 0.4);
  ctx.scale(u, u);
  const fur = mix(hex("#d98a52"), L.mid, 0.28);
  ctx.strokeStyle = css(mix(fur, L.trees, 0.6));
  ctx.lineWidth = 1.5;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const [hip, phase] of [[-6, 0], [-4.5, 3.1], [5, 3.1], [6.5, 0]]) {
    ctx.moveTo(hip, -6);
    ctx.lineTo(hip + Math.sin(run + phase) * 3, 0);
  }
  ctx.stroke();
  ctx.fillStyle = css(fur);
  ctx.beginPath(); // body
  ctx.ellipse(0, -8, 8.4, 3, 0.04, 0, 7);
  ctx.fill();
  ctx.beginPath(); // tail
  ctx.moveTo(6, -9.5);
  ctx.quadraticCurveTo(13, -12, 20, -7);
  ctx.quadraticCurveTo(13, -3.5, 6.5, -7);
  ctx.fill();
  ctx.beginPath(); // head: ears, brow, long nose
  ctx.moveTo(-5.5, -9);
  ctx.lineTo(-7.2, -13);
  ctx.lineTo(-7.6, -16.4);
  ctx.lineTo(-9.4, -13.8);
  ctx.lineTo(-10.6, -16);
  ctx.lineTo(-11.6, -12.6);
  ctx.lineTo(-16.4, -9.4);
  ctx.lineTo(-10.5, -7.6);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = css(mix(IVORY, L.mid, 0.2));
  ctx.beginPath(); // tail tip
  ctx.moveTo(16, -9.6);
  ctx.lineTo(20.4, -7);
  ctx.lineTo(16, -5.3);
  ctx.fill();
  ctx.restore();
}

/** A falling star; k runs from 0 to 1 over its short life. */
function drawFallingStar(fromX, fromY, k) {
  const x = fromX + k * W * 0.16;
  const y = fromY + k * H * 0.1;
  const tail = ctx.createLinearGradient(x - W * 0.08, y - H * 0.05, x, y);
  tail.addColorStop(0, css(IVORY, 0));
  tail.addColorStop(1, css(IVORY, Math.sin(k * Math.PI)));
  ctx.strokeStyle = tail;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x - W * 0.08, y - H * 0.05);
  ctx.lineTo(x, y);
  ctx.stroke();
}
/* The three that fall around 03:00: when, and from where (as fractions of the view). */
const FALLING = [
  { at: 0.7, x: 0.46, y: 0.14 },
  { at: 0.719, x: 0.3, y: 0.47 },
  { at: 0.738, x: 0.55, y: 0.36 },
];

/* Touch the sky and a star falls. */
const wishes = [];

function draw(t, now, dt) {
  const L = lightAt(t);
  const night = smooth(0.04, 0.24, t) * (1 - smooth(0.86, 0.93, t));

  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.78);
  sky.addColorStop(0, css(L.top));
  sky.addColorStop(0.55, css(L.mid));
  sky.addColorStop(1, css(L.horizon));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  if (night > 0) {
    ctx.fillStyle = css(IVORY);
    for (const s of stars) {
      ctx.globalAlpha = night * s.a * (0.78 + 0.22 * Math.sin(now * 0.7 + s.p));
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, 7);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Moon: fades in at dusk and out before dawn
  const moonlight = smooth(0.1, 0.26, t) * (1 - smooth(0.85, 0.915, t));
  if (moonlight > 0) {
    ctx.globalAlpha = moonlight;
    glow(moon.x, moon.y, moon.r * 4.2, hex("#9fb2dc"), 0.34);
    drawMoonDisc();
    ctx.globalAlpha = 1;
  }

  for (let i = wishes.length - 1; i >= 0; i--) {
    const w = wishes[i];
    w.age += dt;
    const k = w.age / 1.3;
    if (k >= 1) {
      wishes.splice(i, 1);
      continue;
    }
    drawFallingStar(w.x, w.y, k);
  }
  for (const f of FALLING) {
    const k = (t - f.at) / 0.009;
    if (k > 0 && k < 1) drawFallingStar(f.x * W, f.y * H, k);
  }

  drawSleigh(t, now, L);

  // Sunrise behind the far hills
  const dawn = smooth(0.88, 1, t);
  if (dawn > 0) {
    const sx = W * (wide ? 0.7 : 0.64);
    const sy = H * lerp(0.8, wide ? 0.6 : 0.62, dawn);
    glow(sx, sy, H * 0.62, hex("#ffdca6"), dawn * 0.8);
    ctx.fillStyle = css(hex("#fff6e2"), dawn);
    ctx.beginPath();
    ctx.arc(sx, sy, H * 0.042, 0, 7);
    ctx.fill();
  }

  layers.forEach((layer, n) => {
    const shift = t * layer.slide * W;
    const snow = mix(L.snow, L.horizon, layer.haze);
    const top = H * 0.6;
    const g = ctx.createLinearGradient(0, top, 0, H);
    g.addColorStop(0, css(mix(snow, [255, 255, 255], 0.07)));
    g.addColorStop(1, css(mix(snow, L.mid, 0.38)));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W + 12; x += 12) ctx.lineTo(x, layer.y(x + shift));
    ctx.lineTo(W + 12, H);
    ctx.fill();

    const tree = css(mix(L.trees, L.horizon, layer.haze * 0.62));
    const dust = css(mix(snow, [255, 255, 255], 0.1), 0.75);
    for (const p of layer.trees) {
      const x = p.x - shift;
      if (x > -p.h && x < W + p.h) drawPine(x, p.y, p.h, tree, dust);
    }
    if (n === 2) {
      drawSquare(t, shift, now, L);
      for (const h of houses) {
        const x = h.x - shift;
        if (x > -h.s * 4 && x < W + h.s * 4) drawHouse(h, x, t, now, L);
      }
      drawDog(t, shift, now, L);
      drawGifts(t, shift);
      drawFox(t, shift, L);
    }
  });

  drawParcel(t, t * layers[2].slide * W, now, dt); // in front of every tree

  ctx.fillStyle = css(mix(IVORY, [255, 255, 255], 0.5));
  for (const f of flakes) {
    f.y += f.v * dt;
    if (f.y > H + 4) f.y = -4;
    ctx.globalAlpha = 0.2 + f.r * 0.22;
    ctx.beginPath();
    ctx.arc(f.x + Math.sin(now * 0.35 + f.p) * 14, f.y, f.r, 0, 7);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Gifts float down as points of warm light, then rest at the door until morning. */
function drawGifts(t, shift) {
  for (const h of houses) {
    if (h.gift === null || t < h.gift) continue;
    const k = clamp((t - h.gift) / 0.075);
    const from = sleighAt(h.gift);
    const doorstep = h.y + h.s * 0.1;
    const x = h.x - shift + Math.sin(k * 9) * 7 * (1 - k);
    const y = lerp(from.y + 8, doorstep, k * (0.55 + 0.45 * k));
    const rest = 1 - smooth(0.86, 0.96, t);
    if (rest <= 0) continue;
    glow(x, y, h.s * 0.8, WARM, 0.6 * rest);
    ctx.fillStyle = css(mix(WARM, [255, 255, 255], 0.45), rest);
    ctx.beginPath();
    ctx.arc(x, y, 1.9, 0, 7);
    ctx.fill();
  }
}

/** The guest's own parcel, waiting in the snow beside their door. */
function drawParcel(t, shift, now, dt) {
  parcelAt = null;
  const shown = guest ? smooth(home.gift + 0.07, home.gift + 0.09, t) : 0;
  if (shown <= 0) return;
  if (opening) opened = Math.min(1, opened + dt / 0.6);
  else if (t < 0.9) opened = 0;
  const morning = smooth(0.92, 0.96, t);
  const { s } = home;
  const x = home.x - shift + s * 1.2;
  const y = home.y + s * 0.52;
  const w = s * 0.62;
  const h = s * 0.46;
  if (morning > 0.5) parcelAt = { x, y: y - h / 2, r: Math.max(30, s) };
  const beat = 0.5 + 0.5 * Math.sin(now * 1.6);
  glow(x, y - h * 0.6, s * (1.5 + opened), hex("#ffb84f"), shown * morning * (0.4 + 0.2 * beat + 0.4 * opened));

  const night = 1 - smooth(0.88, 0.98, t);
  const red = css(mix(hex("#b5402f"), [24, 30, 58], night * 0.45));
  const cream = css(mix(hex("#fff3d6"), [70, 80, 120], night * 0.4));
  ctx.save();
  ctx.globalAlpha = shown;
  ctx.translate(x, y);
  ctx.fillStyle = red;
  ctx.fillRect(-w / 2, -h, w, h);
  ctx.fillStyle = cream;
  ctx.fillRect(-w * 0.08, -h, w * 0.16, h);
  // Lid and bow tip back as it opens
  ctx.translate(w * 0.56, -h);
  ctx.rotate(opened * 0.7);
  ctx.translate(-w * 0.56, 0);
  ctx.fillStyle = red;
  ctx.fillRect(-w * 0.56, -h * 0.26, w * 1.12, h * 0.28);
  ctx.fillStyle = cream;
  ctx.fillRect(-w * 0.08, -h * 0.26, w * 0.16, h * 0.28);
  ctx.beginPath();
  for (const side of [-1, 1]) ctx.ellipse(side * w * 0.16, -h * 0.4, w * 0.17, h * 0.14, side * -0.45, 0, 7);
  ctx.fill();
  ctx.restore();
}

/* ── Time ── */
const NIGHT_INK = "#f6ead0";
const DAY_INK = "#1c2743";
let t = 0;
let last = 0;
let ticking = false;

const target = () =>
  clamp(window.scrollY / Math.max(1, document.documentElement.scrollHeight - window.innerHeight));

function updateText() {
  // The clock moves in five-minute steps so it feels unhurried.
  const minutes = 17 * 60 + Math.round((t * 14 * 60) / 5) * 5;
  const text = `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  if (clock.textContent !== text) clock.textContent = text;
  // The clock hides while the sky is between dark and light, then returns in dark ink.
  clock.style.opacity = 1 - smooth(0.873, 0.885, t) + smooth(0.93, 0.95, t);
  document.documentElement.style.setProperty("--ink", t > 0.915 ? DAY_INK : NIGHT_INK);
  for (const s of sections) {
    const o = smooth(s.from - 0.01, s.from, t) * (1 - smooth(s.to, s.to + 0.01, t));
    s.el.style.opacity = o;
    s.el.style.transform = calm.matches ? "" : `translateY(${(1 - o) * (t < s.from ? 10 : -10)}px)`;
    s.el.classList.toggle("on", o > 0.5);
    for (const link of s.links) link.inert = o <= 0.5; // not reachable while invisible
  }
  labelDrift();
}

function frame(ms) {
  const now = ms / 1000;
  const dt = Math.min(0.05, now - (last || now));
  last = now;
  const goal = target();
  if (calm.matches) {
    // Reduced motion: only what the visitor's own scrolling changes.
    t = goal;
    draw(t, 0, 0);
    updateText();
    ticking = false;
    return;
  }
  drift(dt);
  t += (goal - t) * (1 - Math.exp(-dt * 4)); // ease towards the scroll position
  if (Math.abs(goal - t) < 0.00005) t = goal;
  draw(t, now, dt);
  updateText();
  requestAnimationFrame(frame);
}
function wake() {
  if (ticking) return;
  ticking = true;
  last = 0;
  requestAnimationFrame(frame);
}

/* ── "Let the night pass": the page scrolls itself, just under 2:15 end to end ── */
const driftButton = document.getElementById("drift");
let drifting = false;
let position = 0;

function labelDrift() {
  const text = drifting ? "Pause the night" : t > 0.97 ? "Watch it again" : "Let the night pass";
  if (driftButton.textContent !== text) driftButton.textContent = text;
}
function setDrift(on) {
  drifting = on;
  labelDrift();
  if (!on) return;
  if (target() > 0.995) window.scrollTo(0, 0);
  position = window.scrollY;
}
function drift(dt) {
  if (!drifting) return;
  const end = document.documentElement.scrollHeight - window.innerHeight;
  position = Math.min(end, position + (end / 95) * dt);
  window.scrollTo(0, position);
  if (position >= end) setDrift(false);
}
driftButton.addEventListener("click", () => setDrift(!drifting));
for (const type of ["wheel", "touchmove"]) {
  window.addEventListener(type, () => drifting && setDrift(false), { passive: true });
}
window.addEventListener("keydown", (e) => {
  if (drifting && /^(Arrow|Page|Home|End)/.test(e.key)) setDrift(false);
});

/* ── Sound: "Silent Night" (Gruber, 1818, public domain) as a slow music box ── */
const PITCH = { C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392, A4: 440, B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46 };
const MELODY = `G4 1.5,A4 .5,G4 1,E4 3,G4 1.5,A4 .5,G4 1,E4 3,D5 2,D5 1,B4 3,C5 2,C5 1,G4 3,
A4 2,A4 1,C5 1.5,B4 .5,A4 1,G4 1.5,A4 .5,G4 1,E4 3,A4 2,A4 1,C5 1.5,B4 .5,A4 1,G4 1.5,A4 .5,G4 1,E4 3,
D5 2,D5 1,F5 1.5,D5 .5,B4 1,C5 3,E5 3,C5 1,G4 1,E4 1,G4 1.5,F4 .5,D4 1,C4 6`
  .split(",")
  .map((n) => n.trim().split(" "));
const CHORDS = [..."CCCCGGCCFFCCFFCCGGCCCGCC"];
const TRIADS = { C: [130.81, 196, 329.63], G: [98, 196, 293.66], F: [87.31, 174.61, 261.63] };
const BEAT = 0.72;
const SONG_LENGTH = (CHORDS.length + 2) * 3 * BEAT; // two bars of quiet before it repeats

function playNight() {
  const audio = new (window.AudioContext || window.webkitAudioContext)();
  void audio.resume();
  const out = audio.createGain();
  out.gain.setValueAtTime(0.0001, audio.currentTime);
  out.gain.exponentialRampToValueAtTime(0.5, audio.currentTime + 2);
  out.connect(audio.destination);

  // A soft room, from two seconds of decaying noise
  const noise = (seconds, decay) => {
    const buffer = audio.createBuffer(2, audio.sampleRate * seconds, audio.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** decay;
    }
    return buffer;
  };
  const room = audio.createConvolver();
  room.buffer = noise(2.4, 3);
  const wet = audio.createGain();
  wet.gain.value = 0.35;
  room.connect(wet).connect(out);

  const wind = audio.createBufferSource();
  wind.buffer = noise(4, 0);
  wind.loop = true;
  const low = audio.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.value = 260;
  const breath = audio.createGain();
  breath.gain.value = 0.035;
  wind.connect(low).connect(breath).connect(out);
  wind.start();

  const tone = (freq, at, level, ring) => {
    for (const [ratio, part] of [[1, 1], [3, 0.1]]) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = freq * ratio;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(level * part, at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, at + ring / ratio);
      o.connect(g);
      g.connect(out);
      g.connect(room);
      o.start(at);
      o.stop(at + ring);
    }
  };
  const verse = (start) => {
    let at = start;
    for (const [name, beats] of MELODY) {
      tone(PITCH[name] * 2, at, 0.2, 2.6);
      at += Number(beats) * BEAT;
    }
    CHORDS.forEach((chord, bar) => {
      TRIADS[chord].forEach((freq, i) => tone(freq, start + (bar * 3 + i) * BEAT, 0.1, 2.8));
    });
  };
  let next = audio.currentTime + 1;
  const schedule = () => {
    if (audio.currentTime < next - 3) return;
    verse(next);
    next += SONG_LENGTH;
  };
  schedule();
  const timer = setInterval(schedule, 1000);
  const onVisibility = () => (document.hidden ? audio.suspend() : audio.resume());
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    out.gain.cancelScheduledValues(audio.currentTime);
    out.gain.setTargetAtTime(0, audio.currentTime, 0.4);
    setTimeout(() => audio.close(), 2000);
  };
}

const soundButton = document.getElementById("sound");
let stopSound = null;
soundButton.addEventListener("click", () => {
  if (stopSound) {
    stopSound();
    stopSound = null;
  } else {
    stopSound = playNight();
  }
  soundButton.textContent = stopSound ? "Stop the music" : "Play music";
});

/* ── Letters: "Send this to someone", and what the sender left ── */
const send = document.getElementById("send");
const gift = document.getElementById("gift");
for (const button of document.querySelectorAll(".open-send")) {
  button.addEventListener("click", () => {
    setDrift(false);
    send.showModal();
    to.focus();
  });
}
for (const letter of [send, gift]) {
  letter.addEventListener("click", (e) => {
    // The padding belongs to the dialog too, so check that the click was really outside it.
    const box = letter.getBoundingClientRect();
    const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
    if (e.target === letter && !inside) letter.close();
  });
}

document.querySelector(".open-gift").addEventListener("click", openGift);
/** The lid lifts first, then the letter opens. */
function openGift() {
  if (opening || gift.open) return;
  setDrift(false);
  if (calm.matches) {
    opened = 1;
    wake();
    return gift.showModal();
  }
  opening = true;
  setTimeout(() => {
    opening = false;
    if (guest && ![send, gift].some((d) => d.open)) gift.showModal();
  }, 650);
}

/* The names travel in the link after "#", which browsers never send to the server. */
const to = document.getElementById("to");
const from = document.getElementById("from");
const message = document.getElementById("message");
const preview = document.getElementById("preview");
const sendStatus = document.getElementById("sendstatus");
const shareButton = document.getElementById("share");

/** Names only: letters of any script, spaces and simple punctuation. */
const cut = (s, max) => [...s].slice(0, max).join("").trim();
/** "example.com" becomes "example. com": nothing shown here can pass for a web address. */
const noAddress = (s) => s.replace(/\b(?:https?:|www\.)\S*/giu, "").replace(/\.(?=[\p{L}\p{N}])/gu, ". ");
const cleanName = (s) => cut(noAddress((s ?? "").replace(/[^\p{L}\p{M}\u200c\u200d .'’&-]/gu, "")), 30);
/** A message is plain text on one line, without invisible control characters. */
const cleanMessage = (s) => cut(noAddress((s ?? "").replace(/(?![\u200c\u200d])\p{C}/gu, " ")), 100);
const greeting = (a, b) => `For ${a}${b ? `, from ${b}` : ""}`;

/* With names in the link, some lines become about them: see data-sent in index.html. */
const personal = [...document.querySelectorAll("[data-sent]")].map((el) => ({ el, own: el.innerHTML }));
/** Writes a line with the names in it; the guest's own name is underlined. Text only, never HTML. */
function fill(el, line, a, b) {
  el.replaceChildren(
    ...line.split(/(\{to\}|\{from\})/).map((part) => {
      if (part !== "{to}") return part === "{from}" ? b : part;
      const name = document.createElement("span");
      name.className = "guest-name";
      name.textContent = a;
      return name;
    }),
  );
}
function greet() {
  const link = new URLSearchParams(window.location.hash.slice(1));
  const a = cleanName(link.get("to"));
  const b = cleanName(link.get("from"));
  guest = a || null;
  document.documentElement.classList.toggle("guest", !!guest);
  for (const el of document.querySelectorAll(".sent")) el.hidden = !guest;
  for (const { el, own } of personal) {
    if (guest) {
      fill(el, el.dataset.sent, a, b || "Someone");
    } else {
      el.innerHTML = own;
    }
  }
  document.getElementById("gift-message").textContent = cleanMessage(link.get("note")) || "No note inside. Just a quiet night, and a good morning after it.";
  const first = document.querySelector(".for");
  first.hidden = !guest;
  fill(first, guest ? greeting("{to}", b && "{from}") : "", a, b);
  opened = 0;
  if (calm.matches) wake();
}
function linkFor() {
  const names = new URLSearchParams({ to: cleanName(to.value) });
  if (cleanName(from.value)) names.set("from", cleanName(from.value));
  if (cleanMessage(message.value)) names.set("note", cleanMessage(message.value));
  return `${window.location.origin}${window.location.pathname}#${names}`;
}
function updatePreview() {
  const a = cleanName(to.value);
  to.setCustomValidity(to.value && !a ? "Please use letters for the name." : "");
  const words = cleanMessage(message.value);
  preview.textContent = a ? `It will say: “${greeting(a, cleanName(from.value))}”${words ? ` and “${words}”` : ""}` : "";
  sendStatus.textContent = "";
}
to.addEventListener("input", updatePreview);
from.addEventListener("input", updatePreview);
message.addEventListener("input", updatePreview);
document.getElementById("names").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!cleanName(to.value)) return;
  const link = linkFor();
  try {
    await navigator.clipboard.writeText(link);
    sendStatus.textContent = "Link copied. Paste it into a message.";
  } catch {
    sendStatus.textContent = link; // copying is blocked: show it, to copy by hand
  }
});
shareButton.hidden = !navigator.share;
shareButton.addEventListener("click", async () => {
  if (!document.getElementById("names").reportValidity() || !cleanName(to.value)) return;
  try {
    await navigator.share({ title: "One quiet night", text: `A quiet night for you, ${cleanName(to.value)}`, url: linkFor() });
  } catch {
    // closed without sharing
  }
});
window.addEventListener("hashchange", greet);
greet();

/* ── Start ── */
const onParcel = (e) => parcelAt && Math.hypot(e.clientX - parcelAt.x, e.clientY - parcelAt.y) < parcelAt.r;
canvas.addEventListener("pointermove", (e) => {
  canvas.style.cursor = onParcel(e) ? "pointer" : "";
});
canvas.addEventListener("click", (e) => {
  if (onParcel(e)) return openGift();
  if (!calm.matches && e.clientY < H * 0.6) wishes.push({ x: e.clientX, y: e.clientY, age: 0 });
});
let builtW = 0;
window.addEventListener("resize", () => {
  // Phones resize as the address bar hides; a small height change isn't worth a jump.
  if (window.innerWidth === builtW && Math.abs(window.innerHeight - H) < 120) return;
  start();
});
window.addEventListener("scroll", () => calm.matches && wake(), { passive: true });
calm.addEventListener("change", () => {
  setDrift(false);
  driftButton.hidden = calm.matches;
  wake();
});
function start() {
  build();
  builtW = W;
  t = target();
  wake();
}
driftButton.hidden = calm.matches;
start();
