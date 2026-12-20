/**
 * Small browser versions of what the next release adds. They work on the sample pot
 * the app ships with, and use the same ideas the engine uses (shape-derived normals,
 * colour-preserving rotation, voxel carving, cubic Hermite curves). Not the engine itself.
 */
import { pixels } from "../data/sprite";

type RGB = [number, number, number];
const N = 16;
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const grid: (RGB | null)[] = Array(N * N).fill(null);
for (const [x, y, c] of pixels(0)) grid[y * N + x] = hex(c);
const inGrid = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N;
const at = (x: number, y: number) => (inGrid(x, y) ? grid[y * N + x] : null);
const key = (c: RGB | null) => (c ? c[0] * 65536 + c[1] * 256 + c[2] : -1);

const $ = <T extends Element>(root: Element, sel: string) => root.querySelector<T>(sel)!;
const val = (root: Element, name: string) => root.querySelector<HTMLInputElement>(`input[name=${name}]:checked`)?.value ?? "";
const crisp = (c: CanvasRenderingContext2D) => (c.imageSmoothingEnabled = false);

/** Lets a demo run only while visible, and not at all while the tab is hidden. */
function whileVisible(el: Element, frame: (now: number) => void) {
  let visible = false;
  let raf = 0;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    if (!document.hidden) frame(now);
  };
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting && !visible) raf = requestAnimationFrame(loop);
    if (!e.isIntersecting && visible) cancelAnimationFrame(raf);
    visible = e.isIntersecting;
  }).observe(el);
}

/* ------------------------------------------------------------------ light + normals */

// Height from the distance to the edge, like the "shape strength" of the normals generator.
const height = new Float32Array(N * N);
{
  const dist = new Int16Array(N * N).fill(-1);
  const queue: number[] = [];
  for (let i = 0; i < N * N; i++) {
    const x = i % N, y = (i / N) | 0;
    if (!grid[i]) continue;
    if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !at(x + dx, y + dy))) { dist[i] = 1; queue.push(i); }
  }
  for (let h = 0; h < queue.length; h++) {
    const i = queue[h], x = i % N, y = (i / N) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, j = ny * N + nx;
      if (inGrid(nx, ny) && grid[j] && dist[j] < 0) { dist[j] = dist[i] + 1; queue.push(j); }
    }
  }
  for (let i = 0; i < N * N; i++) height[i] = dist[i] > 0 ? Math.sqrt(dist[i]) : 0;
}
const H = (x: number, y: number) => (inGrid(x, y) ? height[y * N + x] : 0);
const normals: (RGB | null)[] = grid.map((c, i) => {
  if (!c) return null;
  const x = i % N, y = (i / N) | 0;
  const nx = -(H(x + 1, y) - H(x - 1, y)) * 0.9, ny = -(H(x, y + 1) - H(x, y - 1)) * 0.9, nz = 1;
  const l = Math.hypot(nx, ny, nz);
  return [nx / l, ny / l, nz / l];
});

