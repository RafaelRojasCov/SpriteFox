import { test, expect, type App } from "./fixtures";

/** F40: mover, transformar y borrar en varios frames a la vez. */

/** Los píxeles pintados de cada frame, como "x,y". */
const painted = (app: App, n = 8) =>
  app.page.evaluate((n) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    return d.meta.frames.map((_: unknown, f: number) => {
      const out: string[] = [];
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!d.engine.pick(f, x, y).endsWith("00")) out.push(`${x},${y}`);
      return out.join(" ");
    });
  }, n);
const frameButton = (app: App, f: number) => app.page.getByRole("button", { name: new RegExp(`^Frame ${f},`) });
/** Elige los frames a–b, empezando a contar en 1. */
async function choose(app: App, a: number, b: number) {
  await frameButton(app, a).click();
  await frameButton(app, b).click({ modifiers: ["Shift"] });
}
/** Tres frames con un punto en (1, 1), (2, 1) y (3, 1). */
async function three(app: App) {
  await app.newSprite(8, 8);
  await app.click(1, 1);
  for (const x of [2, 3]) {
    await app.key("Alt+Shift+n");
    await app.click(x, 1);
  }
  expect(await painted(app)).toEqual(WAS);
}
const WAS = ["1,1", "2,1", "3,1"];
const undoLabel = async (app: App) => (await app.meta()).undo_label;
/** ⌘T, y el teclado pasa al lienzo. */
async function transform(app: App) {
  await app.key("Meta+t");
  await onCanvas(app);
}
const onCanvas = (app: App) => app.page.waitForFunction(() => document.activeElement?.hasAttribute("data-canvas"));
const label = (app: App, text: string) => app.page.getByText(text, { exact: true });

