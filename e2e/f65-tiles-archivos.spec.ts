/**
 * F65 Archivos de las capas de tiles: exportar el tileset desde la interfaz
 * (PNG, rejilla, Godot 4). Abrir y exportar `.ase` con tiles se prueba en el motor.
 */
import { readFileSync } from "node:fs";
import { expect, FG, test, type App } from "./fixtures";

/** Capa de tiles de 4×4 encima de la activa, elegida. */
async function tileLayer(app: App, size = 4) {
  await app.page.evaluate((n) => {
    const w = window as any;
    const s = w.__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const id = d.engine.layer_add_tilemap(d.layer, undefined, n, n);
    w.__spritefox.useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, layer: id, meta: JSON.parse(d.engine.meta()) } : x)) });
  }, size);
}

/** Abre el diálogo desde la búsqueda. */
async function openDialog(app: App) {
  await app.command("Exportar tileset");
  const dlg = app.page.getByRole("dialog", { name: "Exportar tileset" });
  await expect(dlg).toBeVisible();
  return dlg;
}

/** Lo que se descarga al pulsar Exportar: nombre → ruta. */
function downloads(app: App) {
  const files: Record<string, string> = {};
  app.page.on("download", async (d) => { files[d.suggestedFilename()] = (await d.path())!; });
  return files;
}

