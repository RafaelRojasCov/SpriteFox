import { readFileSync } from "node:fs";
import { test, expect, FG } from "./fixtures";

test.describe("F07 Guardar, cerrar y reabrir", () => {
  test("F07-H1 ⌘S descarga un .spritefox que se reabre igual", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(3, 3);
    const dl = page.waitForEvent("download");
    await app.key("Meta+s");
    const file = await dl;
    expect(file.suggestedFilename().normalize("NFC")).toBe("Sin título 1.spritefox");
    const path = await file.path();
    expect(readFileSync(path).subarray(0, 2).toString()).toBe("PK");
    await expect(page).toHaveTitle(/^Sin título 1\.spritefox — SpriteFox$/);
    // Reabrir con ⌘O
    const chooser = page.waitForEvent("filechooser");
    await app.key("Meta+o");
    await (await chooser).setFiles({ name: "copia.spritefox", mimeType: "application/zip", buffer: readFileSync(path) });
    await expect(page.getByRole("tab", { name: "copia.spritefox" })).toBeVisible();
    expect(await app.pick(3, 3)).toBe(FG);
    expect((await app.meta()).dirty).toBe(false);
  });

  test("F07-E1 cerrar con cambios pide confirmación (S29)", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Meta+w");
    const dlg = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await expect(dlg).toBeVisible();
    expect(await app.axe("S29")).toEqual([]);
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    expect(await app.state<number>("s => s.docs.length")).toBe(1);
    await app.key("Meta+w");
    await dlg.getByRole("button", { name: /No guardar/ }).click();
    expect(await app.state<number>("s => s.docs.length")).toBe(0);
  });

  test("F07-E2 abrir un PNG lo convierte en sprite sin ruta de guardado", async ({ app, page }) => {
    await app.newSprite(4, 4);
    await app.click(1, 1);
    const png = await page.evaluate(() => {
      const s = (window as any).__spritefox.useApp.getState();
      return Array.from(s.docs.find((d: any) => d.id === s.activeId).engine.export_png(0, 1, false) as Uint8Array);
    });
    const chooser = page.waitForEvent("filechooser");
    await app.key("Meta+o");
    await (await chooser).setFiles({ name: "punto.png", mimeType: "image/png", buffer: Buffer.from(png) });
    await expect(page.getByRole("tab", { name: "punto.png" })).toBeVisible();
    expect(await app.pick(1, 1)).toBe(FG);
    // Guardar un PNG abierto pide un nombre .spritefox nuevo, no sobrescribe el PNG.
    const dl = page.waitForEvent("download");
    await app.key("Meta+s");
    expect((await dl).suggestedFilename()).toBe("punto.spritefox");
  });

  test("F07-E3 archivo dañado muestra un error claro", async ({ app, page }) => {
    const chooser = page.waitForEvent("filechooser");
    await app.key("Meta+o");
    await (await chooser).setFiles({ name: "roto.spritefox", mimeType: "application/zip", buffer: Buffer.from("esto no es un zip") });
    await expect(page.getByText(/No se pudo abrir roto\.spritefox/).first()).toBeVisible();
    expect(await app.state<number>("s => s.docs.length")).toBe(0);
  });

  test("F07-E4 guardar dos veces con doble ⌘S no corrompe nada", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    const downloads: string[] = [];
    page.on("download", (d) => downloads.push(d.suggestedFilename()));
    await app.key("Meta+s");
    await app.key("Meta+s");
    await page.waitForTimeout(400);
    expect(downloads.length).toBeGreaterThanOrEqual(1);
    expect((await app.meta()).dirty).toBe(false);
  });

  test("F07-E5 deshacer hasta el punto guardado quita el «editado»", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const dl = page.waitForEvent("download");
    await app.key("Meta+s");
    await dl;
    await app.click(1, 1);
    expect((await app.meta()).dirty).toBe(true);
    await app.key("Meta+z");
    expect((await app.meta()).dirty).toBe(false);
  });
});
