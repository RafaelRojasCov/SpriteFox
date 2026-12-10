import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";

test.describe("F09 Exportar sprite sheet + JSON", () => {
  test("F09-H1 matriz con JSON de frames, duraciones y etiquetas", async ({ app, page }) => {
    await app.openSample();
    await app.state("s => (window.__spritefox.useApp.setState({ dialog: { kind: 'sheet' } }), 0)");
    const dlg = page.getByRole("dialog");
    expect(await app.axe("S25")).toEqual([]);
    await dlg.getByRole("radio", { name: /Matriz|Cuadrícula/ }).click();
    await dlg.getByLabel("Escala").fill("1");
    const files: Record<string, string> = {};
    page.on("download", async (d) => { files[d.suggestedFilename()] = (await d.path())!; });
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    await expect.poll(() => Object.keys(files).length, { timeout: 5000 }).toBe(2);
    const jsonName = Object.keys(files).find((n) => n.endsWith(".json"))!;
    const pngName = Object.keys(files).find((n) => n.endsWith(".png"))!;
    expect(pngName).toBe("maceta (ejemplo)-sheet.png");
    const j = JSON.parse(readFileSync(files[jsonName], "utf8"));
    expect(j.format).toBe("spritefox-sheet/1");
    expect(j.frames).toHaveLength(4);
    expect(j.frames[0].duration_ms).toBe(160);
    expect(j.tags[0]).toMatchObject({ name: "Mecer" });
    expect(j.image).toBe(pngName);
  });

  test("F09-E1 tamaño en potencia de dos", async ({ app, page }) => {
    await app.newSprite(10, 6);
    await app.key("Alt+n");
    await app.state("s => (window.__spritefox.useApp.setState({ dialog: { kind: 'sheet' } }), 0)");
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Separación").fill("1");
    await dlg.getByRole("checkbox", { name: /potencia de dos/ }).click();
    await expect(dlg.getByText(/la imagen mide 32×8/)).toBeVisible();
    const files: Record<string, string> = {};
    page.on("download", async (d) => { files[d.suggestedFilename()] = (await d.path())!; });
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    await expect.poll(() => Object.keys(files).length, { timeout: 5000 }).toBe(2);
    const j = JSON.parse(readFileSync(files[Object.keys(files).find((n) => n.endsWith(".json"))!], "utf8"));
    expect(j.size).toEqual([32, 8]);
  });
});
