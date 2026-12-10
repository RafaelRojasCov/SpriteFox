import { test, expect, FG, type App } from "./fixtures";

/** F30: pinceles guardados y pincel con lo seleccionado. */

const NONE = "#00000000";
const RED = "#ff0000ff";
const BLUE = "#0000ffff";
const open = (app: App) => app.page.getByRole("button", { name: /^Tipo de pincel/ }).click();
const popover = (app: App) => app.page.getByRole("dialog", { name: "Tipo de pincel" });
const saved = (app: App) => popover(app).getByRole("group", { name: "Pinceles guardados" }).getByRole("button");
const color = (app: App, fg: string) => app.page.evaluate((c) => (window as any).__spritefox.useApp.setState({ fg: c }), fg);
const says = (app: App) => app.state<string | null>("s => s.status");

async function resize(app: App, n: number) {
  const f = popover(app).getByRole("spinbutton", { name: "Tamaño" });
  await f.fill(String(n));
  await f.press("Enter");
}

/** Rojo en (1, 1) y azul en (2, 1), hechos pincel de 2×2 con ⌘B. */
async function twoTone(app: App, sub?: "2×2") {
  await app.newSprite(16, 16, sub ? { sub } : {});
  await color(app, "#ff0000");
  await app.click(1, 1);
  await color(app, "#0000ff");
  await app.click(2, 1);
  await app.key("m");
  await app.drag([1, 1], [2, 2]);
  await app.key("Meta+b");
}

