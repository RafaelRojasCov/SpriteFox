import { test, expect, FG, type App } from "./fixtures";

/** F23: copiar y pegar frames, capas y cels, en el mismo sprite y entre sprites. */

const RED = "#ff0000ff";
const status = (app: App) => app.state<string>("s => s.status");
const names = async (app: App) => (await app.meta()).layers.map((l) => l.name);
const frames = async (app: App) => (await app.meta()).frames.map((f) => f.duration_ms);
const frame = (app: App, n: number) => app.page.getByRole("toolbar", { name: "Frames" }).getByRole("button", { name: new RegExp(`^Frame ${n},`) });
const cel = (app: App, layer: string, n: number) => app.page.getByRole("gridcell", { name: new RegExp(`^${layer}, frame ${n},`) });
const row = (app: App, name: string) => app.page.getByRole("button", { name, exact: true });

async function menu(app: App, on: ReturnType<typeof frame>, item: string | RegExp) {
  await on.click({ button: "right" });
  await app.page.getByRole("menuitem", { name: item }).click();
  await expect(app.page.getByRole("menu")).toBeHidden();
}

const fg = (app: App, c: string) => app.page.evaluate((c) => (window as any).__spritefox.useApp.setState({ fg: c }), c);

/** Dos frames: verde en (1,1) y rojo en (2,2); 250 ms el segundo. */
async function two(app: App, size = 8) {
  await app.newSprite(size, size);
  await app.click(1, 1);
  await app.key("Alt+Shift+n");
  await fg(app, "#ff0000");
  await app.click(2, 2);
  await app.page.evaluate(() => {
    const s = (window as any).__spritefox.useApp.getState();
    s.docs.at(-1).engine.frame_set_duration(1, 250);
  });
}