export function mountLight(root: HTMLElement) {
  const canvas = $<HTMLCanvasElement>(root, "canvas");
  const ctx = canvas.getContext("2d")!;
  const K = 24;
  canvas.width = canvas.height = N * K;
  const buf = document.createElement("canvas");
  buf.width = buf.height = N;
  const bctx = buf.getContext("2d")!;
  const light = { x: 4.5, y: 3.5 };
  const range = $<HTMLInputElement>(root, "[data-range]");
  const lift = $<HTMLInputElement>(root, "[data-lift]");

  const render = () => {
    const view = val(root, "light-view");
    const round = val(root, "light-volume") === "round";
    const steps = $<HTMLInputElement>(root, "[data-steps]").checked;
    const R = +range.value, Z = +lift.value;
    const img = bctx.createImageData(N, N);
    for (let i = 0; i < N * N; i++) {
      const c = grid[i];
      if (!c) continue;
      const n = normals[i]!;
      let out: RGB;
      if (view === "normals") {
        out = [(n[0] * 0.5 + 0.5) * 255, (n[1] * 0.5 + 0.5) * 255, (n[2] * 0.5 + 0.5) * 255];
      } else {
        const px = (i % N) + 0.5, py = ((i / N) | 0) + 0.5;
        const dx = light.x - px, dy = light.y - py, dz = Z;
        const d = Math.hypot(dx, dy, dz);
        const nn: RGB = round ? n : [0, 0, 1];
        const lam = Math.max(0, (nn[0] * dx + nn[1] * dy + nn[2] * dz) / d);
        const fall = Math.max(0, 1 - Math.hypot(dx, dy) / R) ** 2;
        let f = 0.4 + 0.9 * lam * fall;
        if (steps) f = Math.round(f * 4) / 4;
        // Light is warm, so what it leaves in shadow drifts cool.
        out = [c[0] * f * (f > 0.5 ? 1.08 : 0.9), c[1] * f, c[2] * f * (f > 0.5 ? 0.92 : 1.12)];
      }
      img.data.set([out[0], out[1], out[2], 255], i * 4);
    }
    bctx.putImageData(img, 0, 0);
    ctx.fillStyle = "#fbf9f4";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    crisp(ctx);
    ctx.drawImage(buf, 0, 0, canvas.width, canvas.height);
    if (view === "lit") {
      // Reach ring and the spotlight itself.
      const cx = light.x * K, cy = light.y * K;
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 8]);
      ctx.strokeStyle = "#111";
      ctx.beginPath();
      ctx.arc(cx, cy, R * K, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffd400";
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  };

  const move = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    // The light may leave the canvas, as in the app; the ring clamps it to a generous margin.
    light.x = Math.max(-6, Math.min(N + 6, ((e.clientX - r.left) / r.width) * N));
    light.y = Math.max(-6, Math.min(N + 6, ((e.clientY - r.top) / r.height) * N));
    render();
  };
  let drag = false;
  canvas.addEventListener("pointerdown", (e) => { drag = true; canvas.setPointerCapture(e.pointerId); canvas.focus(); move(e); });
  canvas.addEventListener("pointermove", (e) => drag && move(e));
  canvas.addEventListener("pointerup", () => (drag = false));
  canvas.addEventListener("pointercancel", () => (drag = false));
  canvas.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 2 : 0.5;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (!d[e.key]) return;
    e.preventDefault();
    light.x = Math.max(-6, Math.min(N + 6, light.x + d[e.key][0]));
    light.y = Math.max(-6, Math.min(N + 6, light.y + d[e.key][1]));
    render();
  });
  root.addEventListener("input", render);
  render();
}

/* ------------------------------------------------------------------ rotation */

const OUT = 24;
const ROT_K = 10;

function rotateTo(angleDeg: number, method: "smooth" | "keep"): (RGB | null)[] {
  const a = (angleDeg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const c0 = N / 2;
  const src = (ox: number, oy: number): [number, number] => {
    const dx = ox - OUT / 2, dy = oy - OUT / 2;
    return [c0 + dx * cos + dy * sin, c0 - dx * sin + dy * cos];
  };
  const out: (RGB | null)[] = [];
  for (let y = 0; y < OUT; y++) {
    for (let x = 0; x < OUT; x++) {
      if (method === "smooth") {
        // Bilinear, as a generic resampler does: neighbouring colours blend into new ones.
        const [sx, sy] = src(x + 0.5, y + 0.5);
        const fx = sx - 0.5, fy = sy - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
        let r = 0, g = 0, b = 0, w = 0;
        for (const [ix, iy, wt] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]] as const) {
          const c = at(x0 + ix, y0 + iy);
          if (!c) continue;
          r += c[0] * wt; g += c[1] * wt; b += c[2] * wt; w += wt;
        }
        out.push(w > 0.5 ? [Math.round(r / w), Math.round(g / w), Math.round(b / w)] : null);
      } else {
        // The colour covering most of the pixel wins; nothing is ever blended.
        const votes = new Map<number, [RGB | null, number]>();
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
          const [sx, sy] = src(x + (i + 0.5) / 4, y + (j + 0.5) / 4);
          const c = at(Math.floor(sx), Math.floor(sy));
          const k = key(c);
          votes.set(k, [c, (votes.get(k)?.[1] ?? 0) + 1]);
        }
        let best: [RGB | null, number] = [null, 0];
        for (const v of votes.values()) if (v[1] > best[1]) best = v;
        out.push(best[0]);
      }
    }
  }
  return out;
}

