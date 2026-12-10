import { readFileSync } from "node:fs";
import { test, expect, type App } from "./fixtures";
import { png } from "./png";

const C = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [0, 0, 0, 0]];
const HEX = ["#ff0000ff", "#00ff00ff", "#0000ffff", "#00000000"];
/** Hoja de 2×2 celdas de 16×16: roja, verde, azul y vacía. */
const sheet = { name: "heroe.png", mimeType: "image/png", buffer: png(32, 32, (x, y) => C[(x >> 4) + 2 * (y >> 4)]) };

async function open(app: App, command: string, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = app.page.waitForEvent("filechooser");
  await app.key("Meta+k");
  await app.page.keyboard.type(command);
  await app.page.keyboard.press("Enter");
  await (await chooser).setFiles(file);
}
const colors = async (app: App, n: number) => Promise.all(Array.from({ length: n }, (_, f) => app.pick(3, 3, f)));

test.describe("F10 Importar animaciones", () => {
  test("F10-H1 una hoja de 2×2 celdas: un frame por celda, sin las vacías", async ({ app, page }) => {
    await open(app, "importar sprite sheet", sheet);
    const dlg = page.getByRole("dialog", { name: "Importar sprite sheet" });
    // Acierta el tamaño solo
    await expect(dlg.getByText("La imagen mide 32×32: 2×2 celdas de 16×16.")).toBeVisible();
    expect(await app.axe("S26")).toEqual([]);
    await dlg.getByRole("button", { name: "Importar 3 frames" }).click();
    await expect(dlg).toBeHidden();
    const m = await app.meta();
    expect([m.width, m.height, m.frames.length, m.dirty]).toEqual([16, 16, 3, false]);
    expect(await colors(app, 3)).toEqual(HEX.slice(0, 3));
    expect((await app.doc()).name).toBe("heroe");
  });

  test("F10-H2 por columnas, con las vacías y otra duración", async ({ app, page }) => {
    await open(app, "importar sprite sheet", sheet);
    const dlg = page.getByRole("dialog", { name: "Importar sprite sheet" });
    await dlg.getByText("Por columnas").click();
    await dlg.getByRole("checkbox", { name: "Saltar las celdas vacías" }).click();
    await dlg.getByLabel("Cada frame dura").fill("250");
    await page.keyboard.press("Tab");
    await dlg.getByRole("button", { name: "Importar 4 frames" }).click();
    expect(await colors(app, 4)).toEqual([HEX[0], HEX[2], HEX[1], HEX[3]]);
    expect((await app.meta()).frames.map((f) => f.duration_ms)).toEqual([250, 250, 250, 250]);
  });

  test("F10-E1 columnas a mano, lo que sobra se dice y lo imposible no se importa", async ({ app, page }) => {
    await open(app, "importar sprite sheet", { ...sheet, name: "tira.png", buffer: png(34, 8, () => C[0]) });
    const dlg = page.getByRole("dialog", { name: "Importar sprite sheet" });
    await dlg.getByLabel("Columnas").fill("4");
    await page.keyboard.press("Tab");
    await expect(dlg.getByText("La imagen mide 34×8: 4×1 celdas de 8×8. Sobran 2 px a la derecha.")).toBeVisible();
    await dlg.getByLabel("Empieza en X").fill("30");
    await page.keyboard.press("Tab");
    await expect(dlg.getByText("Con esas medidas no sale ningún frame.")).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Importar 0 frames" })).toBeDisabled();
  });

  test("F10-N1 una imagen dañada avisa", async ({ app, page }) => {
    await open(app, "importar sprite sheet", { ...sheet, buffer: Buffer.from("hola") });
    await expect(page.getByText(/^No se pudo abrir la imagen\./)).toBeVisible();
  });

  test("F10-H3 abrir un GIF animado: cada imagen, un frame", async ({ app, page }) => {
    // Se crea y se exporta aquí mismo.
    await open(app, "importar sprite sheet", sheet);
    await page.getByRole("button", { name: "Importar 3 frames" }).click();
    await page.evaluate(() => {
      const w = (window as any).__spritefox, s = w.useApp.getState(), d = s.docs.find((x: any) => x.id === s.activeId);
      d.engine.frame_set_duration_range(1, 1, 300);
    });
    const bytes = await page.evaluate(() => {
      const w = (window as any).__spritefox, s = w.useApp.getState(), d = s.docs.find((x: any) => x.id === s.activeId);
      return [...d.engine.export_gif(new Uint32Array([0, 1, 2]), 1, false)] as number[];
    });
    const chooser = page.waitForEvent("filechooser");
    await app.key("Meta+o");
    await (await chooser).setFiles({ name: "heroe.gif", mimeType: "image/gif", buffer: Buffer.from(bytes) });
    await expect.poll(async () => (await app.doc()).name).toBe("heroe.gif");
    const m = await app.meta();
    expect([m.width, m.height, m.dirty]).toEqual([16, 16, false]);
    expect(m.frames.map((f) => f.duration_ms)).toEqual([100, 300, 100]);
    expect(await colors(app, 3)).toEqual(HEX.slice(0, 3));
    // Guardar pide nombre: el GIF no se pisa.
    const save = page.waitForEvent("download").catch(() => null);
    await app.key("Meta+s");
    const dl = await Promise.race([save, page.waitForTimeout(1500).then(() => null)]);
    if (dl) {
      expect(dl.suggestedFilename()).toBe("heroe.spritefox");
      expect(readFileSync((await dl.path())!).subarray(0, 2).toString()).toBe("PK");
    }
  });
});
