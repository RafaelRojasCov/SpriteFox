import { test, expect, type App } from "./fixtures";

/** F32: miniaturas en la timeline. */

const cells = (app: App, v: "Puntos" | "Pequeñas" | "Grandes") => async () => {
  await app.page.getByRole("button", { name: "Miniaturas" }).click();
  await app.page.getByRole("radio", { name: v }).click();
  await app.page.keyboard.press("Escape");
};
const thumb = (app: App, name: RegExp) => app.page.getByRole("gridcell", { name }).locator("canvas");
/** Los colores (sin lo transparente) de una miniatura. */
const inks = (app: App, name: RegExp) =>
  thumb(app, name).evaluate((c: HTMLCanvasElement) => {
    if (!c.dataset.thumb || !c.width) return null;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    const out = new Set<string>();
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]) out.add([...d.slice(i, i + 4)].join());
    return [...out].sort();
  });
const ink = (app: App, fg: string) => app.page.evaluate((c) => (window as any).__spritefox.useApp.setState({ fg: c }), fg);

test.describe("F32 Miniaturas en la timeline", () => {
  test("F32-H1 cada celda enseña su dibujo y se actualiza al pintar", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await ink(app, "#ff0000");
    await app.click(3, 3);
    await app.key("Alt+n");
    await cells(app, "Pequeñas")();
    await expect.poll(() => inks(app, /^Capa 1, frame 1/)).toEqual(["255,0,0,255"]);
    await ink(app, "#0000ff");
    await app.click(8, 8);
    await expect.poll(() => inks(app, /^Capa 1, frame 2/)).toEqual(["0,0,255,255", "255,0,0,255"]);
    expect(await inks(app, /^Capa 1, frame 1/)).toEqual(["255,0,0,255"]);
    await app.key("Meta+z");
    await expect.poll(() => inks(app, /^Capa 1, frame 2/)).toEqual(["255,0,0,255"]);
    expect(await app.axe("S08 con miniaturas")).toEqual([]);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).cells)).toBe("small");
  });

  test("F32-H2 tres tamaños, con las capas a la par de sus celdas", async ({ app, page }) => {
    await app.openSample();
    for (const [v, side] of [["Puntos", 24], ["Pequeñas", 36], ["Grandes", 56]] as const) {
      await cells(app, v)();
      const c = (await page.getByRole("gridcell", { name: /^Maceta, frame 2/ }).boundingBox())!;
      const l = (await page.getByRole("list", { name: "Capas" }).getByRole("listitem").nth(1).boundingBox())!;
      const f = (await page.getByRole("button", { name: /^Frame 2,/ }).boundingBox())!;
      expect([c.width, c.height, l.height, f.width]).toEqual([side, side, side, side]);
      expect([c.y, c.x]).toEqual([l.y, f.x]);
      await expect(thumb(app, /^Maceta, frame 2/)).toHaveCount(v === "Puntos" ? 0 : 1);
    }
  });

  test("F32-E1 elegir celdas, arrastrar frames y capas sigue funcionando", async ({ app, page }) => {
    await app.openSample();
    await cells(app, "Grandes")();
    await page.getByRole("gridcell", { name: /^Maceta, frame 3/ }).click();
    expect(await app.state("s => [s.docs[0].frame, s.docs[0].meta.layers.find((l) => l.id === s.docs[0].layer).name]")).toEqual([2, "Maceta"]);
    // El frame 1 pasa detrás del 3.
    await page.evaluate(() => { const d = (window as any).__spritefox.useApp.getState().docs[0]; for (let i = 0; i < 4; i++) d.engine.frame_set_duration_range(i, i, (i + 1) * 10); });
    const at = async (n: number) => (await page.getByRole("button", { name: new RegExp(`^Frame ${n},`) }).boundingBox())!;
    const [a, b] = [await at(1), await at(3)];
    await page.mouse.move(a.x + 28, a.y + 10);
    await page.mouse.down();
    await page.mouse.move(b.x + 20, b.y + 10, { steps: 4 });
    await page.mouse.move(b.x + 52, b.y + 10, { steps: 4 });
    await page.mouse.up();
    expect((await app.meta()).frames.map((f: { duration_ms: number }) => f.duration_ms)).toEqual([20, 30, 10, 40]);
    // La capa de arriba, debajo de la otra.
    const rows = page.getByRole("list", { name: "Capas" }).getByRole("listitem");
    const [r0, r1] = [(await rows.nth(0).boundingBox())!, (await rows.nth(1).boundingBox())!];
    await page.mouse.move(r0.x + 120, r0.y + 28);
    await page.mouse.down();
    await page.mouse.move(r0.x + 120, r1.y + 20, { steps: 4 });
    await page.mouse.move(r0.x + 120, r1.y + 54, { steps: 4 });
    await page.mouse.up();
    expect((await app.meta()).layers.map((l: { name: string }) => l.name)).toEqual(["Brote", "Maceta"]);
  });

  test("F32-E2 con muchos frames, se pintan al llegar a ellos", async ({ app, page }) => {
    await app.newSprite(64, 32);
    await app.click(3, 3);
    await page.evaluate(() => { const d = (window as any).__spritefox.useApp.getState().docs[0]; for (let i = 0; i < 80; i++) d.engine.frame_add(0, true); });
    await app.key("Alt+n");
    await cells(app, "Pequeñas")();
    await expect.poll(() => inks(app, /^Capa 1, frame 1,/)).not.toBe(null);
    expect(await inks(app, /^Capa 1, frame 80,/)).toBe(null);
    await page.getByRole("gridcell", { name: /^Capa 1, frame 80,/ }).scrollIntoViewIfNeeded();
    await expect.poll(() => inks(app, /^Capa 1, frame 80,/)).not.toBe(null);
    // Apaisada como el lienzo.
    const b = (await thumb(app, /^Capa 1, frame 80,/).boundingBox())!;
    expect([b.width, b.height]).toEqual([30, 15]);
  });

  test("F32-E3 al cambiar de documento, las suyas", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await ink(app, "#ff0000");
    await app.click(1, 1);
    await cells(app, "Pequeñas")();
    await app.newSprite(8, 8);
    await ink(app, "#0000ff");
    await app.click(1, 1);
    await expect.poll(() => inks(app, /^Capa 1, frame 1/)).toEqual(["0,0,255,255"]);
    // Pasando por el inicio, que desmonta la timeline.
    await page.getByRole("tab").nth(0).click();
    await page.getByRole("tab").nth(1).click();
    await expect.poll(() => inks(app, /^Capa 1, frame 1/)).toEqual(["255,0,0,255"]);
  });

  test("F32-E4 también se buscan por su nombre", async ({ app, page }) => {
    await app.openSample();
    await app.key("Meta+k");
    await page.keyboard.type("miniaturas");
    await page.keyboard.press("Enter");
    await expect(thumb(app, /^Brote, frame 1/)).toHaveCount(1);
  });
});
