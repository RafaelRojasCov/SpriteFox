import { readFileSync } from "node:fs";
import { test, expect, FG, type App } from "./fixtures";
import { png } from "./png";

/** F52: lo que falló al probar la app a mano, y unas funciones con otras. */

const RED = [255, 0, 0, 255];
const docs = (app: App) => app.state<string[]>("s => s.docs.map(d => d.name)");
const set = (app: App, p: Record<string, unknown>) => app.page.evaluate((p) => (window as any).__spritefox.useApp.setState(p), p);
const ratio = (app: App, w: number, h: number) =>
  app.page.evaluate(([w, h]) => {
    const { useApp } = (window as any).__spritefox, s = useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    d.engine.set_pixel_ratio(w, h);
    useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
  }, [w, h] as const);
const opaque = (app: App) => app.page.evaluate(() => {
  const s = (window as any).__spritefox.useApp.getState(), d = s.docs.find((x: any) => x.id === s.activeId);
  const out: string[] = [];
  for (let y = 0; y < d.meta.height; y++) for (let x = 0; x < d.meta.width; x++) if (!d.engine.pick(0, x, y).endsWith("00")) out.push(`${x},${y}`);
  return out;
});
/** Añade una imagen roja de referencia, opaca. */
async function reference(app: App, w: number, h: number) {
  const chooser = app.page.waitForEvent("filechooser");
  await app.command("imagen de referencia");
  await (await chooser).setFiles({ name: "foto.png", mimeType: "image/png", buffer: png(w, h, () => RED) });
  const foto = app.page.getByRole("list", { name: "Capas" }).getByRole("button", { name: "foto", exact: true });
  await foto.dblclick();
  const dlg = app.page.getByRole("dialog", { name: "Imagen de referencia" });
  await dlg.getByRole("spinbutton", { name: "Opacidad" }).fill("255");
  await dlg.getByRole("button", { name: "Aplicar" }).click();
  await expect(dlg).toBeHidden();
  return foto;
}
const place = (app: App) => app.state<number[]>("s => { const r = s.docs.find((d) => d.id === s.activeId).meta.layers.find((l) => l.reference).reference; return [r.x, r.y, r.w, r.h]; }");