const size = (path: string) => {
  const b = readFileSync(path);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

/** El color del píxel (x, y) de un PNG, decodificado por el navegador. */
const pixel = (app: App, path: string, x: number, y: number) =>
  app.page.evaluate(async ([b64, x, y]) => {
    const bytes = Uint8Array.from(atob(b64 as string), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const c = new OffscreenCanvas(img.width, img.height).getContext("2d")!;
    c.drawImage(img, 0, 0);
    const d = c.getImageData(x as number, y as number, 1, 1).data;
    return "#" + [...d].map((v) => v.toString(16).padStart(2, "0")).join("");
  }, [readFileSync(path).toString("base64"), x, y] as const);

test.describe("F65 Archivos de las capas de tiles", () => {
  test("F65-H1 exportar el tileset en fila, con su PNG y su recurso de Godot", async ({ app, page }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app);
    // Un tile con un píxel pintado (modo píxeles, automático): sale el tile 1.
    await app.click(1, 1);
    const dlg = await openDialog(app);
    expect(await app.axe("F65")).toEqual([]);
    // Sin el tile vacío, la fila tiene un solo tile.
    await expect(dlg.getByText("Tiles de 4×4: la imagen mide 4×4.")).toBeVisible();
    await dlg.getByRole("checkbox", { name: /tile 0/ }).click();
    await expect(dlg.getByText("Tiles de 4×4: la imagen mide 8×4.")).toBeVisible();
    await dlg.getByRole("checkbox", { name: /tile 0/ }).click();
    await dlg.getByRole("checkbox", { name: /Godot/ }).click();
    await dlg.getByLabel("Escala").fill("2");
    await dlg.getByLabel("Escala").press("Tab");
    await expect(dlg.getByText(/Tiles de 8×8: la imagen mide 8×8\./)).toBeVisible();
    const files = downloads(app);
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    await expect.poll(() => Object.keys(files).length, { timeout: 5000 }).toBe(2);
    const pngName = Object.keys(files).find((n) => n.endsWith(".png"))!;
    const tresName = Object.keys(files).find((n) => n.endsWith(".tres"))!;
    expect(pngName).toMatch(/-Tileset 1\.png$/);
    expect(size(files[pngName])).toEqual([8, 8]);
    // El píxel de (1, 1), a escala 2, es el cuadrado de (2..4, 2..4).
    expect(await pixel(app, files[pngName], 3, 3)).toBe(FG);
    expect(await pixel(app, files[pngName], 5, 5)).toBe("#00000000");
    const tres = readFileSync(files[tresName], "utf8");
    expect(tres).toContain("[gd_resource type=\"TileSet\"");
    // WebKit entrega el nombre con la tilde descompuesta.
    expect(tres.normalize("NFC")).toContain(`path="${pngName.normalize("NFC")}"`);
    expect(tres).toContain("texture_region_size = Vector2i(8, 8)");
    expect(tres).toContain("\n0:0/0 = 0\n");
    await expect(dlg).toBeHidden();
  });

  test("F65-H2 en rejilla y con el tile 0, cada tile en su casilla", async ({ app, page }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app);
    await app.click(1, 1);
    await app.click(9, 1);
    // El segundo tile tiene que ser otro: un píxel distinto en cada celda.
    await app.click(10, 2);
    const dlg = await openDialog(app);
    await dlg.getByRole("radio", { name: "En rejilla" }).click();
    await dlg.getByLabel("Columnas").fill("2");
    await dlg.getByLabel("Columnas").press("Tab");
    await dlg.getByRole("checkbox", { name: /tile 0/ }).click();
    // Tres casillas (vacío, 1 y 2) en dos columnas: 8×8.
    await expect(dlg.getByText("Tiles de 4×4: la imagen mide 8×8.")).toBeVisible();
    const files = downloads(app);
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    await expect.poll(() => Object.keys(files).length, { timeout: 5000 }).toBe(1);
    const path = Object.values(files)[0];
    expect(size(path)).toEqual([8, 8]);
    // El tile 1 (un píxel) va en la casilla (1, 0) y el 2 (dos píxeles) abajo a la izquierda.
    expect(await pixel(app, path, 4 + 1, 1)).toBe(FG);
    expect(await pixel(app, path, 2, 4 + 2)).toBe(FG);
    expect(await pixel(app, path, 1, 4 + 1)).toBe(FG);
    expect(await pixel(app, path, 1, 1)).toBe("#00000000");
  });

  test("F65-E1 a sub-píxel o a píxel, y con un tileset que no cabe", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente", sub: "2×2" });
    await tileLayer(app);
    const dlg = await openDialog(app);
    await dlg.getByRole("checkbox", { name: /tile 0/ }).click();
    await expect(dlg.getByText("Tiles de 8×8: la imagen mide 8×8.")).toBeVisible();
    await dlg.getByRole("radio", { name: "Píxel", exact: true }).click();
    await expect(dlg.getByText("Tiles de 4×4: la imagen mide 4×4.")).toBeVisible();
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await expect(dlg).toBeHidden();
  });

  test("F65-N1 sin tiles que exportar no hay botón, y con una imagen demasiado grande se dice", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app, 1024);
    const dlg = await openDialog(app);
    // Solo existe el tile vacío y no se incluye.
    await expect(dlg.getByText(/no tiene tiles que exportar/)).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Exportar…" })).toBeDisabled();
    await dlg.getByRole("checkbox", { name: /tile 0/ }).click();
    await expect(dlg.getByRole("button", { name: "Exportar…" })).toBeEnabled();
    await dlg.getByLabel("Escala").fill("64");
    await dlg.getByLabel("Escala").press("Tab");
    await expect(dlg.getByText(/demasiado grande/)).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Exportar…" })).toBeDisabled();
  });

  test("F65-N2 el comando solo sirve si el sprite tiene algún tileset", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.command("Exportar tileset");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Exportar tileset…: crea antes una capa de tiles")).toBeVisible();
    // La búsqueda lo enseña apagado y dice qué falta.
    await app.key("Meta+k");
    await page.keyboard.type("Exportar tileset");
    const option = page.getByRole("option", { name: /Exportar tileset/ });
    await expect(option).toHaveAttribute("aria-disabled", "true");
    await expect(option).toContainText("Crea antes una capa de tiles");
    await page.keyboard.press("Escape");
    // Con una capa de tiles ya funciona.
    await tileLayer(app);
    await openDialog(app);
  });
});
