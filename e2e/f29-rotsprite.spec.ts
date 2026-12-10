import { test, expect, type App } from "./fixtures";

/** F29: girar con RotSprite. */

const pixels = (app: App) => app.state<string>("s => { const d = s.docs.find((x) => x.id === s.activeId); d.engine.render(d.frame); return Array.from(d.engine.export_png(d.frame, 1, false)).join(); }");
const colors = (app: App) =>
  app.state<string[]>("s => { const d = s.docs.find((x) => x.id === s.activeId); const c = new Set(); for (let y = 0; y < d.meta.height; y++) for (let x = 0; x < d.meta.width; x++) c.add(d.engine.pick(d.frame, x, y)); return [...c].sort(); }");

/** El ejemplo, seleccionado entero y levantado. */
async function lifted(app: App) {
  await app.openSample();
  await app.key("m");
  await app.key("Meta+a");
  await app.drag([4, 4], [5, 4]);
}

async function angle(app: App, deg: number) {
  const f = app.page.getByRole("spinbutton", { name: "Ángulo" });
  await f.fill(String(deg));
  await f.press("Enter");
}

test.describe("F29 Girar con RotSprite", () => {
  test("F29-H1 elegirlo cambia el giro al momento, sin colores nuevos, y se deshace de una vez", async ({ app, page }) => {
    await app.openSample();
    const [start, had] = [await pixels(app), await colors(app)];
    await app.key("m");
    await app.key("Meta+a");
    await app.drag([4, 4], [5, 4]);
    await angle(app, 30);
    const fast = await pixels(app);
    await page.getByRole("radio", { name: "RotSprite" }).click();
    expect(await pixels(app)).not.toBe(fast);
    expect((await colors(app)).every((c) => had.includes(c))).toBe(true);
    await page.getByRole("radio", { name: "Rápido" }).click();
    expect(await pixels(app)).toBe(fast);
    await page.getByRole("radio", { name: "RotSprite" }).click();
    const clean = await pixels(app);
    await page.getByRole("button", { name: /^Aplicar/ }).click();
    expect(await pixels(app)).toBe(clean);
    await app.key("Meta+z");
    expect(await pixels(app)).toBe(start);
  });

  test("F29-E1 se queda elegido, y vale también al girar con el ratón", async ({ app, page }) => {
    await lifted(app);
    await page.getByRole("radio", { name: "RotSprite" }).click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).rotsprite)).toBe(true);
    await angle(app, 20);
    await page.getByRole("button", { name: /^Aplicar/ }).click();
    await app.drag([8, 8], [8, 9]);
    expect(await app.state("s => s.docs[0].meta.floating.rotsprite")).toBe(true);
    await expect(page.getByRole("radio", { name: "RotSprite" })).toHaveAttribute("aria-checked", "true");
  });

  test("F29-E2 en un giro de 90° da lo mismo", async ({ app, page }) => {
    await lifted(app);
    await angle(app, 90);
    const fast = await pixels(app);
    await page.getByRole("radio", { name: "RotSprite" }).click();
    expect(await pixels(app)).toBe(fast);
    expect(await app.axe("S06 girando")).toEqual([]);
  });
});
