import { test, expect, FG, type App } from "./fixtures";

/** F25: ajustar a la rejilla. Las celdas miden 8 px si no se cambian. */

const NONE = "#00000000";
const snap = (app: App) => app.state<boolean>("s => s.grid.snap");
const selection = (app: App) => app.state<number[]>("s => { const r = s.docs[0].meta.selection; return r && [r.x, r.y, r.w, r.h]; }");
const floating = (app: App) => app.state<number[]>("s => { const t = s.docs[0].meta.floating; return t && [t.x, t.y, t.w, t.h]; }");

test.describe("F25 Ajustar a la rejilla", () => {
  test("F25-H1 ⇧S y el interruptor de Rejillas; se recuerda", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await app.key("Shift+s");
    expect(await snap(app)).toBe(true);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).grid.snap)).toBe(true);
    await page.getByRole("button", { name: "Rejillas" }).click();
    const sw = page.getByRole("switch", { name: "Ajustar a las celdas" });
    await expect(sw).toBeChecked();
    expect(await app.axe("S06")).toEqual([]);
    await sw.click();
    expect(await snap(app)).toBe(false);
  });

  test("F25-H2 la selección abarca celdas enteras, en cualquier dirección", async ({ app }) => {
    await app.newSprite(32, 32);
    await app.key("Shift+s");
    await app.key("m");
    await app.drag([10, 10], [17, 12]);
    expect(await selection(app)).toEqual([8, 8, 16, 8]);
    await app.drag([30, 30], [13, 22]);
    expect(await selection(app)).toEqual([8, 16, 24, 16]);
  });

  test("F25-H3 lo seleccionado cae en la rejilla al moverlo y al escalarlo", async ({ app }) => {
    await app.newSprite(32, 32);
    await app.click(3, 3);
    await app.key("m");
    await app.drag([2, 2], [5, 5]);
    expect(await selection(app)).toEqual([2, 2, 4, 4]);
    await app.key("Shift+s");
    await app.drag([4, 4], [12, 13]);
    expect((await floating(app)).slice(0, 2)).toEqual([8, 8]);
    // Manija de abajo a la derecha, hasta (22, 23): a la esquina de celda más cercana.
    await app.drag([11.5, 11.5], [22, 23]);
    expect(await floating(app)).toEqual([8, 8, 16, 16]);
  });

  test("F25-H4 los rectángulos llenan celdas; las líneas van de esquina a esquina", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await app.key("Shift+s");
    await app.key("u");
    await app.drag([20, 20], [10, 11]); // hacia arriba y a la izquierda
    for (const [x, y, c] of [[8, 8, FG], [23, 23, FG], [7, 8, NONE], [24, 23, NONE]] as const) expect(await app.pick(x, y)).toBe(c);
    await app.key("Meta+z");
    await app.click(3, 3); // un clic: la celda
    for (const [x, y, c] of [[0, 0, FG], [7, 7, FG], [8, 8, NONE]] as const) expect(await app.pick(x, y)).toBe(c);
    await app.key("Meta+z");
    await app.key("l");
    await app.drag([2, 2], [13, 14]);
    for (const [x, y, c] of [[0, 0, FG], [16, 16, FG], [17, 17, NONE]] as const) expect(await app.pick(x, y)).toBe(c);
    await expect(page.getByRole("img", { name: /lienzo/i })).toBeVisible();
  });

  test("F25-H5 mover el dibujo lo apoya en la rejilla", async ({ app }) => {
    await app.newSprite(32, 32);
    await app.click(3, 5);
    await app.key("Shift+s");
    await app.key("v");
    await app.drag([3, 5], [9, 14]);
    expect([await app.pick(8, 16), await app.pick(3, 5)]).toEqual([FG, NONE]);
  });

  test("F25-E1 el lápiz sigue libre", async ({ app }) => {
    await app.newSprite(32, 32);
    await app.key("Shift+s");
    await app.click(3, 3);
    expect([await app.pick(3, 3), await app.pick(0, 0)]).toEqual([FG, NONE]);
  });

  test("F25-E2 con sub-píxeles y otra celda", async ({ app, page }) => {
    await app.newSprite(16, 16, { sub: "2×2" });
    await page.evaluate(() => (window as any).__spritefox.useApp.setState((s: any) => ({ grid: { ...s.grid, size: 4, snap: true } })));
    await app.key("m");
    await app.drag([1, 1], [5, 1]);
    expect(await selection(app)).toEqual([0, 0, 16, 8]);
    await app.key("Meta+d");
    await app.key("u");
    await app.click(5, 5);
    for (const [x, y, c] of [[8, 8, FG], [15, 15, FG], [16, 16, NONE], [7, 8, NONE]] as const) expect(await app.pick(x, y)).toBe(c);
  });

  test("F25-E3 «Parar en la celda» usa el tamaño de la rejilla", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState((s: any) => ({ fillStopAtGrid: true, grid: { ...s.grid, size: 4 } })));
    await app.key("g");
    await app.click(5, 5);
    for (const [x, y, c] of [[4, 4, FG], [7, 7, FG], [8, 8, NONE]] as const) expect(await app.pick(x, y)).toBe(c);
  });
});
