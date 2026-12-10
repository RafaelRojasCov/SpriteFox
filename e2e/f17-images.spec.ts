import { deflateSync, crc32 } from "node:zlib";
import { test, expect, type App } from "./fixtures";

/** PNG RGBA de un solo color. */
function png(w: number, h: number, rgba: number[]) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: w }, () => Buffer.from(rgba))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array(h).fill(row)))), chunk("IEND", Buffer.alloc(0))]);
}
const file = (name: string, w: number, h: number, c: number[]) => ({ name, mimeType: "image/png", buffer: png(w, h, c) });
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];

async function drop(app: App, files: ReturnType<typeof file>[]) {
  await app.page.evaluate((list) => {
    const dt = new DataTransfer();
    for (const f of list) dt.items.add(new File([new Uint8Array(f.bytes)], f.name, { type: f.type }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, files.map((f) => ({ name: f.name, type: f.mimeType, bytes: [...f.buffer] })));
}
const command = async (app: App, name: string) => {
  await app.key("Meta+k");
  await app.page.keyboard.type(name);
  await app.page.keyboard.press("Enter");
};

test.describe("F17 Imágenes como capas", () => {
  test("F17-H1 soltar varias PNG en el lienzo: cada una en su capa, por nombre", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await drop(app, [file("10-cara.png", 2, 2, BLUE), file("2-cuerpo.png", 8, 8, RED)]);
    await expect(page.getByText("2 imágenes, cada una en su capa", { exact: true })).toBeVisible();
    expect((await app.meta()).layers.map((l) => l.name)).toEqual(["Capa 1", "2-cuerpo", "10-cara"]);
    expect([await app.pick(0, 0), await app.pick(3, 3), await app.pick(5, 5)]).toEqual(["#ff0000ff", "#0000ffff", "#ff0000ff"]);
    expect(await app.axe("F17")).toEqual([]);
    await app.key("Meta+z");
    expect((await app.meta()).layers).toHaveLength(1);
  });

  test("F17-H2 desde el menú, sin nada abierto: un sprite nuevo con sus capas", async ({ app, page }) => {
    const chooser = page.waitForEvent("filechooser");
    await command(app, "imágenes como capas");
    await (await chooser).setFiles([file("a.png", 4, 2, RED), file("b.png", 2, 6, BLUE)]);
    await expect.poll(() => app.state("s => s.docs.length")).toBe(1);
    const m = await app.meta();
    expect([m.width, m.height, m.dirty, ...m.layers.map((l) => l.name)]).toEqual([4, 6, false, "a", "b"]);
  });

  test("F17-E1 «Abrir aparte» deshace y la abre en su pestaña", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await drop(app, [file("nave.png", 4, 4, RED)]);
    await page.getByRole("button", { name: "Abrir aparte" }).click();
    expect(await app.state("s => s.docs.map(d => [d.name, d.meta.layers.length])")).toEqual([["Sin título 1", 1], ["nave.png", 1]]);
  });

  test("F17-E2 en un sprite con sub-píxeles, un píxel sigue siendo un píxel", async ({ app }) => {
    await app.newSprite(8, 8, { sub: "2×2" });
    await drop(app, [file("punto.png", 1, 1, RED)]);
    await expect.poll(() => app.pick(6, 6)).toBe("#ff0000ff");
    expect([await app.pick(7, 7), await app.pick(8, 8)]).toEqual(["#ff0000ff", "#00000000"]);
  });

  test("F17-N1 un archivo que no es PNG no rompe nada", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await drop(app, [{ name: "roto.png", mimeType: "image/png", buffer: Buffer.from("hola") }, file("bien.png", 1, 1, RED)]);
    await expect(page.getByText("No se pudo abrir roto.png.", { exact: true })).toBeVisible();
    expect((await app.meta()).layers).toHaveLength(2);
  });

  test("F17-N2 sin nada abierto, soltar abre cada archivo en su pestaña", async ({ app }) => {
    await drop(app, [file("a.png", 4, 4, RED), file("b.png", 4, 4, BLUE)]);
    await expect.poll(() => app.state("s => s.docs.map(d => d.name)")).toEqual(["a.png", "b.png"]);
  });
});