export function mountRotate(root: HTMLElement) {
  const angle = $<HTMLInputElement>(root, "[data-angle]");
  const label = $<HTMLElement>(root, "[data-angle-out]");
  const panels = [...root.querySelectorAll<HTMLElement>("[data-method]")];
  const canvases = panels.map((p) => {
    const c = $<HTMLCanvasElement>(p, "canvas");
    c.width = c.height = OUT * ROT_K;
    return c;
  });
  const colorsIn = new Set(grid.filter(Boolean).map((c) => key(c))).size;
  const render = () => {
    const deg = +angle.value;
    label.textContent = `${deg}°`;
    panels.forEach((p, i) => {
      const cells = rotateTo(deg, p.dataset.method as "smooth" | "keep");
      const ctx = canvases[i].getContext("2d")!;
      ctx.fillStyle = "#fbf9f4";
      ctx.fillRect(0, 0, OUT * ROT_K, OUT * ROT_K);
      cells.forEach((c, j) => {
        if (!c) return;
        ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
        ctx.fillRect((j % OUT) * ROT_K, ((j / OUT) | 0) * ROT_K, ROT_K, ROT_K);
      });
      const colors = new Set(cells.filter(Boolean).map((c) => key(c))).size;
      $<HTMLElement>(p, "[data-count]").textContent = `${colors}`;
      $<HTMLElement>(p, "[data-extra]").textContent = `${Math.max(0, colors - colorsIn)}`;
    });
  };
  root.querySelectorAll("[data-orig]").forEach((el) => (el.textContent = `${colorsIn}`));
  angle.addEventListener("input", render);
  render();
}

/* ------------------------------------------------------------------ pixel to 3D */

