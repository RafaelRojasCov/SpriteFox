import { test, expect, type App } from "./fixtures";

/** F31: opacidad de cel (S15). */

const cell = (app: App, name: RegExp) => app.page.getByRole("gridcell", { name });
const dialog = (app: App) => app.page.getByRole("dialog");
const alpha = async (app: App, frame: number) => parseInt((await app.pick(1, 1, frame)).slice(7), 16);

async function apply(app: App, value: number) {
  const f = dialog(app).getByRole("spinbutton", { name: "Opacidad" });
  await f.fill(String(value));
  await f.press("Tab");
  await dialog(app).getByRole("button", { name: "Aplicar" }).click();
  await expect(dialog(app)).toHaveCount(0);
}

/** Un sprite con algo dibujado y tres frames iguales. */
async function three(app: App) {
  await app.newSprite(8, 8);
  await app.click(1, 1);
  await app.key("Alt+n");
  await app.key("Alt+n");
}

test.describe("F31 Opacidad de cel", () => {
  test("F31-H1 doble clic en un cel cambia solo su opacidad, y se deshace", async ({ app }) => {
    await three(app);
    await cell(app, /^Capa 1, frame 2/).dblclick();
    await expect(dialog(app).getByRole("heading", { name: "Propiedades del cel" })).toBeVisible();
    await expect(dialog(app).getByText("Capa 1, frame 2", { exact: true })).toBeVisible();
    expect(await app.axe("S15")).toEqual([]);
    await apply(app, 128);
    expect([await alpha(app, 0), await alpha(app, 1), await alpha(app, 2)]).toEqual([255, 128, 255]);
    await expect(cell(app, /^Capa 1, frame 2, .*opacidad 50 %$/)).toBeVisible();
    await app.key("Meta+z");
    expect(await alpha(app, 1)).toBe(255);
    await expect(cell(app, /opacidad/)).toHaveCount(0);
  });

  test("F31-H2 a varios a la vez, con el menú", async ({ app, page }) => {
    await three(app);
    await page.getByRole("button", { name: /^Frame 1,/ }).click();
    await page.getByRole("button", { name: /^Frame 2,/ }).click({ modifiers: ["Shift"] });
    await cell(app, /^Capa 1, frame 2/).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Opacidad de los cels…" }).click();
    await expect(dialog(app).getByRole("heading", { name: "Propiedades de 2 cels" })).toBeVisible();
    await apply(app, 51);
    expect([await alpha(app, 0), await alpha(app, 1), await alpha(app, 2)]).toEqual([51, 51, 255]);
    await app.key("Meta+z");
    expect([await alpha(app, 0), await alpha(app, 1)]).toEqual([255, 255]);
  });

  test("F31-E1 los vinculados comparten dibujo pero no opacidad", async ({ app, page }) => {
    await three(app);
    await page.getByRole("button", { name: /^Frame 1,/ }).click();
    await page.getByRole("button", { name: /^Frame 3,/ }).click({ modifiers: ["Shift"] });
    await page.getByRole("button", { name: /^Frame 2,/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Vincular los cels de estos frames" }).click();
    await cell(app, /^Capa 1, frame 3, vinculado/).dblclick();
    await apply(app, 100);
    expect([await alpha(app, 0), await alpha(app, 1), await alpha(app, 2)]).toEqual([255, 255, 100]);
    await expect(cell(app, /^Capa 1, frame 3, vinculado, opacidad 39 %$/)).toBeVisible();
  });

  test("F31-E2 se suma a la de la capa, y sobrevive a duplicar el frame", async ({ app }) => {
    await three(app);
    await app.page.evaluate(() => { const d = (window as any).__spritefox.useApp.getState().docs[0]; d.engine.layer_set(d.layer, JSON.stringify({ opacity: 128 })); });
    await cell(app, /^Capa 1, frame 3/).dblclick();
    await apply(app, 128);
    expect(await alpha(app, 2)).toBe(64);
    await app.key("Alt+n");
    expect(await alpha(app, 3)).toBe(64);
  });

  test("F31-E3 Cancelar no cambia nada", async ({ app }) => {
    await three(app);
    await cell(app, /^Capa 1, frame 1/).dblclick();
    await dialog(app).getByRole("spinbutton", { name: "Opacidad" }).fill("10");
    await dialog(app).getByRole("button", { name: "Cancelar" }).click();
    expect(await alpha(app, 0)).toBe(255);
  });

  test("F31-N1 un cel vacío o el fondo no tienen", async ({ app, page }) => {
    const run = (text: string) => page.evaluate((t) => (window as any).__spritefox.useApp.setState({ status: t }), text);
    const ask = async () => {
      await app.key("Meta+k");
      await page.keyboard.type("propiedades del cel");
      await page.keyboard.press("Enter");
    };
    await app.newSprite(8, 8);
    await run("");
    await ask();
    await expect.poll(() => app.state("s => s.status")).toMatch(/^Aquí no hay nada dibujado/);
    await cell(app, /^Capa 1, frame 1, vacío/).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Opacidad del cel…" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await app.click(1, 1);
    await page.evaluate(() => { const d = (window as any).__spritefox.useApp.getState().docs[0]; d.engine.layer_to_background(d.layer, "#ffffffff"); });
    await app.click(2, 2);
    await ask();
    await expect.poll(() => app.state("s => s.status")).toBe("El fondo siempre es opaco");
    await expect(dialog(app)).toHaveCount(0);
  });
});
