/**
 * The sample sprite that ships with SpriteFox (crates/spritefox-core/src/sample.rs):
 * a 16×16 pot with a sprout that sways over four frames, with 2×2 sub-pixel highlights.
 */
export const POT = [
  "....rrrrrrrr....",
  "....RRRRRRRR....",
  ".....rrrrrr.....",
  ".....rRRRRr.....",
  ".....rRRRRr.....",
  "......rrrr......",
  "................",
];

export const SPROUT = [
  "................",
  ".......gg.......",
  "......gGGg......",
  ".....gGggG......",
  "......gGg..gg...",
  ".......g..gGGg..",
  ".......g.gGggg..",
  ".......gg.ggg...",
  "........g.......",
];

export const COLORS: Record<string, string> = {
  g: "#2f7d46",
  G: "#6fcf6a",
  r: "#7a3b22",
  R: "#c4693a",
};

/** Sub-pixel highlights, in pixels (0.5 steps): the pot's rim and the sprout's tip. */
export const POT_SHINE = { color: "#e89a6a", at: [[5, 10.5], [5.5, 10.5], [5, 12]] as [number, number][] };
export const SPROUT_SHINE = { color: "#d9f7c8", at: [7.5, 2] as [number, number] };

/** Horizontal offset of the sprout in each frame; the tag plays them ping-pong at 160 ms. */
export const SWAY = [0, 0, 1, 0];
export const FRAME_MS = 160;
export const POT_TOP = 9;

/** Every filled pixel of one frame: [x, y, color]. */
export function pixels(frame = 0): [number, number, string][] {
  const out: [number, number, string][] = [];
  const add = (rows: string[], top: number, dx: number) =>
    rows.forEach((row, y) => [...row].forEach((c, x) => COLORS[c] && out.push([x + dx, y + top, COLORS[c]])));
  add(POT, POT_TOP, 0);
  add(SPROUT, 0, SWAY[frame]);
  return out;
}
