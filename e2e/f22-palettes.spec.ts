import { readFileSync } from "node:fs";
import { test, expect, type App } from "./fixtures";
import { png } from "./png";

const command = async (app: App, name: string) => {
  await app.key("Meta+k");
  await app.page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
  await app.page.keyboard.type(name);
  await app.page.keyboard.press("Enter");
};
async function load(app: App, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = app.page.waitForEvent("filechooser");
  await command(app, "cargar paleta");
  await (await chooser).setFiles(file);
}
const text = (name: string, s: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(s) });

test.describe("F22 Cargar y guardar paletas", () => {
  test("F22-H1 una incluida, desde Editar paleta, y se deshace", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const before = (await app.meta()).palette;
    await app.key("F4");
    const dlg = page.getByRole("dialog", { name: "Editar paleta" });
    await dlg.getByRole("button", { name: "Cargar…" }).click();
    const pop = page.getByRole("dialog", { name: "Cargar una paleta" });
    await expect(pop).toBeVisible();
    expect(await app.axe("S11")).toEqual([]);
    await pop.getByRole("button", { name: /^Game Boy/ }).click();
    expect((await app.meta()).palette).toEqual(["#0f380fff", "#306230ff", "#8bac0fff", "#9bbc0fff"]);
    await expect(page.getByText("Paleta Game Boy, 4 colores", { exact: true })).toBeVisible();
    // La entrada elegida sigue existiendo
    await expect(dlg.getByRole("button", { name: /^Cambiar el color [0-3]$/ })).toBeVisible();
    await dlg.getByRole("button", { name: "Cerrar" }).click();
    await app.key("Meta+z");
    expect((await app.meta()).palette).toEqual(before);
  });

  test("F22-H2 de un archivo .gpl, .pal, .hex o una PNG", async ({ app }) => {
    await app.newSprite(8, 8);
    const pal = async () => (await app.meta()).palette;
    await load(app, text("a.gpl", "GIMP Palette\nName: a\n#\n255 0 0\tRojo\n  0 0 255\tAzul\n"));
    await expect.poll(pal).toEqual(["#ff0000ff", "#0000ffff"]);
    await load(app, text("b.pal", "JASC-PAL\r\n0100\r\n1\r\n1 2 3\r\n"));
    await expect.poll(pal).toEqual(["#010203ff"]);
    await load(app, text("c.hex", "ff8000\n00ff00\n"));
    await expect.poll(pal).toEqual(["#ff8000ff", "#00ff00ff"]);
    await load(app, { name: "d.png", mimeType: "image/png", buffer: png(2, 1, (x) => [x * 255, 7, 7, 255]) });
    await expect.poll(pal).toEqual(["#000707ff", "#ff0707ff"]);
  });

  test("F22-H3 guardarla y volver a cargarla", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const before = (await app.meta()).palette;
    const dl = page.waitForEvent("download");
    await command(app, "guardar paleta");
    const file = await dl;
    expect(file.suggestedFilename()).toMatch(/\.gpl$/);
    const buffer = readFileSync((await file.path())!);
    expect(buffer.toString()).toMatch(/^GIMP Palette\n/);
    await load(app, text("c.hex", "ff8000"));
    await expect.poll(async () => (await app.meta()).palette.length).toBe(1);
    await load(app, { name: "x.gpl", mimeType: "text/plain", buffer });
    await expect.poll(async () => (await app.meta()).palette).toEqual(before);
  });

  test("F22-E1 en indexado, los píxeles pasan al color más parecido", async ({ app }) => {
    await app.newSprite(8, 8, { mode: "Indexado", bg: "Negro" });
    expect(await app.pick(1, 1)).toBe("#000000ff");
    await load(app, text("c.hex", "101010\nffffff"));
    await expect.poll(() => app.pick(1, 1)).toBe("#101010ff");
  });

  test("F22-N1 un archivo que no es una paleta avisa y no cambia nada", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const before = (await app.meta()).palette;
    await load(app, text("notas.hex", "hola"));
    await expect(page.getByText(/^No se pudo cargar notas\.hex\./).first()).toBeVisible();
    expect((await app.meta()).palette).toEqual(before);
  });
});
