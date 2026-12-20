import { test as base, chromium, expect } from "@playwright/test";

/** Hace falta poder llamar al recolector, y eso solo se le pide a Chromium al arrancar. */
base("el selector de archivos se abre aunque el navegador libere memoria justo después", async ({ browserName, baseURL }) => {
  base.skip(browserName !== "chromium", "gc() solo existe en Chromium");
  const browser = await chromium.launch({ args: ["--js-flags=--expose-gc"] });
  const page = await browser.newPage();
  await page.goto(baseURL!);
  await expect(page.getByRole("button", { name: "Abrir…" })).toBeVisible();
  await page.evaluate(() => {
    const click = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
      click.call(this);
      for (let i = 0; i < 8; i++) setTimeout(() => (window as any).gc(), i);
    };
  });
  for (let i = 0; i < 8; i++) {
    const chooser = page.waitForEvent("filechooser", { timeout: 5000 });
    await page.getByRole("button", { name: "Abrir…" }).click();
    await chooser;
  }
  await browser.close();
});