test.describe("F40 Varios cels a la vez", () => {
  test("F40-H1 lo seleccionado se mueve en todos los frames elegidos, en un paso", async ({ app }) => {
    await three(app);
    await choose(app, 1, 2);
    await app.key("m");
    await expect(label(app, "En los frames 1–2")).toBeVisible();
    await app.drag([0, 0], [4, 2]);
    await app.drag([1, 1], [3, 5]);
    // Mientras flota, se ve en el frame actual.
    expect((await painted(app)).slice(1)).toEqual(WAS.slice(1));
    await app.key("Enter");
    expect(await painted(app)).toEqual(["3,5", "4,5", "3,1"]);
    expect(await undoLabel(app)).toBe("mover selección");
    expect((await app.doc()).range).toEqual([0, 1]);
    await app.key("Meta+z");
    expect(await painted(app)).toEqual(WAS);
  });

  test("F40-H2 ⌘T transforma lo dibujado sin seleccionarlo antes", async ({ app, page }) => {
    await three(app);
    await choose(app, 1, 3);
    await transform(app);
    const t = (await app.meta()).floating!;
    expect([t.x, t.y, t.w, t.h]).toEqual([1, 1, 3, 1]);
    expect(await app.axe("transformar varios")).toEqual([]);
    // Media vuelta, desde la barra.
    const angle = page.getByRole("spinbutton", { name: "Ángulo" });
    await angle.fill("180");
    await angle.press("Tab");
    await page.getByRole("button", { name: /^Aplicar/ }).click();
    expect(await painted(app)).toEqual(["3,1", "2,1", "1,1"]);
  });

  test("F40-H3 la herramienta Mover lleva los cels de todos los elegidos", async ({ app }) => {
    await three(app);
    await choose(app, 2, 3);
    await app.key("v");
    await app.drag([5, 5], [6, 7]);
    expect(await painted(app)).toEqual(["1,1", "3,3", "4,3"]);
    expect(await undoLabel(app)).toBe("mover cels");
    await app.key("Meta+z");
    expect(await painted(app)).toEqual(WAS);
  });

  test("F40-H4 voltear, borrar y las flechas, en todos", async ({ app }) => {
    await three(app);
    await choose(app, 1, 3);
    await app.key("Shift+v");
    expect(await painted(app)).toEqual(["1,6", "2,6", "3,6"]);
    await expect(app.page.getByText("Volteado en los frames 1–3", { exact: true }).first()).toBeVisible();
    await app.key("Meta+z");
    await app.key("m");
    await app.drag([0, 0], [2, 2]);
    await app.key("ArrowDown");
    await app.key("ArrowDown");
    await app.key("Enter");
    expect(await painted(app)).toEqual(["1,3", "2,3", "3,1"]);
    await app.key("Meta+z");
    await app.key("Backspace");
    expect(await painted(app)).toEqual(["", "", "3,1"]);
    await app.key("Meta+z");
    await app.key("Meta+d");
    await app.key("Backspace");
    expect(await painted(app)).toEqual(["", "", ""]);
    expect(await undoLabel(app)).toBe("borrar cels");
    await app.key("Meta+z");
    expect(await painted(app)).toEqual(WAS);
  });

  test("F40-H5 desde el menú de una celda, con varias capas", async ({ app, page }) => {
    await three(app);
    await app.key("Shift+n");
    await app.click(6, 6);
    await page.getByRole("list", { name: "Capas" }).getByText("Capa 1").click({ modifiers: ["Shift"] });
    await choose(app, 2, 3);
    await page.getByRole("gridcell", { name: /^Capa 1, frame 2/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Transformar 4 cels/ }).click();
    await expect.poll(async () => (await app.meta()).floating).not.toBeNull();
    await onCanvas(app);
    await app.key("ArrowUp");
    await app.key("Enter");
    expect(await painted(app)).toEqual(["1,1", "2,0", "3,0 6,5"]);
  });

  test("F40-E6 aunque el menú tarde en cerrarse, el teclado acaba en el lienzo", async ({ app, page }) => {
    await three(app);
    await page.getByRole("gridcell", { name: /^Capa 1, frame 2/ }).click({ button: "right" });
    // Un ordenador ocupado: lo que se deja para «ahora mismo» tarda.
    await page.evaluate(() => {
      const now = window.setTimeout;
      (window as any).setTimeout = (fn: () => void, ms = 0, ...args: unknown[]) => now(fn, ms || 200, ...args);
    });
    await page.getByRole("menuitem", { name: /^Transformar/ }).click();
    await expect.poll(async () => (await app.meta()).floating).not.toBeNull();
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => document.activeElement?.hasAttribute("data-canvas"))).toBe(true);
  });

  test("F40-E1 Esc lo cancela en todos, y cambiar de frame lo suelta", async ({ app }) => {
    await three(app);
    await choose(app, 1, 3);
    await transform(app);
    await app.key("ArrowDown");
    await app.key("Escape");
    expect(await painted(app)).toEqual(WAS);
    await transform(app);
    await app.key("ArrowDown");
    await app.key(".");
    await expect.poll(() => painted(app)).toEqual(["1,2", "2,2", "3,2"]);
  });

  test("F40-E2 elegir otros frames con algo flotando lo suelta en los de antes", async ({ app }) => {
    await three(app);
    await choose(app, 1, 2);
    await transform(app);
    await app.key("ArrowDown");
    await frameButton(app, 3).click({ modifiers: ["Shift"] });
    await expect.poll(() => painted(app)).toEqual(["1,2", "2,2", "3,1"]);
  });

  test("F40-E3 sin frames elegidos, solo el actual", async ({ app }) => {
    await three(app);
    await transform(app);
    await app.key("ArrowDown");
    await app.key("Enter");
    expect(await painted(app)).toEqual(["1,1", "2,1", "3,2"]);
    await expect(app.page.getByText(/^En los frames/)).toHaveCount(0);
  });

  test("F40-E4 los cels vinculados se mueven una sola vez", async ({ app, page }) => {
    await three(app);
    await choose(app, 1, 2);
    await page.evaluate(() => (window as any).__spritefox.execute("cel.link"));
    expect(await painted(app)).toEqual(["1,1", "1,1", "3,1"]);
    await choose(app, 1, 3);
    await app.key("v");
    await app.drag([5, 5], [6, 6]);
    expect(await painted(app)).toEqual(["2,2", "2,2", "4,2"]);
    await transform(app);
    await app.key("ArrowDown");
    await app.key("Enter");
    expect(await painted(app)).toEqual(["2,3", "2,3", "4,3"]);
  });

  test("F40-E5 una copia con ⌘ también va a todos", async ({ app }) => {
    await three(app);
    await choose(app, 1, 3);
    await app.key("m");
    await app.drag([0, 0], [4, 2]);
    await app.drag([1, 1], [1, 4], ["Meta"]);
    await app.key("Enter");
    expect(await painted(app)).toEqual(["1,1 1,4", "2,1 2,4", "3,1 3,4"]);
  });

  test("F40-N1 sin nada dibujado, o con la capa bloqueada, lo dice", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Meta+t");
    await expect(page.getByText("Aquí no hay nada dibujado que transformar", { exact: true }).first()).toBeVisible();
    await app.click(1, 1);
    await page.getByRole("button", { name: /^Bloquear/ }).first().click();
    await app.key("Meta+a");
    await app.key("Meta+t");
    await expect(page.getByText(/bloqueada/).first()).toBeVisible();
    expect((await app.meta()).floating ?? null).toBeNull();
  });
});
