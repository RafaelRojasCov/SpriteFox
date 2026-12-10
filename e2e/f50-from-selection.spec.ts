import { test, expect, FG, type App } from "./fixtures";

const NO = "#00000000";
const ORDER = "nuevo sprite desde la selección";
const docs = (app: App) => app.state<any[]>("s => s.docs.map(d => [d.name, d.meta.width, d.meta.height, d.meta.dirty])");
const meta = (app: App) => app.state<any>("s => s.docs.find(d => d.id === s.activeId).meta");
const tab = (app: App, name: string) => app.page.getByRole("tab", { name: new RegExp(name) });
/** El primer sprite, píxel a píxel. */
const original = (app: App) => app.page.evaluate(() => {
  const d = (window as any).__spritefox.useApp.getState().docs[0];
  const { width: w, height: h, frames, undo_label, selection } = d.meta;
  return { undo_label, selection, px: frames.map((_: unknown, f: number) => Array.from({ length: w * h }, (_, i) => d.engine.pick(f, i % w, Math.floor(i / w)))) };
});
const option = (app: App) => app.page.getByRole("option", { name: /^Nuevo sprite desde la selección/ });

test.describe("F50 Nuevo sprite desde la selección", () => {
  test("F50-H1 lo seleccionado, en una pestaña nueva de su tamaño; el original y lo copiado siguen igual", async ({ app }) => {
    await app.newSprite(16, 12);
    await app.drag([3, 4], [6, 4]);
    await app.key("m");
    await app.drag([0, 0], [1, 1]);
    await app.key("Meta+c");
    await app.drag([2, 3], [6, 5]);
    const before = await original(app);
    const clip = await app.state<any>("s => ({ ...s.clipboard, data: [...s.clipboard.data] })");
    await app.command(ORDER);
    expect(await docs(app)).toEqual([["Sin título 1", 16, 12, true], ["Sin título 2", 5, 3, true]]);
    await expect(tab(app, "Sin título 2")).toHaveAttribute("aria-selected", "true");
    expect([await app.pick(0, 1), await app.pick(1, 1), await app.pick(4, 1), await app.pick(1, 0)]).toEqual([NO, FG, FG, NO]);
    expect((await meta(app)).selection).toBeNull();
    await expect(app.page.getByRole("status")).toContainText("Sprite nuevo de 5×3 px");
    expect(await original(app)).toEqual(before);
    expect(await app.state("s => ({ ...s.clipboard, data: [...s.clipboard.data] })")).toEqual(clip);
    // Pintar en el nuevo no pinta en el original.
    await app.key("b");
    await app.click(0, 0);
    expect(await original(app)).toEqual(before);
  });

  test("F50-H2 conserva la subdivisión, el modo de color y la paleta", async ({ app }) => {
    await app.newSprite(8, 8, { sub: "2×2", mode: "Indexado" });
    await app.click(2, 2);
    const color = await app.pick(4, 4);
    await app.page.evaluate(() => {
      const w = (window as any).__spritefox;
      const d = w.useApp.getState().docs[0];
      d.engine.set_palette_entry(0, "#123456ff");
    });
    await app.key("m");
    await app.drag([2, 2], [4, 3]);
    await app.command(ORDER);
    const m = await meta(app);
    const p = await app.state<any>("s => JSON.parse(s.docs[0].engine.meta()).palette");
    expect([m.width, m.height, m.subdivision, m.color_mode]).toEqual([6, 4, 2, "indexed"]);
    expect(m.palette).toEqual(p);
    expect([await app.pick(1, 1), await app.pick(2, 1)]).toEqual([color, NO]);
  });

  test("F50-H3 lo que se ve: las capas visibles, cada una en la suya", async ({ app, page }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    await app.key("Shift+n");
    await app.click(2, 2);
    await app.key("Shift+n");
    await app.drag([1, 1], [4, 1]);
    const names = (await meta(app)).layers.map((l: any) => l.name);
    expect(names).toHaveLength(3);
    await page.getByRole("button", { name: `Ocultar ${names[2]}` }).click();
    await app.key("m");
    await app.drag([1, 1], [3, 3]);
    await app.command(ORDER);
    expect((await meta(app)).layers.map((l: any) => l.name)).toEqual(names.slice(0, 2));
    expect([await app.pick(1, 1), await app.pick(0, 0)]).toEqual([FG, "#ffffffff"]);
  });

  test("F50-H4 con frames elegidos, una animación de esos frames", async ({ app, page }) => {
    await app.newSprite(8, 8);
    for (const x of [1, 2, 3]) {
      if (x > 1) await app.key("Alt+Shift+n");
      await app.click(x, 1);
    }
    await app.setDurations(250);
    await app.key("m");
    await app.drag([1, 1], [3, 2]);
    await app.command(ORDER);
    // Sin elegirlos, solo el que se ve.
    expect((await meta(app)).frames).toEqual([{ duration_ms: 250 }]);
    expect([await app.pick(1, 0), await app.pick(2, 0)]).toEqual([NO, FG]);
    await tab(app, "Sin título 1").click();
    const frame = (n: number) => page.getByRole("button", { name: new RegExp(`^Frame ${n},`) });
    await frame(2).click();
    await frame(3).click({ modifiers: ["Shift"] });
    await app.command(ORDER);
    expect((await meta(app)).frames).toEqual([{ duration_ms: 250 }, { duration_ms: 250 }]);
    expect([await app.pick(1, 0, 0), await app.pick(2, 0, 0), await app.pick(2, 0, 1)]).toEqual([FG, NO, FG]);
    await expect(page.getByRole("status")).toContainText("2 frames");
  });

  test("F50-E1 selección irregular: lo de fuera queda transparente", async ({ app }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    await app.key("m");
    await app.drag([1, 1], [3, 3]);
    await app.drag([1, 1], [2, 2], ["Alt"]);
    await app.command(ORDER);
    expect(await docs(app)).toHaveLength(2);
    expect([await app.pick(0, 0), await app.pick(1, 1), await app.pick(2, 0), await app.pick(0, 2)]).toEqual([NO, NO, "#ffffffff", "#ffffffff"]);
    expect((await app.meta()).layers).toMatchObject([{ is_background: false }]);
  });

  test("F50-E2 a media transformación: lo que se ve, y el original se queda como estaba en pantalla", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.drag([1, 1], [3, 1]);
    await app.key("m");
    await app.drag([1, 1], [3, 2]);
    // Lo arrastra hasta que un trozo se sale por la derecha.
    await app.drag([2, 1], [7, 4]);
    expect((await meta(app)).floating).toBeTruthy();
    await app.command(ORDER);
    expect((await docs(app)).at(-1)).toEqual(["Sin título 2", 2, 2, true]);
    expect([await app.pick(0, 0), await app.pick(1, 0), await app.pick(0, 1)]).toEqual([FG, FG, NO]);
    const o = await original(app);
    expect([o.px[0][4 * 8 + 6], o.px[0][1 * 8 + 1], o.undo_label]).toEqual([FG, NO, "mover selección"]);
    await tab(app, "Sin título 1").click();
    await app.key("Meta+z");
    expect((await original(app)).px[0][1 * 8 + 1]).toBe(FG);
  });

  test("F50-E3 sub-píxeles sueltos: píxeles enteros, y cada sub-píxel en su sitio", async ({ app, page }) => {
    await app.newSprite(8, 8, { sub: "2×2" });
    await app.click(2, 2);
    await app.key("m");
    await page.getByRole("radio", { name: "Sub-píxel" }).click();
    // Sub-píxeles (5, 4) a (6, 5): la mitad derecha del píxel (2, 2) y la izquierda del (3, 2).
    await app.drag([2.25, 1.75], [2.75, 2.25]);
    expect((await meta(app)).selection).toEqual({ x: 5, y: 4, w: 2, h: 2 });
    await app.command(ORDER);
    expect((await docs(app)).at(-1)).toEqual(["Sin título 2", 4, 2, true]);
    expect([await app.pick(0, 0), await app.pick(1, 0), await app.pick(2, 0)]).toEqual([NO, FG, NO]);
  });

  test("F50-E4 se guarda y se vuelve a abrir", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("m");
    await app.drag([1, 1], [2, 3]);
    await app.command(ORDER);
    const again = await page.evaluate(() => {
      const w = (window as any).__spritefox;
      const s = w.useApp.getState();
      const e = w.Engine.open(s.docs[1].engine.backup(), 3);
      const m = JSON.parse(e.meta());
      return [m.width, m.height, e.pick(0, 0, 0)];
    });
    expect(again).toEqual([2, 3, FG]);
  });

  test("F50-N1 sin selección, sale desactivada y dice qué falta", async ({ app, page }) => {
    const enabled = () => page.evaluate(() => (window as any).__spritefox.commands.find((c: any) => c.id === "file.newFromSelection").enabled());
    expect(await enabled()).toBe(false);
    await app.newSprite(8, 8);
    expect(await enabled()).toBe(false);
    await app.key("Meta+k");
    await page.keyboard.type(ORDER);
    await expect(option(app)).toHaveAttribute("aria-disabled", "true");
    await expect(option(app)).toContainText("Selecciona antes");
    expect(await app.axe("búsqueda")).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status")).toContainText("Nuevo sprite desde la selección: selecciona antes");
    expect(await docs(app)).toHaveLength(1);
    await app.key("m");
    await app.drag([1, 1], [2, 2]);
    expect(await enabled()).toBe(true);
    await app.key("Meta+k");
    await page.keyboard.type("new sprite from selection");
    await expect(page.getByRole("option").first()).toContainText("Nuevo sprite desde la selección");
    await expect(option(app)).not.toHaveAttribute("aria-disabled", "true");
  });

  test("F50-N2 con todo oculto, lo dice y no abre nada", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("m");
    await app.drag([1, 1], [2, 2]);
    await page.getByRole("button", { name: "Ocultar Capa 1" }).click();
    await app.command(ORDER);
    await expect(page.getByRole("status")).toContainText("No hay ninguna capa visible");
    expect(await docs(app)).toHaveLength(1);
  });
});
