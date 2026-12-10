import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";

test.describe("F08 Exportar GIF o secuencia PNG", () => {
  test("F08-H1 ⌥⇧⌘S, GIF, escala 4, Exportar", async ({ app, page }) => {
    await app.openSample();
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await expect(dlg.getByRole("radio", { name: "GIF animado" })).toHaveAttribute("aria-checked", "true");
    expect(await app.axe("S24")).toEqual([]);
    const dl = page.waitForEvent("download");
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    const file = await dl;
    expect(file.suggestedFilename()).toBe("maceta (ejemplo).gif");
    const b = readFileSync(await file.path());
    expect(b.subarray(0, 6).toString()).toBe("GIF89a");
    expect(b.readUInt16LE(6)).toBe(16 * 2 * 4); // 16 px × subdivisión 2 × escala 4
    await expect(dlg).toBeHidden();
  });

  test("F08-E1 GIF a resolución de píxel", async ({ app, page }) => {
    await app.openSample();
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await dlg.getByRole("radio", { name: /píxel$/i }).first().click();
    await dlg.getByLabel("Escala").fill("1");
    const dl = page.waitForEvent("download");
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    const b = readFileSync(await (await dl).path());
    expect(b.readUInt16LE(6)).toBe(16);
  });

  test("F08-E2 secuencia PNG numerada", async ({ app, page }) => {
    await app.openSample();
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await dlg.getByRole("radio", { name: "Secuencia PNG" }).click();
    const names: string[] = [];
    page.on("download", (d) => names.push(d.suggestedFilename()));
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    await expect.poll(() => names.length, { timeout: 5000 }).toBe(4);
    expect(names.sort()).toEqual(["maceta (ejemplo)-1.png", "maceta (ejemplo)-2.png", "maceta (ejemplo)-3.png", "maceta (ejemplo)-4.png"]);
  });

  test("F08-E3 escala fuera de rango desactiva Exportar", async ({ app, page }) => {
    await app.openSample();
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await dlg.getByLabel("Escala").fill("999");
    await dlg.getByLabel("Escala").blur();
    await expect(dlg.getByRole("button", { name: "Exportar…" })).toBeDisabled();
  });

  test("F08-E4 PNG de un frame", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await expect(dlg.getByRole("radio", { name: "PNG (un frame)" })).toHaveAttribute("aria-checked", "true");
    const dl = page.waitForEvent("download");
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    const b = readFileSync(await (await dl).path());
    expect(b.subarray(1, 4).toString()).toBe("PNG");
    expect(b.readUInt32BE(16)).toBe(32); // 8 × escala 4
  });
});