export function mountVoxel(root: HTMLElement) {
  const canvas = $<HTMLCanvasElement>(root, "canvas");
  const ctx = canvas.getContext("2d")!;
  const S = 560;
  canvas.width = canvas.height = S;
  const DEPTH = 3;
  const cells = pixels(0).map(([x, y, c]) => ({ x: x - 7.5, y: 7.5 - y, c: hex(c), gx: x, gy: y }));
  const solid = new Set<string>();
  for (const v of cells) for (let z = 0; z < DEPTH; z++) solid.add(`${v.gx},${v.gy},${z}`);
  $<HTMLElement>(root, "[data-cells]").textContent = `${cells.length * DEPTH}`;

  const yawIn = $<HTMLInputElement>(root, "[data-yaw]");
  const toggle = $<HTMLButtonElement>(root, "[data-spin]");
  let yaw = 35;
  let spinning = false;
  const pitch = 0.32;
  const L: RGB = [0.45, 0.7, 0.55];
  const faces: { n: RGB; d: [number, number, number]; q: [number, number, number][] }[] = [
    { n: [0, 0, 1], d: [0, 0, 1], q: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
    { n: [0, 0, -1], d: [0, 0, -1], q: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
    { n: [1, 0, 0], d: [1, 0, 0], q: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]] },
    { n: [-1, 0, 0], d: [-1, 0, 0], q: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]] },
    { n: [0, 1, 0], d: [0, 1, 0], q: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
    { n: [0, -1, 0], d: [0, -1, 0], q: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
  ];

  const draw = () => {
    const a = (yaw * Math.PI) / 180, cy = Math.cos(a), sy = Math.sin(a), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const rot = (x: number, y: number, z: number): RGB => {
      const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
      return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
    };
    const scale = S / 24;
    ctx.fillStyle = "#fbf9f4";
    ctx.fillRect(0, 0, S, S);
    // Floor shadow, a flat plate under the block.
    ctx.fillStyle = "rgba(17,17,17,0.1)";
    ctx.beginPath();
    ctx.ellipse(S / 2, S * 0.88, S * 0.26, S * 0.04, 0, 0, Math.PI * 2);
    ctx.fill();
    const list: { z: number; v: (typeof cells)[number]; zi: number }[] = [];
    for (const v of cells) for (let zi = 0; zi < DEPTH; zi++) list.push({ v, zi, z: rot(v.x, v.y, zi - 1)[2] });
    list.sort((p, q) => p.z - q.z);
    for (const { v, zi } of list) {
      const cx = v.x, cyy = v.y, cz = zi - 1;
      for (const f of faces) {
        if (solid.has(`${v.gx + f.d[0]},${v.gy - f.d[1]},${zi + f.d[2]}`)) continue;
        const nr = rot(f.n[0], f.n[1], f.n[2]);
        if (nr[2] <= 0) continue;
        let sh = 0.5 + 0.5 * Math.max(0, nr[0] * L[0] + nr[1] * L[1] + nr[2] * L[2]);
        sh = Math.round(sh * 3) / 3;
        const col = `rgb(${Math.min(255, v.c[0] * sh * 1.1) | 0},${(v.c[1] * sh) | 0},${(v.c[2] * sh) | 0})`;
        ctx.fillStyle = col;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        f.q.forEach(([qx, qy, qz], i) => {
          const p = rot(cx + qx * 0.5, cyy + qy * 0.5, cz + qz * 0.5);
          const X = S / 2 + p[0] * scale, Y = S * 0.46 - p[1] * scale;
          i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    yawIn.value = String(Math.round(((yaw % 360) + 360) % 360));
  };

  let drag: number | null = null;
  canvas.addEventListener("pointerdown", (e) => { drag = e.clientX; canvas.setPointerCapture(e.pointerId); setSpin(false); });
  canvas.addEventListener("pointermove", (e) => {
    if (drag === null) return;
    yaw += (e.clientX - drag) * 0.6;
    drag = e.clientX;
    draw();
  });
  canvas.addEventListener("pointerup", () => (drag = null));
  canvas.addEventListener("pointercancel", () => (drag = null));
  yawIn.addEventListener("input", () => { setSpin(false); yaw = +yawIn.value; draw(); });

  const setSpin = (on: boolean) => {
    spinning = on;
    toggle.setAttribute("aria-pressed", String(on));
    toggle.dataset.on = on ? "1" : "0";
  };
  toggle.addEventListener("click", () => setSpin(!spinning));
  // Turns in 15° steps at 12 fps, like the sprites it makes. Off until asked when motion is reduced.
  let last = 0;
  whileVisible(canvas, (now) => {
    if (!spinning || now - last < 1000 / 12) return;
    last = now;
    yaw += 15;
    draw();
  });
  setSpin(!reduce());
  draw();
}

/* ------------------------------------------------------------------ motion curves */

type Key = { t: number; v: number; mi: number; mo: number };
const hermite = (a: Key, b: Key, t: number) => {
  const h = b.t - a.t, s = (t - a.t) / h, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * a.v + (s3 - 2 * s2 + s) * h * a.mo + (-2 * s3 + 3 * s2) * b.v + (s3 - s2) * h * b.mi;
};
const evalTrack = (keys: Key[], t: number) => {
  if (t <= keys[0].t) return keys[0].v;
  for (let i = 0; i < keys.length - 1; i++) if (t <= keys[i + 1].t) return hermite(keys[i], keys[i + 1], t);
  return keys[keys.length - 1].v;
};

type Preset = { id: string; track: string; unit: string; build: (amp: number) => { keys: Key[]; dur: number; base: number } };
const presets: Record<string, Preset> = {
  jump: {
    id: "jump", track: "y", unit: "px",
    build: (h) => {
      const T = 0.8;
      // A parabola is exactly one Hermite arc per half: ground → apex → ground.
      return { dur: T, base: 0, keys: [{ t: 0, v: 0, mi: 0, mo: (4 * h) / T }, { t: T / 2, v: h, mi: 0, mo: 0 }, { t: T, v: 0, mi: (-4 * h) / T, mo: 0 }] };
    },
  },
  bounce: {
    id: "bounce", track: "y", unit: "px",
    build: (h) => {
      // Dropped from the height, then each bounce keeps a quarter of the energy.
      const keys: Key[] = [];
      let t = 0, ph = h;
      const fall = 0.42;
      keys.push({ t, v: h, mi: 0, mo: 0 });
      t += fall;
      keys.push({ t, v: 0, mi: (-2 * h) / fall, mo: 0 });
      let dur = fall;
      for (let b = 0; b < 3; b++) {
        ph *= 0.5;
        const half = fall * Math.sqrt(ph / h);
        keys[keys.length - 1].mo = (2 * ph) / half;
        t += half;
        keys.push({ t, v: ph, mi: 0, mo: 0 });
        t += half;
        keys.push({ t, v: 0, mi: (-2 * ph) / half, mo: 0 });
        dur = t;
      }
      return { keys, dur, base: 0 };
    },
  },
  pulse: {
    id: "pulse", track: "scale", unit: "%",
    build: (a) => {
      const k = a / 100;
      return { dur: 0.7, base: 1, keys: [{ t: 0, v: 1, mi: 0, mo: 0 }, { t: 0.14, v: 1 + k, mi: 0, mo: 0 }, { t: 0.3, v: 1, mi: 0, mo: 0 }, { t: 0.44, v: 1 + k * 0.5, mi: 0, mo: 0 }, { t: 0.7, v: 1, mi: 0, mo: 0 }] };
    },
  },
};

export function mountMotion(root: HTMLElement) {
  const graph = $<HTMLCanvasElement>(root, "[data-graph]");
  const stage = $<HTMLCanvasElement>(root, "[data-stage]");
  const gctx = graph.getContext("2d")!;
  const sctx = stage.getContext("2d")!;
  graph.width = 640; graph.height = 320;
  stage.width = 320; stage.height = 320;
  const scrub = $<HTMLInputElement>(root, "[data-time]");
  const amp = $<HTMLInputElement>(root, "[data-amp]");
  const ampLabel = $<HTMLElement>(root, "[data-amp-label]");
  const ampOut = $<HTMLElement>(root, "[data-amp-out]");
  const toggle = $<HTMLButtonElement>(root, "[data-play]");
  const labels = ampLabel.dataset;
  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = N;
  const sd = sprite.getContext("2d")!.createImageData(N, N);
  grid.forEach((c, i) => c && sd.data.set([c[0], c[1], c[2], 255], i * 4));
  sprite.getContext("2d")!.putImageData(sd, 0, 0);

  let playing = false;
  let phase = 0;

  const draw = () => {
    const p = presets[val(root, "motion-preset")] ?? presets.jump;
    const a = +amp.value;
    const { keys, dur, base } = p.build(a);
    const t = phase * dur;
    const v = evalTrack(keys, t);

    // Curve editor: grid, curve, keys with their tangent handles, playhead.
    const W = graph.width, Hh = graph.height, pad = 36;
    const lo = Math.min(0, ...keys.map((k) => k.v)), hi = Math.max(...keys.map((k) => k.v)) * 1.12 || 1;
    const lo2 = base === 1 ? 0.9 : lo, hi2 = base === 1 ? Math.max(hi, 1.2) : hi;
    const X = (tt: number) => pad + (tt / dur) * (W - pad * 2);
    const Y = (vv: number) => Hh - pad - ((vv - lo2) / (hi2 - lo2)) * (Hh - pad * 2);
    gctx.fillStyle = "#fbf9f4";
    gctx.fillRect(0, 0, W, Hh);
    gctx.strokeStyle = "rgba(17,17,17,0.14)";
    gctx.lineWidth = 2;
    for (let i = 0; i <= 4; i++) { const yy = pad + ((Hh - pad * 2) * i) / 4; gctx.beginPath(); gctx.moveTo(pad, yy); gctx.lineTo(W - pad, yy); gctx.stroke(); }
    gctx.strokeStyle = "#111";
    gctx.beginPath(); gctx.moveTo(pad, Y(base)); gctx.lineTo(W - pad, Y(base)); gctx.stroke();
    gctx.strokeStyle = "#d7261e";
    gctx.lineWidth = 4;
    gctx.beginPath();
    for (let i = 0; i <= 160; i++) { const tt = (i / 160) * dur; i ? gctx.lineTo(X(tt), Y(evalTrack(keys, tt))) : gctx.moveTo(X(tt), Y(evalTrack(keys, tt))); }
    gctx.stroke();
    gctx.lineWidth = 2;
    for (const k of keys) {
      const hl = 22, tx = (W - pad * 2) / dur, ty = (Hh - pad * 2) / (hi2 - lo2);
      gctx.strokeStyle = "#009fe3";
      for (const m of [k.mi, k.mo]) {
        const len = Math.hypot(tx, m * ty) || 1;
        const dx = (tx / len) * hl, dy = ((m * ty) / len) * hl;
        if (m === k.mi && k.t === keys[0].t) continue;
        if (m === k.mo && k.t === keys[keys.length - 1].t) continue;
        const dir = m === k.mi ? -1 : 1;
        gctx.beginPath(); gctx.moveTo(X(k.t), Y(k.v)); gctx.lineTo(X(k.t) + dir * dx, Y(k.v) - dir * dy); gctx.stroke();
      }
      gctx.fillStyle = "#111";
      gctx.fillRect(X(k.t) - 6, Y(k.v) - 6, 12, 12);
    }
    gctx.strokeStyle = "#111";
    gctx.beginPath(); gctx.moveTo(X(t), pad - 8); gctx.lineTo(X(t), Hh - pad + 8); gctx.stroke();
    gctx.fillStyle = "#ffd400";
    gctx.strokeStyle = "#111";
    gctx.fillRect(X(t) - 7, Y(v) - 7, 14, 14);
    gctx.strokeRect(X(t) - 7, Y(v) - 7, 14, 14);

    // Stage: the pot follows the curve; faint copies mark the path.
    const SW = stage.width, ground = 268, K2 = 4;
    sctx.fillStyle = "#fbf9f4";
    sctx.fillRect(0, 0, SW, stage.height);
    sctx.fillStyle = "#111";
    sctx.fillRect(24, ground, SW - 48, 4);
    crisp(sctx);
    const place = (vv: number, alpha: number) => {
      const s = p.track === "scale" ? vv : 1;
      const yOff = p.track === "y" ? vv * K2 : 0;
      const w = N * K2 * s, h = N * K2 * s;
      sctx.globalAlpha = alpha;
      sctx.drawImage(sprite, SW / 2 - w / 2, ground - h - yOff, w, h);
    };
    if (p.track === "y") for (let i = 0; i < 12; i++) place(evalTrack(keys, (i / 12) * dur), 0.09);
    place(v, 1);
    sctx.globalAlpha = 1;
    ampOut.textContent = p.track === "y" ? `${a} px` : `${a} %`;
    scrub.value = String(Math.round(phase * 1000));
  };

  const setPreset = () => {
    const p = presets[val(root, "motion-preset")];
    amp.min = p.track === "y" ? "8" : "5";
    amp.max = p.track === "y" ? "40" : "60";
    amp.value = p.track === "y" ? "28" : "25";
    ampLabel.textContent = (p.track === "y" ? labels.height : labels.amount) ?? "";
    draw();
  };
  root.querySelectorAll("input[name=motion-preset]").forEach((i) => i.addEventListener("change", setPreset));
  amp.addEventListener("input", draw);
  scrub.addEventListener("input", () => { setPlay(false); phase = +scrub.value / 1000; draw(); });
  const setPlay = (on: boolean) => {
    playing = on;
    toggle.setAttribute("aria-pressed", String(on));
    toggle.dataset.on = on ? "1" : "0";
  };
  toggle.addEventListener("click", () => setPlay(!playing));
  let last = performance.now();
  whileVisible(stage, (now) => {
    const dt = (now - last) / 1000;
    last = now;
    if (!playing) return;
    const p = presets[val(root, "motion-preset")] ?? presets.jump;
    phase = (phase + dt / (p.build(+amp.value).dur + 0.35)) % 1;
    draw();
  });
  setPlay(false);
  setPreset();
}
