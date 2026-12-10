import { test, expect, type App } from "./fixtures";
import { png } from "./png";

const RED = [255, 0, 0, 255], GREEN = [0, 255, 0, 255], BLUE = [0, 0, 255, 255];
const HEX = { r: "#ff0000ff", g: "#00ff00ff", b: "#0000ffff", no: "#00000000" };
const file = (name: string, c: number[], w = 4, h = 4) => ({ name, mimeType: "image/png", buffer: png(w, h, () => c) });
/** Desordenadas a propósito: la 10 va después de la 2. */
const RUN = [file("correr-10.png", BLUE), file("correr-1.png", RED), file("correr-2.png", GREEN)];

const command = async (app: App, name: string) => {
  await app.key("Meta+k");
  await app.page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
  await app.page.keyboard.type(name);
  await app.page.keyboard.press("Enter");
};
async function choose(app: App, files: ReturnType<typeof file>[], name = "imágenes como animación") {
  const chooser = app.page.waitForEvent("filechooser");
  await command(app, name);
  await (await chooser).setFiles(files);
}
async function drop(app: App, files: ReturnType<typeof file>[]) {
  await app.page.evaluate((list) => {
    const dt = new DataTransfer();
    for (const f of list) dt.items.add(new File([new Uint8Array(f.bytes)], f.name, { type: f.type }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, files.map((f) => ({ name: f.name, type: f.mimeType, bytes: [...f.buffer] })));
}
const dialog = (app: App) => app.page.getByRole("dialog", { name: "Abrir como animación" });
const names = (app: App) => app.state<string[]>("s => s.docs.map(d => d.name)");
const colors = (app: App, n: number) => Promise.all(Array.from({ length: n }, (_, f) => app.pick(1, 1, f)));

test.describe("F36 Imágenes como animación", () => {
  test("F36-H1 varias imágenes: un frame cada una, por orden de nombre", async ({ app }) => {
    await choose(app, RUN);
    const dlg = dialog(app);
    await expect(dlg.getByText("3 imágenes por orden de nombre, de correr-1.png a correr-10.png. Miden 4×4 píxeles.")).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Abrir por separado" })).toHaveCount(0);
    expect(await app.axe("secuencia")).toEqual([]);
    await dlg.getByRole("button", { name: "Abrir 3 frames" }).click();
    await expect(dlg).toBeHidden();
    const m = await app.meta();
    expect([m.width, m.height, m.layers.length, m.dirty, ...m.frames.map((f) => f.duration_ms)]).toEqual([4, 4, 1, false, 100, 100, 100]);
    expect(await colors(app, 3)).toEqual([HEX.r, HEX.g, HEX.b]);
    expect(await names(app)).toEqual(["correr"]);
  });

  test("F36-H2 con otra duración; Intro abre", async ({ app, page }) => {
    await choose(app, RUN);
    await dialog(app).getByLabel("Cada frame dura").fill("40");
    await page.keyboard.press("Enter");
    await expect.poll(() => names(app)).toEqual(["correr"]);
    expect((await app.meta()).frames.map((f) => f.duration_ms)).toEqual([40, 40, 40]);
  });

  test("F36-H3 desde Abrir, las numeradas dejan elegir: animación o por separado", async ({ app }) => {
    await choose(app, RUN, "abrir…");
    await dialog(app).getByRole("button", { name: "Abrir por separado" }).click();
    await expect.poll(() => names(app)).toEqual(["correr-1.png", "correr-2.png", "correr-10.png"]);
  });

  test("F36-H4 soltarlas sin nada abierto también deja elegir", async ({ app }) => {
    await drop(app, RUN);
    await dialog(app).getByRole("button", { name: "Abrir 3 frames" }).click();
    await expect.poll(() => names(app)).toEqual(["correr"]);
  });

  test("F36-E1 con un sprite abierto van a capas, y se pueden pasar a animación", async ({ app, page }) => {
    await app.newSprite(4, 4);
    await drop(app, RUN);
    expect((await app.meta()).layers).toHaveLength(4);
    await page.getByRole("button", { name: "Abrir como animación" }).click();
    await dialog(app).getByRole("button", { name: "Abrir 3 frames" }).click();
    await expect.poll(() => app.state("s => s.docs.map(d => [d.name, d.meta.layers.length, d.meta.frames.length])")).toEqual([["Sin título 1", 1, 1], ["correr", 1, 3]]);
  });

  test("F36-E2 de medidas distintas: el sprite es el mayor y cada una va centrada", async ({ app }) => {
    await choose(app, [file("a.png", RED, 6, 2), file("b.png", BLUE, 2, 6)]);
    await expect(dialog(app).getByText("el sprite será de 6×6 píxeles y cada una irá centrada")).toBeVisible();
    await dialog(app).getByRole("button", { name: "Abrir 2 frames" }).click();
    await expect.poll(() => names(app)).toEqual(["Sin título 1"]);
    expect([await app.pick(0, 2, 0), await app.pick(0, 0, 0), await app.pick(2, 0, 1), await app.pick(0, 2, 1)]).toEqual([HEX.r, HEX.no, HEX.b, HEX.no]);
  });

  test("F36-E3 nombres sin relación o números repetidos no son una secuencia", async ({ app }) => {
    await choose(app, [file("a1.png", RED), file("b2.png", BLUE), file("c.png", GREEN)], "abrir…");
    await expect.poll(() => names(app)).toEqual(["a1.png", "b2.png", "c.png"]);
    await expect(dialog(app)).toHaveCount(0);
  });

  test("F36-E4 Cancelar no abre nada", async ({ app }) => {
    await choose(app, RUN);
    await dialog(app).getByRole("button", { name: "Cancelar" }).click();
    await expect(dialog(app)).toBeHidden();
    expect(await names(app)).toEqual([]);
  });

  test("F36-N1 una dañada se deja fuera y se dice", async ({ app, page }) => {
    await choose(app, [...RUN, { ...file("correr-3.png", RED), buffer: Buffer.from("hola") }]);
    await expect(page.getByText("No se pudo abrir correr-3.png.", { exact: true })).toBeVisible();
    await expect(dialog(app).getByRole("button", { name: "Abrir 3 frames" })).toBeVisible();
  });

  test("F36-N2 una sola imagen no es una animación", async ({ app, page }) => {
    await choose(app, [RUN[0]]);
    await expect(page.getByText("Elige varias imágenes a la vez.", { exact: true })).toBeVisible();
    expect(await names(app)).toEqual([]);
  });
});