test.describe("F23 Copiar y pegar frames, capas y cels", () => {
  test("F23-H1 unos frames, de un sprite a otro", async ({ app, page }) => {
    await two(app);
    await frame(app, 1).click();
    await frame(app, 2).click({ modifiers: ["Shift"] });
    await app.key("Meta+c");
    expect(await status(app)).toContain("2 frames");
    await app.newSprite(8, 8);
    await app.key("Meta+v");
    expect(await frames(app)).toEqual([100, 100, 250]);
    expect([await app.pick(1, 1, 1), await app.pick(2, 2, 2), await app.pick(1, 1, 0)]).toEqual([FG, RED, "#00000000"]);
    // Quedan elegidos, y entra como un solo paso.
    expect(await app.doc()).toMatchObject({ frame: 1, range: [1, 2] });
    await app.key("Meta+z");
    expect(await frames(app)).toEqual([100]);
    await app.key("Meta+Shift+z");
    expect(await frames(app)).toEqual([100, 100, 250]);
    await expect(page.getByRole("img", { name: /lienzo/i })).toBeVisible();
  });

  test("F23-H2 el menú de un frame: copiar y pegar detrás", async ({ app }) => {
    await two(app);
    await frame(app, 1).click({ button: "right" });
    await expect(app.page.getByRole("menuitem", { name: "Pegar frames detrás" })).toBeDisabled();
    await app.page.getByRole("menuitem", { name: "Copiar frame" }).click();
    await menu(app, frame(app, 2), "Pegar detrás 1 frame");
    expect(await frames(app)).toEqual([100, 250, 100]);
    expect(await app.pick(1, 1, 2)).toBe(FG);
    expect((await app.doc()).frame).toBe(2);
  });

  test("F23-H3 una capa con toda su animación, a otro sprite de otro tamaño", async ({ app }) => {
    await two(app);
    await menu(app, row(app, "Capa 1"), "Copiar capa");
    await app.newSprite(12, 12);
    await app.key("Meta+v");
    expect(await names(app)).toEqual(["Capa 1", "Capa 1"]);
    expect((await frames(app)).length).toBe(2);
    // 8×8 centrado en 12×12.
    expect([await app.pick(3, 3, 0), await app.pick(4, 4, 1)]).toEqual([FG, RED]);
    expect((await app.doc()).layer).toBe((await app.meta()).layers[1].id);
    expect(await status(app)).toContain("1 frame");
  });

  test("F23-H4 duplicar una capa con ⌘J", async ({ app }) => {
    await two(app);
    await app.key("Meta+j");
    expect(await names(app)).toEqual(["Capa 1", "Capa 1 copia"]);
    expect((await app.doc()).layer).toBe((await app.meta()).layers[1].id);
    await app.key("e");
    await app.click(2, 2);
    expect(await app.pick(2, 2)).toBe(RED); // la de abajo sigue
    await app.key("Meta+z");
    await app.key("Meta+z");
    expect(await names(app)).toEqual(["Capa 1"]);
  });

  test("F23-H5 un cel, a otra capa y otro frame", async ({ app }) => {
    await two(app);
    await app.key("Shift+n");
    await menu(app, cel(app, "Capa 1", 1), "Copiar cel");
    await menu(app, cel(app, "Capa 2", 2), "Pegar aquí 1 cel");
    await expect(cel(app, "Capa 2", 2)).toHaveAccessibleName(/con contenido/);
    expect([await app.pick(1, 1, 1), await app.pick(2, 2, 1)]).toEqual([FG, RED]);
    const d = await app.doc();
    expect([d.frame, d.layer]).toEqual([1, (await app.meta()).layers[1].id]);
  });

  test("F23-E1 lo último copiado es lo que se pega", async ({ app }) => {
    await two(app);
    await menu(app, frame(app, 2), "Copiar frame");
    await app.key("Meta+a");
    await app.key("Meta+c");
    await app.key("Meta+v");
    expect((await frames(app)).length).toBe(2);
    expect(await app.state("s => !!s.docs[0].meta.floating")).toBe(true);
    await app.key("Escape");
    await app.key("Meta+d");
    await menu(app, frame(app, 2), "Copiar frame");
    await app.key("Meta+v");
    expect((await frames(app)).length).toBe(3);
  });

  test("F23-E2 con una selección, ⌘C copia sus píxeles aunque haya frames elegidos", async ({ app }) => {
    await two(app);
    await frame(app, 1).click();
    await frame(app, 2).click({ modifiers: ["Shift"] });
    await app.key("Meta+a");
    await app.key("Meta+c");
    expect(await status(app)).toBe("Copiado: 8×8 px");
  });

  test("F23-E3 cortar frames, pero no todos", async ({ app }) => {
    await two(app);
    await app.key("Alt+n");
    await frame(app, 1).click();
    await frame(app, 2).click({ modifiers: ["Shift"] });
    await app.key("Meta+x");
    expect(await frames(app)).toEqual([250]);
    await app.key("Meta+v");
    expect(await frames(app)).toEqual([250, 100, 250]);
    await frame(app, 1).click();
    await frame(app, 3).click({ modifiers: ["Shift"] });
    await app.key("Meta+x");
    expect((await frames(app)).length).toBe(3);
    expect(await status(app)).toContain("al menos uno");
  });

  test("F23-E4 lo copiado sobrevive al cerrar el sprite de origen", async ({ app, page }) => {
    await two(app);
    await menu(app, row(app, "Capa 1"), "Copiar capa");
    await page.evaluate(() => {
      const { useApp } = (window as any).__spritefox;
      useApp.setState({ docs: [], activeId: null });
    });
    await app.newSprite(8, 8);
    await app.key("Meta+v");
    expect(await app.pick(2, 2, 1)).toBe(RED);
  });

  test("F23-E5 a un sprite con sub-píxeles, cada píxel ocupa su bloque", async ({ app }) => {
    await two(app);
    await menu(app, frame(app, 1), "Copiar frame");
    await app.newSprite(8, 8, { sub: "3×3" });
    await app.key("Meta+v");
    expect([await app.pick(3, 3, 1), await app.pick(5, 5, 1), await app.pick(6, 5, 1)]).toEqual([FG, FG, "#00000000"]);
  });

  test("F23-E6 varias capas elegidas y un grupo", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Shift+n");
    await app.click(2, 2);
    await row(app, "Capa 1").click({ modifiers: ["Shift"] });
    await menu(app, row(app, "Capa 2"), "Duplicar 2 capas");
    expect(await names(app)).toEqual(["Capa 1", "Capa 2", "Capa 1 copia", "Capa 2 copia"]);
    await app.key("Meta+g");
    expect(await names(app)).toHaveLength(5);
    await menu(app, row(app, "Grupo 1"), "Duplicar el grupo");
    expect(await names(app)).toHaveLength(8);
  });

  test("F23-E7 el menú de una celda, con el teclado", async ({ app, page }) => {
    await two(app);
    await cel(app, "Capa 1", 2).focus();
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menuitem", { name: "Copiar cel" }).click();
    expect(await status(app)).toContain("1 cel");
  });

  test("F23-N1 pegar cels en una capa bloqueada avisa y no cambia nada", async ({ app, page }) => {
    await two(app);
    await menu(app, cel(app, "Capa 1", 1), "Copiar cel");
    await page.getByRole("button", { name: /Bloquear|bloquea/ }).first().click();
    const before = (await app.meta()).revision;
    await app.key("Meta+v");
    expect((await app.meta()).revision).toBe(before);
    expect(await status(app)).toMatch(/bloquead/);
  });
});