test.describe("F30 Pinceles guardados", () => {
  test("F30-H1 guardar un pincel y volver a él", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await open(app);
    await expect(popover(app).getByText(/^Guarda aquí los que más uses/)).toBeVisible();
    await popover(app).getByRole("radio", { name: "Redondo" }).click();
    await resize(app, 5);
    await popover(app).getByRole("button", { name: "Guardar este" }).click();
    await popover(app).getByRole("radio", { name: "Línea" }).click();
    await popover(app).getByRole("button", { name: "Guardar este" }).click();
    await expect(saved(app)).toHaveCount(2);
    expect(await app.axe("S12 con guardados")).toEqual([]);
    await popover(app).getByRole("radio", { name: "Cuadrado" }).click();
    await resize(app, 1);
    await popover(app).getByRole("button", { name: "Redondo de 5" }).click();
    await expect(popover(app).getByRole("button", { name: "Redondo de 5" })).toHaveAttribute("aria-pressed", "true");
    expect(await app.state("s => [s.brushShape, s.brushSize]")).toEqual(["circle", 5]);
    await page.keyboard.press("Escape");
    await app.click(8, 8);
    expect([await app.pick(6, 8), await app.pick(6, 6)]).toEqual([FG, NONE]);
  });

  test("F30-H2 ⌘B hace un pincel con lo seleccionado, y pinta con sus colores", async ({ app }) => {
    await twoTone(app);
    expect(await app.state("s => [s.tool, s.docs[0].meta.selection]")).toEqual(["pencil", null]);
    expect(await says(app)).toBe("Pincel: dibujo de 2×2");
    await app.click(8, 8);
    expect([await app.pick(8, 8), await app.pick(9, 8), await app.pick(8, 9)]).toEqual([RED, BLUE, NONE]);
    await app.key("Meta+z");
    expect(await app.pick(8, 8)).toBe(NONE);
  });

  test("F30-E1 siguen ahí al volver a abrir SpriteFox", async ({ app, page }) => {
    await twoTone(app);
    await open(app);
    await popover(app).getByRole("button", { name: "Guardar este" }).click();
    const kept = await page.evaluate(() => localStorage.getItem("spritefox.brushes"));
    await page.addInitScript((v) => localStorage.setItem("spritefox.brushes", v!), kept);
    await page.reload();
    await page.waitForFunction(() => "__spritefox" in window);
    await app.newSprite(8, 8);
    await open(app);
    await popover(app).getByRole("button", { name: "Dibujo de 2×2" }).click();
    await page.keyboard.press("Escape");
    await app.click(4, 4);
    expect([await app.pick(4, 4), await app.pick(5, 4)]).toEqual([RED, BLUE]);
  });

  test("F30-E2 quitar uno guardado", async ({ app }) => {
    await app.newSprite(8, 8);
    await open(app);
    await popover(app).getByRole("button", { name: "Guardar este" }).click();
    await expect(saved(app)).toHaveCount(1);
    await popover(app).getByRole("button", { name: "Quitar este" }).click();
    await expect(saved(app)).toHaveCount(0);
    expect(await app.page.evaluate(() => localStorage.getItem("spritefox.brushes"))).toBe("[]");
  });

  test("F30-E3 elegir una forma deja el dibujo; las formas geométricas no lo usan", async ({ app, page }) => {
    await twoTone(app);
    await app.key("+");
    expect(await says(app)).toBe("Un pincel con dibujo no cambia de tamaño");
    await app.key("l");
    await app.drag([4, 10], [6, 10]);
    expect([await app.pick(4, 10), await app.pick(6, 10)]).toEqual([BLUE, BLUE]);
    await app.key("b");
    await open(app);
    await popover(app).getByRole("radio", { name: "Cuadrado" }).click();
    await page.keyboard.press("Escape");
    await color(app, "#ff0000");
    await app.click(12, 12);
    expect([await app.pick(12, 12), await app.pick(13, 12)]).toEqual([RED, NONE]);
  });

  test("F30-E4 fijado al lienzo, el dibujo casa al arrastrar", async ({ app, page }) => {
    await twoTone(app);
    await open(app);
    await popover(app).getByRole("switch", { name: "Fijar el dibujo al lienzo" }).click();
    await page.keyboard.press("Escape");
    await app.drag([5, 8], [9, 8]);
    const row = [];
    for (let x = 5; x < 11; x++) row.push(await app.pick(x, 8));
    expect(row).toEqual([BLUE, RED, BLUE, RED, BLUE, RED]);
    expect(await app.pick(7, 9)).toBe(NONE);
  });

  test("F30-E5 el borrador quita su silueta", async ({ app }) => {
    await twoTone(app);
    await app.key("e");
    await app.click(2, 1);
    expect([await app.pick(1, 1), await app.pick(2, 1)]).toEqual([RED, NONE]);
  });

  test("F30-E6 con sub-píxeles, el dibujo conserva el detalle y va a píxeles enteros", async ({ app }) => {
    await twoTone(app, "2×2");
    expect(await says(app)).toBe("Pincel: dibujo de 2×2");
    await app.click(8, 8);
    expect([await app.pick(16, 16), await app.pick(17, 17), await app.pick(18, 16), await app.pick(16, 18)]).toEqual([RED, RED, BLUE, NONE]);
  });

  test("F30-E7 se ve bajo el cursor antes de pintar", async ({ app, page }) => {
    await twoTone(app);
    const p = await app.screen(8, 8);
    await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(100);
    expect((await app.screenPixel(9, 8)).slice(0, 3)).toEqual([0, 0, 255]);
    expect(await app.pick(9, 8)).toBe(NONE);
  });

  test("F30-N1 sin selección, vacía o demasiado grande, lo dice", async ({ app }) => {
    await app.newSprite(200, 200);
    await app.key("Meta+b");
    expect(await says(app)).toMatch(/^Selecciona antes/);
    await app.key("m");
    await app.drag([1, 1], [4, 4]);
    await app.key("Meta+b");
    expect(await says(app)).toMatch(/^En esta capa no hay nada dibujado/);
    await app.key("Meta+a");
    await app.key("Meta+b");
    expect(await says(app)).toBe("Es demasiado grande para un pincel: como mucho, 128×128 píxeles");
    expect(await app.state("s => s.brushImage")).toBe(null);
  });

  test("F30-N2 unos pinceles guardados que no se entienden no rompen nada", async ({ app, page }) => {
    await page.addInitScript(() => localStorage.setItem("spritefox.brushes", JSON.stringify([null, { shape: "estrella", size: 3, angle: 0, image: null }, { shape: "square", size: 1, angle: 0, image: { w: 9, h: 9, sub: 1, data: "AAAA" } }, { shape: "circle", size: 4, angle: 0, image: null }])));
    await page.reload();
    await page.waitForFunction(() => "__spritefox" in window);
    await app.newSprite(8, 8);
    await open(app);
    await expect(saved(app)).toHaveCount(1);
  });
});
