import { test, expect, type App } from "./fixtures";

/** El lienzo, fila a fila: # pintado, . transparente. */
const rows = (app: App, n = 8) =>
  app.page.evaluate((n) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (d.engine.pick(d.frame, x, y).endsWith("00") ? "." : "#")).join(""));
  }, n);
const EMPTY = "........";
/** Traza una línea que pasa por esos píxeles, sin soltar hasta el último. */
async function trace(app: App, pts: [number, number][]) {
  const m = app.page.mouse;
  for (const [i, p] of pts.entries()) {
    const s = await app.screen(...p);
    await m.move(s.x, s.y, { steps: 6 });
    if (!i) await m.down();
  }
  await m.up();
  await app.page.waitForTimeout(60);
}
/** Clics sueltos, sin que dos seguidos parezcan un doble clic. */
async function corners(app: App, pts: [number, number][]) {
  for (const p of pts) await app.click(...p);
}
const undoLabel = async (app: App) => (await app.meta()).undo_label;
const TRIANGLE = [EMPTY, ".#####..", ".####...", ".###....", ".##.....", ".#......", EMPTY, EMPTY];

test.describe("F38 Contorno y polígono", () => {
  test("F38-H1 contorno: se dibuja a mano, se cierra y se rellena en un paso de deshacer", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("d");
    await expect(page.getByRole("button", { name: "Contorno" })).toHaveAttribute("aria-current", "true");
    expect(await app.axe("contorno")).toEqual([]);
    await trace(app, [[2, 1], [5, 1], [5, 4], [2, 4]]);
    expect(await rows(app)).toEqual([EMPTY, "..####..", "..####..", "..####..", "..####..", EMPTY, EMPTY, EMPTY]);
    expect(await undoLabel(app)).toBe("contorno");
    await app.key("Meta+z");
    expect(await rows(app)).toEqual(Array(8).fill(EMPTY));
  });

  test("F38-H2 polígono: una esquina por clic, y clic en la primera lo cierra", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+d");
    await expect(page.getByRole("button", { name: "Polígono" })).toHaveAttribute("aria-current", "true");
    await corners(app, [[1, 1], [5, 1], [1, 5]]);
    // A medias no hay nada pintado de verdad.
    expect([await undoLabel(app), (await app.meta()).dirty]).toEqual([null, false]);
    await app.click(1, 1);
    expect(await rows(app)).toEqual(TRIANGLE);
    expect(await undoLabel(app)).toBe("polígono");
    await app.key("Meta+z");
    expect(await rows(app)).toEqual(Array(8).fill(EMPTY));
  });

  test("F38-H3 Intro, el doble clic y el clic derecho también lo cierran", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+d");
    for (const end of ["intro", "doble", "derecho"]) {
      await corners(app, [[1, 1], [5, 1]]);
      const s = await app.screen(1, 5);
      if (end === "doble") await page.mouse.dblclick(s.x, s.y);
      else await page.mouse.click(s.x, s.y);
      if (end === "intro") await page.keyboard.press("Enter");
      if (end === "derecho") await page.mouse.click(s.x + 40, s.y, { button: "right" });
      expect(await rows(app), end).toEqual(TRIANGLE);
      expect(await app.state("s => s.playing")).toBe(false);
      await app.key("Meta+z");
    }
  });

  test("F38-H4 sin Relleno, solo el borde", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+d");
    await page.getByRole("checkbox", { name: "Relleno" }).click();
    await corners(app, [[1, 1], [4, 1], [4, 4], [1, 4]]);
    await app.key("Enter");
    expect((await rows(app)).slice(1, 5)).toEqual([".####...", ".#..#...", ".#..#...", ".####..."]);
  });

  test("F38-E1 se ve antes de cerrarlo, y Esc lo deja sin rastro", async ({ app }) => {
    await app.newSprite(8, 8);
    const before = await app.screenPixel(2, 2);
    await app.key("Shift+d");
    await corners(app, [[1, 1], [6, 1], [1, 6]]);
    await expect.poll(() => app.screenPixel(2, 2)).not.toEqual(before);
    await app.key("Escape");
    await expect.poll(() => app.screenPixel(2, 2)).toEqual(before);
    expect([await undoLabel(app), (await app.meta()).dirty]).toEqual([null, false]);
    // Y se puede empezar otro.
    await corners(app, [[1, 1], [5, 1], [1, 5], [1, 1]]);
    expect(await rows(app)).toEqual(TRIANGLE);
  });

  test("F38-E2 ⌫ y ⌘Z quitan la última esquina, sin deshacer lo de antes", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(7, 7);
    await app.key("Shift+d");
    await corners(app, [[1, 1], [5, 1], [6, 6], [3, 7]]);
    await app.key("Backspace");
    await app.key("Meta+z");
    await app.click(1, 5);
    await app.key("Enter");
    expect(await rows(app)).toEqual([...TRIANGLE.slice(0, 7), ".......#"]);
  });

  test("F38-E3 ⇧ lo lleva a ángulos de 45°, y una línea también se puede arrastrar", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+d");
    await trace(app, [[1, 1], [5, 1]]);
    const s = await app.screen(4, 6);
    await page.keyboard.down("Shift");
    await page.mouse.click(s.x, s.y);
    await page.keyboard.up("Shift");
    await app.key("Enter");
    // Desde (5, 1) hacia (4, 6): recto hacia abajo.
    expect((await rows(app)).slice(1, 7).map((r) => r[5])).toEqual(Array(6).fill("#"));
  });

  test("F38-E4 cambiar de herramienta, de frame o de capa a medias lo deja", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+d");
    await corners(app, [[1, 1], [5, 1], [1, 5]]);
    await app.key("b");
    await app.key("Shift+d");
    await app.key("Enter");
    expect(await rows(app)).toEqual(Array(8).fill(EMPTY));
    await corners(app, [[1, 1], [5, 1], [1, 5]]);
    await app.key("Shift+n");
    await app.page.waitForTimeout(80);
    await corners(app, [[6, 6], [7, 6]]);
    await app.key("Enter");
    expect((await rows(app)).slice(0, 7)).toEqual([...Array(6).fill(EMPTY), "......##"]);
  });

  test("F38-E5 por píxel llena bloques; por sub-píxel, el detalle", async ({ app }) => {
    await app.newSprite(8, 8, { sub: "2×2" });
    await app.key("Shift+d");
    await corners(app, [[1, 1], [3, 1]]);
    await app.key("Enter");
    expect((await rows(app)).slice(1, 5)).toEqual([EMPTY, "..######", "..######", EMPTY]);
    await app.key("Meta+z");
    await app.key("s");
    await corners(app, [[1, 1], [3, 1]]);
    await app.key("Enter");
    expect((await rows(app)).slice(1, 4)).toEqual([EMPTY, EMPTY, "...#####"]);
  });

  test("F38-E6 con la simetría y dentro de lo seleccionado", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState((s: any) => ({ symmetry: { ...s.symmetry, h: true } })));
    await app.key("d");
    await trace(app, [[0, 0], [2, 0], [2, 1], [0, 1]]);
    expect((await rows(app)).slice(0, 3)).toEqual(["###..###", "###..###", EMPTY]);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState((s: any) => ({ symmetry: { ...s.symmetry, h: false } })));
    await app.key("m");
    await app.drag([2, 4], [4, 5]);
    await app.key("Shift+d");
    await corners(app, [[0, 3], [7, 3], [7, 7], [0, 7]]);
    await app.key("Enter");
    expect((await rows(app)).slice(3)).toEqual([EMPTY, "..###...", "..###...", EMPTY, EMPTY]);
  });

  test("F38-E7 mover la vista o acercarla no lo pierde", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+d");
    await corners(app, [[1, 1], [5, 1]]);
    await app.key("Meta+-");
    await page.mouse.wheel(0, 30);
    await page.waitForTimeout(80);
    await app.click(1, 5);
    await app.key("Enter");
    expect(await rows(app)).toEqual(TRIANGLE);
  });

  test("F38-N1 en una capa bloqueada lo dice y no empieza", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.getByRole("button", { name: /^Bloquear/ }).first().click();
    await app.key("Shift+d");
    await app.click(1, 1);
    await expect(page.getByText(/bloqueada/).first()).toBeVisible();
    await corners(app, [[5, 1], [1, 5]]);
    await app.key("Enter");
    expect(await rows(app)).toEqual(Array(8).fill(EMPTY));
  });

  test("F38-N2 con una sola esquina no pinta nada", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+d");
    await app.click(3, 3);
    await app.key("Enter");
    expect([await rows(app), await undoLabel(app)]).toEqual([Array(8).fill(EMPTY), null]);
    expect(await app.state("s => s.playing")).toBe(false);
  });
});
