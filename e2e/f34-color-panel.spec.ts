import { test, expect, type App } from "./fixtures";

const panel = (app: App) => app.page.getByRole("complementary", { name: "Color" });
const swatch = (app: App, i: number) => panel(app).getByRole("button", { name: new RegExp(`^Color ${i},`) });
const fg = (app: App) => app.state<string>("s => s.fg");
const bg = (app: App) => app.state<string>("s => s.bg");
async function set(app: App, name: string, v: string) {
  const f = panel(app).getByRole("spinbutton", { name });
  await f.fill(v);
  await f.press("Enter");
}
const before = (app: App) => panel(app).getByRole("button", { name: /^Color de antes/ });
const update = (app: App) => panel(app).getByRole("button", { name: /^Actualizar el color/ });

test.describe("F34 Panel de color", () => {
  test("F34-H1 «antes» vuelve al último color elegido, no a uno viejo", async ({ app }) => {
    await app.newSprite(8, 8);
    const pal = (await app.meta()).palette;
    await expect(before(app)).toBeHidden();
    await swatch(app, 10).click();
    await expect(before(app)).toBeHidden();
    await set(app, "Luminosidad", "80");
    await before(app).click();
    expect(await fg(app)).toBe(pal[10].slice(0, 7));
    await expect(before(app)).toBeHidden();
    // Otro color de la paleta es otro punto de partida.
    await set(app, "Luminosidad", "80");
    await swatch(app, 20).click();
    await expect(before(app)).toBeHidden();
    // Y pasar a editar el de fondo, también.
    await set(app, "Luminosidad", "10");
    await panel(app).getByRole("button", { name: /^Color de fondo/ }).click();
    await expect(before(app)).toBeHidden();
  });

  test("F34-H2 editando el de fondo, la paleta y + son del de fondo", async ({ app }) => {
    await app.newSprite(8, 8);
    const m = await app.meta();
    const was = await fg(app);
    await panel(app).getByRole("button", { name: /^Color de fondo/ }).click();
    await swatch(app, 12).click();
    expect(await bg(app)).toBe(m.palette[12].slice(0, 7));
    expect(await fg(app)).toBe(was);
    await panel(app).getByLabel("Hex").fill("ff00aa");
    await panel(app).getByLabel("Hex").press("Enter");
    await panel(app).getByRole("button", { name: "Añadir el color de fondo a la paleta" }).click();
    expect((await app.meta()).palette.at(-1)).toBe("#ff00aaff");
  });

  test("F34-H3 retocar un color y actualizarlo en la paleta, y se deshace", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const pal = (await app.meta()).palette;
    await expect(update(app)).toBeDisabled();
    await swatch(app, 10).click();
    await expect(update(app)).toBeDisabled();
    await set(app, "Tono", "300");
    await expect(update(app)).toHaveAccessibleName("Actualizar el color 10 de la paleta con el frontal");
    await update(app).click();
    const now = (await app.meta()).palette;
    expect(now[10]).toBe((await fg(app)) + "ff");
    expect(now).toHaveLength(pal.length);
    await expect(update(app)).toBeDisabled();
    await page.getByRole("img", { name: /lienzo/i }).hover();
    await app.key("Meta+z");
    expect((await app.meta()).palette).toEqual(pal);
  });

  test("F34-H4 [ y ] recorren la paleta", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const pal = (await app.meta()).palette.map((c) => c.slice(0, 7));
    await swatch(app, 0).click();
    await page.getByRole("img", { name: /lienzo/i }).hover();
    await app.key("]");
    await app.key("]");
    expect(await fg(app)).toBe(pal[2]);
    await app.key("[");
    expect(await fg(app)).toBe(pal[1]);
    await app.key("[");
    await app.key("[");
    expect(await fg(app)).toBe(pal.at(-1));
  });

  test("F34-E1 un hex a medias se olvida al elegir otro color", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const pal = (await app.meta()).palette;
    await panel(app).getByLabel("Hex").fill("zz");
    await panel(app).getByLabel("Hex").press("Enter");
    await expect(page.getByText(/6 cifras hexadecimales/)).toBeVisible();
    await swatch(app, 10).click();
    await expect(page.getByText(/6 cifras hexadecimales/)).toBeHidden();
    await expect(panel(app).getByLabel("Hex")).toHaveValue(pal[10].slice(1, 7));
  });

  test("F34-E2 en un gris, la opacidad no pierde el tono", async ({ app }) => {
    await app.newSprite(8, 8);
    await set(app, "Tono", "200");
    await set(app, "Saturación", "0");
    await set(app, "Opacidad", "50");
    await expect(panel(app).getByRole("spinbutton", { name: "Tono" })).toHaveValue("200");
    // Un número fuera de los límites se ajusta, sin avisos.
    await set(app, "Tono", "999");
    await expect(panel(app).getByRole("spinbutton", { name: "Tono" })).toHaveValue("360");
  });

  test("F34-E3 en la ventana más pequeña se ve la paleta entera", async ({ app, page }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await app.openSample();
    await expect(swatch(app, 0)).toBeInViewport({ ratio: 1 });
    await expect(swatch(app, 31)).toBeInViewport({ ratio: 1 });
    expect(await app.axe("S07")).toEqual([]);
  });
});
