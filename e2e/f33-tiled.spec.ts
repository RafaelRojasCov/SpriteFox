import { test, expect, FG, type App } from "./fixtures";

/** F33: modo mosaico. */

const NONE = "#00000000";
const on = async (app: App, v: "No" | "Horizontal" | "Vertical" | "Ambos") => {
  await app.page.getByRole("button", { name: "Rejillas" }).click();
  await app.page.getByRole("radiogroup", { name: "Modo mosaico" }).or(app.page.getByRole("group", { name: "Modo mosaico" })).getByRole("radio", { name: v }).click();
  await app.page.keyboard.press("Escape");
};
const row = async (app: App, y: number, w = 8) => {
  let out = "";
  for (let x = 0; x < w; x++) out += (await app.pick(x, y)) === NONE ? "." : "#";
  return out;
};
const green = [0x6f, 0xcf, 0x6a];
/** Sin las rejillas, que tapan los colores del canvas, y lejos de los bordes de la ventana. */
const bare = (app: App) =>
  app.page.evaluate(() => {
    const w = window as any;
    w.__spritefox.useApp.setState((s: any) => ({ grid: { ...s.grid, show: false, pixel: false, sub: false }, docs: s.docs.map((d: any) => ({ ...d, zoom: 16 })) }));
  }).then(() => app.page.waitForTimeout(100));

test.describe("F33 Modo mosaico", () => {
  test("F33-H1 repite el sprite alrededor, y un trazo sigue por el otro borde", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.getByRole("button", { name: "Rejillas" }).click();
    expect(await app.axe("S17 con mosaico")).toEqual([]);
    await page.keyboard.press("Escape");
    await bare(app);
    await on(app, "Ambos");
    await app.drag([6, 3], [9, 3]);
    expect(await row(app, 3)).toBe("##....##");
    await page.mouse.move(5, 5);
    await page.waitForTimeout(100);
    // En el sprite, tal cual; en la copia, más apagado pero verde.
    expect((await app.screenPixel(7, 3)).slice(0, 3)).toEqual(green);
    for (const [x, y] of [[-1, 3], [15, 3], [7, -5], [7, 11], [-1, 11]] as const) {
      const [r, g, b] = await app.screenPixel(x, y);
      expect(g > r && g > b && g > 100 && g < 0xcf, `copia en ${x}, ${y}: ${r} ${g} ${b}`).toBe(true);
    }
    await app.key("Meta+z");
    expect(await row(app, 3)).toBe("........");
    await on(app, "No");
    const [r, g] = await app.screenPixel(-1, 3);
    expect(Math.abs(r - g)).toBeLessThan(6);
  });

  test("F33-H2 se puede pintar, rellenar y copiar el color desde una copia", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await bare(app);
    await on(app, "Ambos");
    await app.click(-2, 9);
    expect(await app.pick(6, 1)).toBe(FG);
    const p = await app.screen(-2, 9);
    await page.mouse.move(p.x, p.y);
    expect(await app.state("s => s.hover")).toEqual({ x: 6, y: 1 });
    // El cuentagotas lee el de verdad, no el apagado de la copia.
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ fg: "#ff0000" }));
    await app.key("i");
    await app.click(-2, 9);
    expect(await app.state("s => s.fg")).toBe(FG.slice(0, 7));
    // Una pared en medio: el relleno da la vuelta por el borde.
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ fg: "#0000ff" }));
    await app.key("b");
    await app.drag([3, 0], [3, 7]);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ fg: "#ff0000" }));
    await app.key("g");
    await app.click(8, 4);
    expect([await app.pick(0, 4), await app.pick(7, 4), await app.pick(3, 4), await app.pick(6, 1)]).toEqual(["#ff0000ff", "#ff0000ff", "#0000ffff", FG]);
  });

  test("F33-E1 cada dirección por separado", async ({ app }) => {
    await app.newSprite(8, 8);
    await bare(app);
    await on(app, "Horizontal");
    await app.drag([6, 6], [9, 9]);
    expect([await row(app, 6), await row(app, 7), await row(app, 0)]).toEqual(["......#.", ".......#", "........"]);
    await app.key("Meta+z");
    await on(app, "Vertical");
    await app.drag([6, 6], [9, 9]);
    expect([await row(app, 6), await row(app, 7), await row(app, 0)]).toEqual(["......#.", ".......#", "........"]);
    await app.click(2, 8);
    expect(await app.pick(2, 0)).toBe(FG);
  });

  test("F33-E2 la varita elige al otro lado; el marco y el degradado, como siempre", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await bare(app);
    await app.drag([3, 0], [3, 7]);
    await on(app, "Ambos");
    await app.key("w");
    await app.click(-1, 4);
    expect(await app.state("s => s.docs[0].meta.selection")).toEqual({ x: 0, y: 0, w: 8, h: 8 });
    expect(await app.state("s => { const e = s.docs[0].engine; const [x, y, w] = e.selection_rect(); return Array.from(e.selection_mask().slice(0, w)).map((v) => (v ? 1 : 0)); }")).toEqual([1, 1, 1, 0, 1, 1, 1, 1]);
    await app.key("Meta+d");
    await app.key("m");
    await app.drag([6, 6], [10, 10]);
    expect(await app.state("s => s.docs[0].meta.selection")).toEqual({ x: 6, y: 6, w: 2, h: 2 });
    await app.key("Meta+d");
    // Pintado solo en el sprite, con la selección quitada.
    await app.key("Shift+g");
    await app.drag([0, 0], [7, 0]);
    await expect(page.getByText(/^Arrastra/)).toHaveCount(0);
    expect(await app.pick(0, 0)).not.toBe(NONE);
  });

  test("F33-E3 formas, simetría y sub-píxeles", async ({ app }) => {
    await app.newSprite(8, 8, { sub: "2×2" });
    await bare(app);
    await on(app, "Ambos");
    await app.key("u");
    await app.drag([6, 6], [9, 9]);
    const at = async (x: number, y: number) => (await app.pick(x * 2, y * 2)) === FG;
    expect([await at(6, 6), await at(1, 1), await at(6, 1), await at(1, 6), await at(0, 0), await at(7, 7)]).toEqual([true, true, true, true, false, false]);
    await app.key("Meta+z");
    await app.page.evaluate(() => (window as any).__spritefox.useApp.setState((s: any) => ({ symmetry: { ...s.symmetry, h: true } })));
    await app.key("b");
    await app.click(-2, 3);
    expect([await at(6, 3), await at(1, 3)]).toEqual([true, true]);
  });

  test("F33-E4 más allá de las copias no pinta, y al exportar sale una sola pieza", async ({ app }) => {
    await app.newSprite(8, 8);
    await bare(app);
    await on(app, "Ambos");
    await app.click(18, 4);
    expect((await app.meta()).undo_label).toBe(null);
    expect(await app.state("s => [s.docs[0].meta.width, s.docs[0].meta.height]")).toEqual([8, 8]);
    expect(await app.state("s => s.docs[0].engine.export_png(0, 1, false)[19]")).toBe(8);
  });

  test("F33-E5 se busca por su nombre", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Meta+k");
    await page.keyboard.type("mosaico");
    await page.keyboard.press("Enter");
    await expect.poll(() => app.state("s => s.tiled")).toBe("both");
  });
});
