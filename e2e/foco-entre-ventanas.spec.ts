import { test, expect } from "./fixtures";

/** Al cerrar una ventanita, el foco vuelve con un temporizador: si ya hay otra abierta, no se lo quita. */
test("cerrar y abrir la paleta al instante deja el teclado en ella, y después vuelve al lienzo", async ({ app, page }) => {
  await app.newSprite(8, 8);
  await app.click(2, 2);
  // Una máquina lenta: los temporizadores cortos llegan tarde.
  await page.evaluate(() => {
    const real = window.setTimeout;
    (window as any).setTimeout = (fn: TimerHandler, ms = 0, ...args: unknown[]) => real(fn, ms < 20 ? ms + 200 : ms, ...args);
  });
  const search = page.getByRole("combobox");
  await page.keyboard.press("Meta+k");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+k");
  await page.waitForTimeout(500);
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("img", { name: /lienzo/i })).toBeFocused();
});
