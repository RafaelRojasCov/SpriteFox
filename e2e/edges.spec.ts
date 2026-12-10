import { readFileSync } from "node:fs";
import { test, expect, FG } from "./fixtures";

/** Casos de borde que cruzan flujos. */
test.describe("Bordes entre flujos", () => {
  test("X-E1 dos documentos: deshacer actúa solo sobre la pestaña activa", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.newSprite(8, 8);
    await app.click(2, 2);
    await page.getByRole("tab", { name: "Sin título 1" }).click();
    await app.key("Meta+z");
    expect(await app.pick(1, 1)).toBe("#00000000");
    await page.getByRole("tab", { name: "Sin título 2" }).click();
    expect(await app.pick(2, 2)).toBe(FG);
  });

  test("X-E2 pestañas con ← → y ⌘W cierra la activa", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.newSprite(8, 8);
    await page.getByRole("tab", { name: "Sin título 2" }).focus();
    await page.keyboard.press("ArrowLeft");
    expect((await app.doc()).name).toBe("Sin título 1");
    await app.key("Meta+w");
    expect(await app.state<number>("s => s.docs.length")).toBe(1);
  });

  test("X-E3 dibujar durante la reproducción la detiene y pinta en el frame visible", async ({ app, page }) => {
    await app.openSample();
    await page.getByRole("img", { name: /lienzo/i }).focus();
    await app.key("Enter");
    await page.waitForTimeout(200);
    await app.click(0, 15);
    expect(await app.state<boolean>("s => s.playing")).toBe(false);
    const f = (await app.doc()).frame;
    expect(await app.pick(0, 30, f)).toBe(FG);
  });

  test("X-E4 GIF de una etiqueta ping-pong repite los frames centrales", async ({ app, page }) => {
    await app.openSample();
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await dlg.getByRole("radio", { name: /^Mecer/ }).click();
    const dl = page.waitForEvent("download");
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    const b = readFileSync(await (await dl).path());
    // Cuenta los bloques de imagen (0x2C tras un Graphic Control Extension 0x21 0xF9).
    let frames = 0;
    for (let i = 0; i < b.length - 10; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 8] === 0x2c) frames++;
    expect(frames).toBe(6); // 1 2 3 4 3 2
  });

  test("X-E5 cambiar de pestaña conserva el zoom de cada documento", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Meta+=");
    const z1 = (await app.doc()).zoom;
    await app.newSprite(64, 64);
    await page.getByRole("tab", { name: "Sin título 1" }).click();
    expect((await app.doc()).zoom).toBe(z1);
  });

  test("X-E6 Home sin documentos y comandos de documento desactivados", async ({ app, page }) => {
    await app.key("Alt+n");
    await app.key("Meta+Alt+i");
    await expect(page.getByRole("dialog")).toBeHidden();
    expect(await app.state<number>("s => s.docs.length")).toBe(0);
  });

  test("X-E7 teclas repetidas rápidas (+ del pincel) no se salen del rango", async ({ app }) => {
    await app.newSprite(8, 8);
    for (let i = 0; i < 80; i++) await app.page.keyboard.press("Equal");
    const size = await app.state<number>("s => s.brushSize");
    expect(size).toBeLessThanOrEqual(64);
  });

  test("X-E8 redimensionar la ventana mantiene el sprite visible", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await page.setViewportSize({ width: 1000, height: 640 });
    await page.waitForTimeout(200);
    const p = await app.screen(8, 8);
    const box = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    expect(p.x).toBeGreaterThan(box.x);
    expect(p.x).toBeLessThan(box.x + box.width);
    expect(p.y).toBeGreaterThan(box.y);
    expect(p.y).toBeLessThan(box.y + box.height);
  });

  test("X-E9 BUG-001: la pestaña anuncia los cambios y se cierra con Suprimir", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    const tab = page.getByRole("tab", { name: "Sin título 1, cambios sin guardar" });
    await expect(tab).toBeVisible();
    await tab.focus();
    await page.keyboard.press("Delete");
    await expect(page.getByRole("alertdialog")).toBeVisible(); // pide confirmación por los cambios
    expect(await app.axe("S03")).toEqual([]);
  });

  test("X-E10 ⌘A dentro de un campo de texto selecciona su texto", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.getByText("Capa 1", { exact: true }).dblclick();
    const name = page.getByRole("dialog", { name: "Propiedades de capa" }).getByLabel("Nombre");
    await name.click(); // el clic quita la selección inicial
    await page.keyboard.press("Meta+a");
    await page.keyboard.type("Tinta");
    await expect(name).toHaveValue("Tinta");
  });

  test("X-E11 el lienzo no pierde píxeles al cambiar de tema", async ({ app, page }) => {
    await app.openSample();
    const before = await app.pick(16, 24);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ theme: "light" }));
    expect(await app.pick(16, 24)).toBe(before);
  });
});
