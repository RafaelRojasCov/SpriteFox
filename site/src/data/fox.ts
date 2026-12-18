/**
 * The cover star: an original 16×16 pixel-art fox drawn for the site, sitting
 * with its tail up. Eye glints are 2×2 sub-pixels, like SpriteFox's fine detail.
 */
export const FOX = [
  ".k.........k....",
  ".kO.......Ok....",
  ".ooO.....Ooo....",
  ".ooooooooooo....",
  ".ooKoooooKoo....",
  ".wwwooooowww....",
  "..wwwwkwwww.....",
  "...wwwwwww......",
  "...oowwwoo...ww.",
  "..ooowwwooo.owww",
  "..ooowwwooo.oooo",
  "..ooowwwoooooooO",
  "..ooowwwoooooOO.",
  "..OoooooooOO....",
  "...kkk...kkk....",
  "................",
];

export const FOX_COLORS: Record<string, string> = {
  o: "#e8742a",
  O: "#b84f1a",
  w: "#f6ead8",
  k: "#2a1a14",
  K: "#2a1a14",
};

/** Eye glints, in pixels (0.5 steps). */
export const FOX_GLINTS: [number, number][] = [[3, 4], [9, 4]];
export const GLINT = "#ffffff";

export type Part = "ears" | "head" | "body" | "tail" | "paws";

/** Which part of the fox a pixel belongs to: it sets the voxel depth and what moves. */
export function part(x: number, y: number): Part {
  if (y <= 2) return "ears";
  if (y <= 7) return "head";
  if (y === 14) return "paws";
  if (y <= 12 && x >= 11) return "tail";
  return "body";
}

/** Every filled pixel: [x, y, color, part]. */
export function foxPixels(): [number, number, string, Part][] {
  const out: [number, number, string, Part][] = [];
  FOX.forEach((row, y) =>
    [...row].forEach((c, x) => FOX_COLORS[c] && out.push([x, y, FOX_COLORS[c], part(x, y)])),
  );
  return out;
}
