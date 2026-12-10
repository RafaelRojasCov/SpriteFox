import { test, expect, type App } from "./fixtures";
import { png } from "./png";

const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255];
const HEX = { r: "#ff0000ff", b: "#0000ffff", no: "#00000000" };
/** Otra app copia una imagen: mitad izquierda roja, mitad derecha azul. */
const copyElsewhere = (app: App, w: number, h: number) =>
  app.page.evaluate((b) => void ((window as any).__clip.image = b), [...png(w, h, (x) => (x < w / 2 ? RED : BLUE))]);
/** Las imágenes que SpriteFox ha dejado en el portapapeles: ancho, alto y primer píxel. */
const wrote = (app: App) =>
  app.page.evaluate(() => (window as any).__clip.wrote.map((b: number[]) => {
    const e = (window as any).__spritefox.Engine.open(new Uint8Array(b), 1);
    const m = JSON.parse(e.meta());
    return [m.width, m.height, e.pick(0, 0, 0)];
  }));
const floating = (app: App) => app.state<any>("s => s.docs.find(d => d.id === s.activeId).meta.floating");
const docs = (app: App) => app.state<any[]>("s => s.docs.map(d => [d.name, d.meta.width, d.meta.height, d.meta.dirty])");
const command = async (app: App, name: string) => {
  await app.key("Meta+k");
  await app.page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
  await app.page.keyboard.type(name);
  await app.page.keyboard.press("Enter");
};

test.describe("F37 Portapapeles del sistema", () => {
  test("F37-H1 pegar una imagen de otra app: flota centrada y Intro la deja", async ({ app }) => {
    await app.newSprite(8, 8);
    await copyElsewhere(app, 4, 2);
    await app.key("Meta+v");
    await expect.poll(async () => { const f = await floating(app); return f && [f.x, f.y, f.w, f.h]; }).toEqual([2, 3, 4, 2]);
    await app.key("Enter");
    expect([await app.pick(2, 3), await app.pick(5, 4), await app.pick(1, 3), await app.pick(2, 5)]).toEqual([HEX.r, HEX.b, HEX.no, HEX.no]);
    expect((await app.meta()).undo_label).toBe("pegar");
  });

  test("F37-H2 sin nada abierto, pegar crea un sprite de su tamaño, sin guardar", async ({ app, page }) => {
    await expect(page.getByText("⌘V pegar una imagen")).toBeVisible();
    await copyElsewhere(app, 6, 4);
    await app.key("Meta+v");
    await expect.poll(() => docs(app)).toEqual([["Sin título 1", 6, 4, true]]);
    expect([await app.pick(0, 0), await app.pick(5, 3)]).toEqual([HEX.r, HEX.b]);
    expect(await floating(app)).toBeFalsy();
  });

  test("F37-H3 copiar en SpriteFox deja la imagen para las demás apps", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(2, 2);
    await app.key("m");
    await app.drag([2, 2], [4, 3]);
    await app.key("Meta+c");
    await expect.poll(() => wrote(app)).toEqual([[3, 2, await app.pick(2, 2)]]);
  });

  test("F37-H4 «Nuevo sprite con lo copiado», de otra app o de SpriteFox", async ({ app }) => {
    await app.newSprite(8, 8);
    await copyElsewhere(app, 5, 3);
    await command(app, "nuevo sprite con lo copiado");
    await expect.poll(async () => (await docs(app)).at(-1)).toEqual(["Sin título 2", 5, 3, true]);
    await app.drag([0, 0], [1, 0]);
    await app.key("m");
    await app.drag([0, 0], [1, 1]);
    await app.key("Meta+c");
    await command(app, "nuevo sprite con lo copiado");
    await expect.poll(async () => (await docs(app)).at(-1)).toEqual(["Sin título 3", 2, 2, true]);
    expect(await app.pick(0, 1)).toBe(HEX.r);
  });

  test("F37-E1 lo último que se copió manda: lo de SpriteFox, si fue después", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(0, 0);
    await copyElsewhere(app, 4, 4);
    await app.key("m");
    await app.drag([0, 0], [1, 1]);
    await app.key("Meta+c");
    await app.key("Meta+v");
    await expect.poll(async () => (await floating(app))?.w).toBe(2);
  });

  test("F37-E2 mayor que el lienzo: se pega y ofrece abrirla aparte", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await copyElsewhere(app, 20, 10);
    await app.key("Meta+v");
    await expect(page.getByText("La imagen (20×10) es mayor que el lienzo (8×8)", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Abrir aparte" }).click();
    await expect.poll(() => docs(app)).toEqual([["Sin título 1", 8, 8, false], ["Sin título 2", 20, 10, true]]);
  });

  test("F37-E3 con sub-píxeles, un píxel es un píxel; a la medida del lienzo fino, un sub-píxel", async ({ app }) => {
    await app.newSprite(8, 8, { sub: "2×2" });
    await copyElsewhere(app, 2, 2);
    await app.key("Meta+v");
    await expect.poll(async () => (await floating(app))?.w).toBe(4);
    await app.key("Escape");
    await copyElsewhere(app, 16, 16);
    await app.key("Meta+v");
    await expect.poll(async () => { const f = await floating(app); return f && [f.x, f.w]; }).toEqual([0, 16]);
  });

  test("F37-E4 varias capas copiadas: una imagen fuera; en un sprite nuevo, sus capas", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(0, 0);
    await app.key("Shift+n");
    await app.click(1, 0);
    await page.evaluate(() => {
      const s = (window as any).__spritefox.useApp;
      s.setState({ docs: s.getState().docs.map((d: any) => ({ ...d, layers: d.meta.layers.map((l: any) => l.id) })) });
    });
    const n = (await app.meta()).layers.length;
    expect(n).toBe(2);
    await app.key("Meta+c");
    await expect.poll(async () => (await wrote(app)).length).toBe(1);
    await command(app, "nuevo sprite con lo copiado");
    await expect.poll(async () => (await docs(app)).length).toBe(2);
    expect((await app.meta()).layers).toHaveLength(2);
  });

  test("F37-E5 en un campo de texto, ⌘V es del campo", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await copyElsewhere(app, 4, 4);
    await page.getByRole("complementary", { name: "Color" }).getByLabel("Hex").focus();
    await page.keyboard.press("Meta+v");
    await page.waitForTimeout(150);
    expect(await floating(app)).toBeFalsy();
  });

  test("F37-N1 sin nada que pegar, lo dice", async ({ app, page }) => {
    await app.key("Meta+v");
    await expect(page.getByText("No hay ninguna imagen copiada.", { exact: true })).toBeVisible();
    await app.newSprite(8, 8);
    await app.key("Meta+v");
    await expect(page.getByText("No hay nada copiado todavía", { exact: true })).toBeVisible();
  });

  test("F37-N2 una imagen dañada o una capa bloqueada no rompen nada", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.evaluate(() => void ((window as any).__clip.image = [1, 2, 3]));
    await app.key("Meta+v");
    await expect(page.getByText("No hay nada copiado todavía", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^Bloquear/ }).first().click();
    await copyElsewhere(app, 20, 20);
    await app.key("Meta+v");
    await page.waitForTimeout(150);
    expect([await floating(app), (await app.meta()).undo_label]).not.toContain("pegar");
    expect(await floating(app)).toBeFalsy();
    await expect(page.getByRole("button", { name: "Abrir aparte" })).toHaveCount(0);
  });

  test("F37-N3 copiar algo vacío no borra lo que había fuera", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.key("Meta+c");
    await app.page.waitForTimeout(150);
    expect(await wrote(app)).toEqual([]);
  });
});
