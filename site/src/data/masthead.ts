/** 5×7 bitmap letters for the SPRITEFOX masthead, drawn on the pixel grid. */
const GLYPHS: Record<string, string[]> = {
  S: [".###.", "#...#", "#....", ".###.", "....#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  I: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
};

/** The filled cells of a word, one column of space between letters. */
export function bitmap(word: string) {
  const cells: [number, number][] = [];
  [...word].forEach((ch, i) =>
    GLYPHS[ch].forEach((row, y) => [...row].forEach((c, x) => c === "#" && cells.push([i * 6 + x, y]))),
  );
  return { cells, width: word.length * 6 - 1, height: 7 };
}
