import { test, expect } from "./fixtures";
import { readFileSync } from "node:fs";

test.describe("F39 El nombre de antes", () => {
  test("F39-H1 los ajustes, pinceles y paletas de antes siguen ahí", async ({ app, page }) => {
    await page.addInitScript(() => {
      localStorage.clear();
      localStorage.setItem("pxed.prefs", JSON.stringify({ theme: "light", guideSeen: true }));
      localStorage.setItem("pxed.palettes", "[]");
    });
    await page.reload();
    await page.waitForFunction(() => "__spritefox" in window);
    expect(await app.state("s => s.theme")).toBe("light");
    expect(await page.evaluate(() => localStorage.getItem("spritefox.palettes"))).toBe("[]");
  });

  test("F39-H2 un proyecto .pxed se abre y se guarda donde estaba", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(2, 2);
    const dl = page.waitForEvent("download");
    await app.key("Meta+s");
    const buffer = readFileSync(await (await dl).path());
    const chooser = page.waitForEvent("filechooser");
    await app.key("Meta+o");
    await (await chooser).setFiles({ name: "viejo.pxed", mimeType: "application/zip", buffer });
    await expect(page.getByRole("tab", { name: "viejo.pxed" })).toBeVisible();
    expect((await app.pick(2, 2)).endsWith("ff")).toBe(true);
  });
});