test.describe("F52 Todo junto", () => {
  test("F52-H1 las ventanitas de paletas se abren desde la búsqueda", async ({ app, page }) => {
    await app.newSprite(8, 8);
    for (const [name, title] of [["Paletas…", "Paletas"], ["Rampa entre", "Rampa entre dos colores"]]) {
      await app.command(name);
      await page.waitForTimeout(300);
      await expect(page.getByRole("dialog", { name: title, exact: true })).toBeVisible();
      await app.key("Escape");
      await expect(page.getByRole("dialog", { name: title, exact: true })).toBeHidden();
    }
  });

  test("F52-H2 al guardar una paleta se escribe ya en el nombre", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.command("Paletas…");
    await page.getByRole("button", { name: "Guardar esta" }).click();
    await expect(page.getByLabel("Nombre")).toBeFocused();
    await page.keyboard.type("Bosque");
    await page.keyboard.press("Enter");
    expect(await app.state<string[]>("s => s.palettes.map(p => p.name)")).toEqual(["Bosque"]);
  });

  test("F52-H3 cancelar la salida conserva también los que no se iban a guardar", async ({ app, page }) => {
    for (let i = 0; i < 2; i++) {
      await app.newSprite(8, 8);
      await app.click(1, 1);
    }
    const all = await docs(app);
    const ask = page.getByRole("alertdialog");
    await app.key("Meta+q");
    await ask.getByRole("button", { name: /No guardar/ }).click();
    await expect(ask).toHaveAccessibleName(new RegExp(all[1]));
    await ask.getByRole("button", { name: "Cancelar" }).click();
    expect(await docs(app)).toEqual(all);
    // Y si se sale de verdad, pregunta otra vez por los dos.
    await app.key("Meta+q");
    await expect(ask).toHaveAccessibleName(new RegExp(all[0]));
    await ask.getByRole("button", { name: /No guardar/ }).click();
    await ask.getByRole("button", { name: /No guardar/ }).click();
    await expect.poll(() => docs(app)).toEqual([]);
  });

  test("F52-H4 con otro tamaño de ventana, el centro del dibujo sigue en el centro", async ({ app, page }) => {
    await app.newSprite(16, 16);
    const canvas = page.getByRole("img", { name: /lienzo/i });
    const off = async () => {
      const b = (await canvas.boundingBox())!;
      const p = await app.screen(7.5, 7.5);
      return Math.abs(p.x - b.x - b.width / 2) + Math.abs(p.y - b.y - b.height / 2);
    };
    expect(await off()).toBeLessThanOrEqual(2);
    for (const [width, height] of [[1000, 640], [1500, 950], [960, 600]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(off).toBeLessThanOrEqual(2);
    }
    // Otro documento, abierto mientras tanto, también.
    await app.newSprite(8, 8);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(100);
    await page.getByRole("tab", { name: /Sin título 1/ }).click();
    await page.waitForTimeout(100);
    await expect.poll(off).toBeLessThanOrEqual(2);
  });

  test("F52-H5 en la ventana más pequeña se ven los botones de la derecha, con cualquier herramienta", async ({ app, page }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await app.newSprite(8, 8);
    for (const tool of ["b", "r", "g", "m", "v", "w"]) {
      await app.key(tool);
      for (const name of ["Rejillas", "Papel cebolla", "Silueta en negro", "Vista previa"]) {
        await expect(page.getByRole("toolbar", { name: /^Opciones de/ }).getByRole("button", { name: new RegExp(`^${name}`) }), `${name} con ${tool}`).toBeInViewport({ ratio: 1 });
      }
    }
  });

  test("F52-H6 seleccionar no deja nada por guardar", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    const dl = page.waitForEvent("download");
    await app.key("Meta+s");
    await dl;
    await app.key("Meta+a");
    expect((await app.meta()).dirty).toBe(false);
    await app.key("Meta+d");
    expect((await app.meta()).dirty).toBe(false);
    await app.key("b");
    await app.click(3, 3);
    expect((await app.meta()).dirty).toBe(true);
  });

  test("F52-H7 silueta y referencia: en silueta, la referencia no estorba", async ({ app }) => {
    await app.newSprite(16, 16);
    await app.click(5, 5);
    await reference(app, 16, 16);
    await expect.poll(() => app.screenPixel(10, 10)).toEqual(RED);
    await set(app, { silhouette: true });
    await expect.poll(async () => (await app.screenPixel(10, 10)).slice(0, 3)).not.toEqual(RED.slice(0, 3));
    expect(await app.screenPixel(5, 5)).toEqual([0, 0, 0, 255]);
    await set(app, { silhouette: false });
    await expect.poll(() => app.screenPixel(10, 10)).toEqual(RED);
  });

  test("F52-H8 referencia con píxeles 2:1: no sale estirada y sigue al puntero", async ({ app }) => {
    await app.newSprite(16, 16);
    await ratio(app, 2, 1);
    const foto = await reference(app, 8, 8);
    // Cuadrada en pantalla: la mitad de ancha en píxeles.
    expect(await place(app)).toEqual([6, 4, 4, 8]);
    await expect.poll(() => app.screenPixel(8, 8)).toEqual(RED);
    expect(await app.screenPixel(5, 8)).not.toEqual(RED);
    await foto.click();
    await app.key("v");
    await app.drag([8, 8], [11, 10]);
    expect(await place(app)).toEqual([9, 6, 4, 8]);
    // Por la manija de la esquina de abajo a la derecha.
    await app.drag([12.5, 13.5], [14.5, 17.5]);
    expect(await place(app)).toEqual([9, 6, 6, 12]);
  });

  test("F52-H9 curva con píxeles 1:2: pasa por donde se dobla", async ({ app, page }) => {
    await app.newSprite(9, 9);
    await ratio(app, 1, 2);
    await app.key("Meta+0"); // el doble de alto no cabe
    await page.waitForTimeout(100);
    await app.key("Shift+l");
    await app.drag([0, 8], [8, 8]);
    const to = await app.screen(4, 2);
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.waitForTimeout(40);
    await app.click(4, 2);
    const px = await opaque(app);
    expect(px).toContain("4,2");
    expect(px).toContain("0,8");
    expect(px).toContain("8,8");
    expect((await app.meta()).undo_label).toBe("curva");
  });

  test("F52-H10 nuevo sprite desde la selección: guarda la relación de píxel y deja fuera la referencia", async ({ app }) => {
    await app.newSprite(16, 16);
    await ratio(app, 2, 1);
    await app.click(4, 4);
    await reference(app, 16, 16);
    await app.key("m");
    await app.drag([4, 4], [7, 5]);
    await app.command("nuevo sprite desde la selección");
    const m = await app.state<any>("s => s.docs.find(d => d.id === s.activeId).meta");
    expect([m.width, m.height, m.pixel_ratio, m.layers.map((l: any) => l.kind)]).toEqual([4, 2, [2, 1], ["image"]]);
    expect(await app.pick(0, 0)).toBe(FG);
  });

  test("F52-H11 sprite sheet de píxeles 2:1 sin los frames vacíos", async ({ app, page }) => {
    await app.newSprite(8, 4);
    await ratio(app, 2, 1);
    await app.click(1, 1);
    await app.key("Alt+Shift+n");
    await app.key("Alt+Shift+n");
    await app.click(2, 2);
    expect((await app.meta()).frames).toHaveLength(3);
    await set(app, { dialog: { kind: "sheet" } });
    const dlg = page.getByRole("dialog", { name: "Exportar sprite sheet" });
    await dlg.getByRole("checkbox", { name: "Saltar frames vacíos" }).click();
    await expect(dlg.getByText(/2 frames de 16×4/)).toBeVisible();
    const files: Record<string, Buffer> = {};
    page.on("download", async (d) => { files[d.suggestedFilename().split(".").pop()!] = readFileSync(await d.path()); });
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    await expect.poll(() => Object.keys(files).sort()).toEqual(["json", "png"]);
    expect([files.png.readUInt32BE(16), files.png.readUInt32BE(20)]).toEqual([32, 4]);
  });

  test("F52-H12 vista previa y silueta siguen la relación de píxel", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await ratio(app, 2, 1);
    await app.key("F7");
    const box = (await page.getByRole("img", { name: /vista previa/i }).boundingBox())!;
    expect(Math.round((box.width / box.height) * 10)).toBe(20);
    await set(app, { silhouette: true });
    await app.click(3, 3);
    await expect.poll(() => app.screenPixel(3, 3)).toEqual([0, 0, 0, 255]);
  });
});
