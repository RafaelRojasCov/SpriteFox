/**
 * The playable article: a 4×2 tile layer where painting one cell repeats live in
 * all of them, as is or mirrored, like SpriteFox's automatic tileset.
 */
const N = 12;
const COLS = 4;
const ROWS = 2;
const K = 16; // canvas pixels per sprite pixel

type Mode = "none" | "x" | "xy";

// A 12×12 motif drawn with the sample sprite's colours; mirrored it makes a pattern.
const MOTIF = [
  "............",
  "..gg........",
  ".gGGg.......",
  ".gGGGg......",
  "..gGGg...rr.",
  "...gg...rYYr",
  "....g...rYYr",
  "....g....rr.",
  ".....g...g..",
  ".....gg.gg..",
  "......ggg...",
  ".......g....",
];
const MOTIF_COLORS: Record<string, string> = { g: "#2f7d46", G: "#6fcf6a", r: "#d7261e", Y: "#ffd400" };

export function mountTiles(root: HTMLElement) {
  const canvas = root.querySelector("canvas")!;
  const ctx = canvas.getContext("2d")!;
  canvas.width = COLS * N * K;
  canvas.height = ROWS * N * K;
  const tile: (string | null)[] = Array(N * N).fill(null);
  let mode: Mode = "none";
  let color: string | null = "#111111";
  let playing = 0;

  const flips = (cx: number, cy: number) => ({
    fx: (mode === "x" || mode === "xy") && cx % 2 === 1,
    fy: mode === "xy" && cy % 2 === 1,
  });

  const draw = () => {
    ctx.fillStyle = "#fbf9f4";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let cy = 0; cy < ROWS; cy++) {
      for (let cx = 0; cx < COLS; cx++) {
        const { fx, fy } = flips(cx, cy);
        for (let sy = 0; sy < N; sy++) {
          for (let sx = 0; sx < N; sx++) {
            const c = tile[sy * N + sx];
            if (!c) continue;
            const lx = fx ? N - 1 - sx : sx;
            const ly = fy ? N - 1 - sy : sy;
            ctx.fillStyle = c;
            ctx.fillRect((cx * N + lx) * K, (cy * N + ly) * K, K, K);
          }
        }
      }
    }
    // Pixel grid, then the cell borders on top.
    ctx.fillStyle = "rgba(17,17,17,0.08)";
    for (let x = 1; x < COLS * N; x++) ctx.fillRect(x * K, 0, 1, canvas.height);
    for (let y = 1; y < ROWS * N; y++) ctx.fillRect(0, y * K, canvas.width, 1);
    ctx.fillStyle = "#009fe3";
    for (let x = 1; x < COLS; x++) ctx.fillRect(x * N * K - 2, 0, 4, canvas.height);
    for (let y = 1; y < ROWS; y++) ctx.fillRect(0, y * N * K - 2, canvas.width, 4);
  };

  const paint = (gx: number, gy: number) => {
    if (gx < 0 || gy < 0 || gx >= COLS * N || gy >= ROWS * N) return;
    const cx = Math.floor(gx / N);
    const cy = Math.floor(gy / N);
    const { fx, fy } = flips(cx, cy);
    const lx = gx % N;
    const ly = gy % N;
    tile[(fy ? N - 1 - ly : ly) * N + (fx ? N - 1 - lx : lx)] = color;
  };

  const at = (e: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [Math.floor(((e.clientX - r.left) / r.width) * COLS * N), Math.floor(((e.clientY - r.top) / r.height) * ROWS * N)];
  };

  let last: [number, number] | null = null;
  canvas.addEventListener("pointerdown", (e) => {
    stop();
    canvas.setPointerCapture(e.pointerId);
    last = at(e);
    paint(...last);
    draw();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!last) return;
    const to = at(e);
    // Every pixel between the last point and this one, so fast strokes stay continuous.
    const steps = Math.max(Math.abs(to[0] - last[0]), Math.abs(to[1] - last[1]), 1);
    for (let i = 1; i <= steps; i++) {
      paint(Math.round(last[0] + ((to[0] - last[0]) * i) / steps), Math.round(last[1] + ((to[1] - last[1]) * i) / steps));
    }
    last = to;
    draw();
  });
  const end = () => (last = null);
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);

  const stop = () => {
    clearTimeout(playing);
    playing = 0;
  };

  root.querySelectorAll<HTMLInputElement>("input[name=tiles-mode]").forEach((input) =>
    input.addEventListener("change", () => {
      mode = input.value as Mode;
      draw();
    }),
  );
  root.querySelectorAll<HTMLInputElement>("input[name=tiles-color]").forEach((input) =>
    input.addEventListener("change", () => (color = input.value === "erase" ? null : input.value)),
  );
  root.querySelector("[data-clear]")!.addEventListener("click", () => {
    stop();
    tile.fill(null);
    draw();
  });
  root.querySelector("[data-sample]")!.addEventListener("click", () => {
    stop();
    tile.fill(null);
    const dots: [number, string][] = [];
    MOTIF.forEach((row, y) => [...row].forEach((ch, x) => MOTIF_COLORS[ch] && dots.push([y * N + x, MOTIF_COLORS[ch]])));
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const [i, c] of dots) tile[i] = c;
      draw();
      return;
    }
    // Pixel by pixel at 24 per second: the repetition is the point.
    let i = 0;
    const next = () => {
      const [k, c] = dots[i++];
      tile[k] = c;
      draw();
      if (i < dots.length) playing = window.setTimeout(next, 1000 / 24);
    };
    next();
  });
  draw();
}
