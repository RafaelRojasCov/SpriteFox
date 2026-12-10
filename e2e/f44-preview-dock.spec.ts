import { test, expect, type App } from "./fixtures";

/** F44: la vista previa se ancla, cambia de tamaño y se acerca o se aleja. */

const panel = (app: App) => app.page.getByRole("region", { name: "Vista previa" });
const picture = (app: App) => panel(app).getByRole("img");
const button = (app: App, name: string | RegExp) => panel(app).getByRole("button", { name });
const width = async (app: App) => Math.round((await picture(app).boundingBox())!.width * 1000) / 1000;
const box = async (app: App) => (await panel(app).boundingBox())!;

async function open(app: App, w = 32, h = 32) {
  await app.newSprite(w, h);
  await app.page.getByRole("button", { name: /^Vista previa \(/ }).click();
  await expect(panel(app)).toBeVisible();
}

test.describe("F44 Vista previa: anclar, tamaño y zoom", () => {
  test("F44-H1 el botón la enseña y la esconde; empieza a tamaño real", async ({ app, page }) => {
    await open(app);
    expect(await width(app)).toBe(32);
    await page.getByRole("button", { name: /^Vista previa \(/ }).click();
    await expect(panel(app)).toBeHidden();
  });

  test("F44-H2 se acerca y se aleja: botones, lista y ⌘ con la rueda", async ({ app, page }) => {
    await open(app);
    await button(app, "Acercar la vista previa").click();
    expect(await width(app)).toBe(64);
    for (let i = 0; i < 3; i++) await button(app, "Alejar la vista previa").click();
    expect(await width(app)).toBe(8);
    await expect(panel(app).getByRole("combobox")).toHaveText("0,25×");
    await button(app, "Alejar la vista previa").click();
    expect(await width(app)).toBe(4);
    await expect(button(app, "Alejar la vista previa")).toBeDisabled();
    await panel(app).getByRole("combobox").click();
    await page.getByRole("option", { name: "16×" }).click();
    expect(await width(app)).toBe(512);
    await expect(button(app, "Acercar la vista previa")).toBeDisabled();
    await picture(app).hover({ position: { x: 250, y: 250 } });
    await page.keyboard.down("Meta");
    await page.mouse.wheel(0, 100);
    await page.keyboard.up("Meta");
    await expect.poll(() => width(app)).toBe(384);
    // El zoom del lienzo no se ha movido.
    await panel(app).getByRole("combobox").click();
    await page.getByRole("option", { name: "Ajustar" }).click();
    expect(await width(app)).toBe(96); // 3×: cabe en 200×136 con aire
  });

  test("F44-H3 se ancla bajo la paleta, se suelta y se acuerda", async ({ app, page }) => {
    await open(app);
    await button(app, "Anclar la vista previa").click();
    const colors = (await page.getByRole("complementary", { name: "Color" }).boundingBox())!;
    const b = await box(app);
    expect([Math.abs(b.x - colors.x) < 2, Math.abs(b.y - (colors.y + colors.height)) < 2]).toEqual([true, true]);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).preview.docked)).toBe(true);
    await app.command("Anclar o soltar la vista previa");
    await expect(button(app, "Mover la vista previa")).toBeVisible();
  });

  test("F44-H4 flotando, se agranda y se achica por los lados y con las flechas", async ({ app, page }) => {
    await open(app);
    const a = await box(app);
    // Por el lado izquierdo, el derecho no se mueve.
    await page.mouse.move(a.x + 1, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x - 99, a.y + a.height / 2, { steps: 4 });
    await page.mouse.up();
    let b = await box(app);
    expect([Math.round(b.width - a.width), Math.round(b.x + b.width - a.x - a.width)]).toEqual([100, 0]);
    // Por el derecho (hacia dentro), el izquierdo no se mueve.
    await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 61, b.y + b.height / 2, { steps: 4 });
    await page.mouse.up();
    const c = await box(app);
    expect([Math.round(b.width - c.width), Math.round(c.x - b.x)]).toEqual([60, 0]);
    await button(app, "Cambiar el tamaño de la vista previa").focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowUp");
    b = await box(app);
    expect([Math.round(b.width - c.width), Math.round(b.height - c.height)]).toEqual([16, 16]);
  });

  test("F44-H5 anclada, se le cambia el alto", async ({ app, page }) => {
    await open(app);
    await button(app, "Anclar la vista previa").click();
    const a = await box(app);
    const line = panel(app).getByRole("separator", { name: "Alto de la vista previa" });
    await line.focus();
    await page.keyboard.press("ArrowUp");
    expect(Math.round((await box(app)).height - a.height)).toBe(16);
    const l = (await line.boundingBox())!;
    await page.mouse.move(l.x + 100, l.y + 4);
    await page.mouse.down();
    await page.mouse.move(l.x + 100, l.y - 46, { steps: 4 });
    await page.mouse.up();
    expect(Math.round((await box(app)).height - a.height)).toBe(66);
  });

  test("F44-H6 en silueta solo ella; el lienzo sigue en color", async ({ app }) => {
    await open(app);
    await app.drag([3, 3], [9, 3]);
    await button(app, "Vista previa en silueta").click();
    const at = () => picture(app).evaluate((c) => Array.from((c as HTMLCanvasElement).getContext("2d")!.getImageData(5, 3, 1, 1).data));
    await expect.poll(at).toEqual([0, 0, 0, 255]);
    await app.page.mouse.move(5, 300);
    expect(await app.screenPixel(5, 3)).toEqual([111, 207, 106, 255]);
  });

  test("F44-E1 ni enorme ni diminuta, y la ventana pequeña no la deja fuera", async ({ app, page }) => {
    await open(app);
    await button(app, "Cambiar el tamaño de la vista previa").focus();
    for (let i = 0; i < 90; i++) await page.keyboard.press("ArrowLeft");
    for (let i = 0; i < 60; i++) await page.keyboard.press("ArrowUp");
    const area = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    const inside = async () => {
      const a = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
      const p = await box(app);
      return p.x >= a.x - 1 && p.y >= a.y - 1 && p.x + p.width <= a.x + a.width + 1 && p.y + p.height <= a.y + a.height + 1;
    };
    expect(await inside()).toBe(true);
    expect((await box(app)).width).toBeGreaterThan(area.width - 20);
    await page.setViewportSize({ width: 960, height: 600 });
    await expect.poll(inside).toBe(true);
    await button(app, "Anclar la vista previa").click();
    await expect.poll(async () => {
      const p = await box(app);
      const c = (await page.getByRole("complementary", { name: "Color" }).boundingBox())!;
      return p.height >= 100 && c.height > 100;
    }).toBe(true);
  });

  test("F44-E2 las flechas en la vista previa no mueven lo seleccionado", async ({ app, page }) => {
    await open(app);
    await app.drag([3, 3], [9, 3]);
    await app.key("Meta+a");
    const rev = (await app.meta()).revision;
    await button(app, "Cambiar el tamaño de la vista previa").focus();
    await page.keyboard.press("ArrowLeft");
    await button(app, "Mover la vista previa").focus();
    await page.keyboard.press("ArrowUp");
    const m = await app.meta();
    expect([m.revision, (m as any).floating ?? null]).toEqual([rev, null]);
  });

  test("F44-E3 lo guardado por una versión anterior sigue valiendo", async ({ app, page }) => {
    await page.addInitScript(() => localStorage.setItem("spritefox.prefs", JSON.stringify({ guideSeen: true, preview: { open: true, x: 40, y: 30, zoom: 0 } })));
    await page.reload();
    await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
    await app.newSprite(16, 16);
    await expect(panel(app)).toBeVisible();
    expect(await width(app)).toBe(16);
  });

  for (const theme of ["dark", "light"] as const) {
    test(`F44-A1-${theme} accesible, anclada y con zoom`, async ({ app, page }) => {
      await page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
      await open(app, 64, 64);
      await panel(app).getByRole("combobox").click();
      await page.getByRole("option", { name: "8×" }).click();
      expect(await app.axe("vista previa flotante")).toEqual([]);
      await button(app, "Anclar la vista previa").click();
      expect(await app.axe("vista previa anclada")).toEqual([]);
    });
  }
});
