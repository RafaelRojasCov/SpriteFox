import { test, expect, type App } from "./fixtures";
import type { Page } from "@playwright/test";

/** F48: presión de la tableta gráfica (S12). Sin tableta: los eventos del lápiz son simulados. */

type Point = [x: number, y: number, pressure: number];

/**
 * Un trazo de lápiz, en píxeles del sprite. `native`: como en la app de macOS,
 * donde el webview lo da por un ratón y la presión llega aparte, justo antes.
 */
async function pen(app: App, pts: Point[], { native = false, from = 0, up = true, button = 0 } = {}) {
  const at = [];
  for (const [x, y, p] of pts) at.push({ ...(await app.screen(x, y)), p });
  await app.page.evaluate(([at, native, from, up, button]) => {
    const c = document.querySelector("canvas[role=img]") as HTMLCanvasElement;
    c.setPointerCapture = () => {}; // Un puntero simulado no se puede capturar.
    const send = (type: string, q: { x: number; y: number; p: number }, b: number) => {
      const scale = (window as any).__spritefox.useApp.getState().uiScale;
      if (native && type !== "pointerup") (window as any).__spritefox.penSample(q.x * scale, q.y * scale, q.p);
      c.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, clientX: q.x, clientY: q.y,
        pointerType: native ? "mouse" : "pen", pressure: native ? 0 : q.p, button: b, buttons: type === "pointerup" ? 0 : button === 2 ? 2 : 1,
      }));
    };
    at.forEach((q, i) => send(i === 0 && from === 0 ? "pointerdown" : "pointermove", q, i === 0 ? button : -1));
    if (up) send("pointerup", at[at.length - 1], button);
  }, [at, native, from, up, button] as const);
  await app.page.waitForTimeout(50);
}

/** El alfa de lo pintado (0–255), por filas, en unidades finas. */
const alpha = (app: App, w: number, h: number): Promise<number[][]> =>
  app.page.evaluate(([w, h]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    return Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => parseInt(d.engine.pick(d.frame, x, y).slice(7), 16)));
  }, [w, h]);
/** Cuántos píxeles hay pintados en cada columna. */
const columns = async (app: App, w: number, h: number) => {
  const a = await alpha(app, w, h);
  return a[0].map((_, x) => a.filter((r) => r[x] > 0).length);
};
const set = (app: App, patch: object) => app.page.evaluate((p) => {
  const { useApp } = (window as any).__spritefox;
  const { pressure, ...rest } = p as any;
  useApp.setState((s: any) => ({ ...rest, pressure: { ...s.pressure, ...pressure } }));
}, patch);
const button = (page: Page) => page.getByRole("button", { name: /^Presión del lápiz/ });
const panel = (page: Page) => page.getByRole("dialog", { name: "Presión del lápiz" });

const GROW: Point[] = [[1, 4, 0], [4, 4, 0.25], [7, 4, 0.5], [10, 4, 0.75], [13, 4, 1]];

test.describe("F48 Presión de la tableta", () => {
  for (const native of [false, true]) {
    const how = native ? "con la presión del lado nativo" : "con la presión en el puntero";
    test(`F48-H1 el tamaño sigue la presión y se deshace en un paso (${how})`, async ({ app }) => {
      await app.newSprite(16, 9);
      await set(app, { brushSize: 5, pressure: { size: true } });
      await pen(app, GROW, { native });
      const c = await columns(app, 16, 9);
      expect([c[1], c[7], c[13]]).toEqual([1, 3, 5]);
      for (let x = 2; x < 14; x++) expect(c[x], `columna ${x} de ${c}`).toBeGreaterThanOrEqual(c[x - 1]);
      await app.key("Meta+z");
      expect(Math.max(...(await columns(app, 16, 9)))).toBe(0);
      expect((await app.meta()).undo_label).toBeNull();
    });

    test(`F48-H2 la opacidad sigue la presión, y repasar flojo no aclara (${how})`, async ({ app }) => {
      await app.newSprite(16, 9);
      await set(app, { pressure: { opacity: true, minOpacity: 20 } });
      await pen(app, [...GROW, [1, 4, 0]], { native });
      const row = (await alpha(app, 16, 9))[4];
      expect([row[1], row[7], row[13]]).toEqual([51, 153, 255]);
    });
  }

  test("F48-H3 se configura junto al pincel, viene apagada y se recuerda", async ({ app, page }) => {
    await app.newSprite(16, 9);
    await expect(button(page)).toHaveAccessibleName("Presión del lápiz: apagada");
    await button(page).click();
    await expect(panel(page)).toContainText("Con ratón o trackpad, todo sigue igual.");
    await panel(page).getByRole("switch", { name: "Tamaño" }).click();
    await expect(panel(page)).toContainText("elige un pincel mayor que el mínimo");
    await expect(panel(page)).toContainText("Aún no ha llegado la presión");
    await panel(page).getByRole("switch", { name: "Opacidad" }).click();
    await panel(page).getByLabel("Opacidad mínima").fill("40");
    await panel(page).getByLabel("Opacidad mínima").press("Enter");
    expect(await app.axe("S12 presión")).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(button(page)).toHaveAccessibleName("Presión del lápiz: tamaño y opacidad");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).pressure);
    expect(saved).toEqual({ size: true, opacity: true, minSize: 1, minOpacity: 40 });
    // Con el borrador también; con las formas, no.
    await app.key("e");
    await expect(button(page)).toBeVisible();
    await app.key("u");
    await expect(button(page)).toBeHidden();
  });

  test("F48-H4 tras un trazo, dice entre qué presiones fue", async ({ app, page }) => {
    await app.newSprite(16, 9);
    await set(app, { pressure: { size: true } });
    await pen(app, [[1, 1, 0.12], [5, 1, 0.8], [8, 1, 0.3]], { native: true });
    await button(page).click();
    await expect(panel(page)).toContainText("presión del 12 % al 80 %");
  });

  test("F48-H5 las órdenes de la búsqueda la encienden y abren sus opciones", async ({ app, page }) => {
    await app.newSprite(16, 9);
    await app.command("wacom grosor");
    expect(await app.state("s => s.pressure.size")).toBe(true);
    await app.command("Presión del lápiz: opacidad");
    expect(await app.state("s => s.pressure.opacity")).toBe(true);
    await app.command("Presión del lápiz: tamaño");
    expect(await app.state("s => s.pressure.size")).toBe(false);
    await app.key("u");
    await app.command("Presión del lápiz…");
    await expect(panel(page)).toBeVisible();
  });

  test("F48-E1 con ratón, todo sigue exactamente igual aunque esté encendida", async ({ app }) => {
    await app.newSprite(16, 9);
    await set(app, { brushSize: 3, toolOpacity: 128 });
    await app.drag([2, 2], [12, 6]);
    const before = await alpha(app, 16, 9);
    await app.key("Meta+z");
    await set(app, { pressure: { size: true, opacity: true } });
    await app.drag([2, 2], [12, 6]);
    expect(await alpha(app, 16, 9)).toEqual(before);
    // Y después de un lápiz, el ratón sigue siendo un ratón.
    await app.key("Meta+z");
    await pen(app, [[1, 1, 0], [3, 1, 0.1]], { native: true });
    await app.key("Meta+z");
    await app.drag([2, 2], [12, 6]);
    expect(await alpha(app, 16, 9)).toEqual(before);
  });

  test("F48-E2 apagada, un lápiz pinta como un ratón", async ({ app }) => {
    await app.newSprite(16, 9);
    await set(app, { brushSize: 5 });
    await pen(app, GROW);
    expect((await columns(app, 16, 9)).slice(1, 14)).toEqual(Array(13).fill(5));
  });

  test("F48-E3 apretar más sin moverse engorda el punto; aflojar no lo encoge", async ({ app }) => {
    await app.newSprite(9, 9);
    await set(app, { brushSize: 5, pressure: { size: true } });
    await pen(app, [[4, 4, 0], [4, 4, 0.6], [4, 4, 1], [4, 4, 0]], { native: true });
    expect(await columns(app, 9, 9)).toEqual([0, 0, 5, 5, 5, 5, 5, 0, 0]);
  });

  test("F48-E4 respeta simetría, mosaico, selección y sub-píxeles", async ({ app }) => {
    await app.newSprite(16, 9);
    await set(app, { brushSize: 3, pressure: { size: true } });
    await app.key("Shift+Meta+h");
    await pen(app, [[1, 4, 0], [6, 4, 1]]);
    let c = await columns(app, 16, 9);
    expect(c).toEqual([...c].reverse());
    expect([c[1], c[6]]).toEqual([1, 3]);
    await app.key("Meta+z");
    await app.key("Shift+Meta+h");

    await set(app, { tiled: "x" });
    await pen(app, [[-2, 4, 1], [-1, 4, 1]]);
    c = await columns(app, 16, 9);
    expect([c[14], c[15]]).toEqual([3, 3]);
    await app.key("Meta+z");
    await set(app, { tiled: "off" });

    await app.key("m");
    await app.drag([0, 4], [15, 4]);
    await app.key("b");
    await pen(app, [[2, 4, 1], [12, 4, 1]]);
    c = await columns(app, 16, 9);
    expect(Math.max(...c)).toBe(1);

    await app.newSprite(8, 8, { sub: "4×4" });
    await set(app, { unit: "subpixel" });
    await pen(app, [[2, 2, 0]]);
    expect((await columns(app, 32, 32)).reduce((a, b) => a + b)).toBe(1);
    await app.key("Meta+z");
    await set(app, { unit: "pixel" });
    await pen(app, [[2, 2, 0]]);
    expect((await columns(app, 32, 32)).reduce((a, b) => a + b)).toBe(16);
  });

  test("F48-E5 el borrador también la sigue, y el botón derecho pinta con el fondo", async ({ app }) => {
    await app.newSprite(8, 8, { bg: "Transparente" });
    await set(app, { brushSize: 5 });
    await app.drag([1, 3], [6, 3]);
    await set(app, { tool: "eraser", pressure: { size: true } });
    await pen(app, [[3, 3, 0]]);
    let c = await columns(app, 8, 8);
    expect([c[2], c[3], c[4]]).toEqual([5, 4, 5]);
    await set(app, { tool: "pencil" });
    await pen(app, [[3, 3, 0]], { button: 2 });
    expect(await app.pick(3, 3)).toBe("#000000ff");
    c = await columns(app, 8, 8);
    expect(c[3]).toBe(5);
  });

  test("F48-E6 con la interfaz ampliada, la presión nativa sigue cayendo en su sitio", async ({ app }) => {
    await app.newSprite(16, 9);
    await set(app, { brushSize: 5, pressure: { size: true }, uiScale: 1.5 });
    await pen(app, GROW, { native: true });
    const c = await columns(app, 16, 9);
    expect([c[1], c[7], c[13]]).toEqual([1, 3, 5]);
  });

  test("F48-E7 si se apaga a medio trazo, el trazo acaba bien", async ({ app }) => {
    await app.newSprite(16, 9);
    await set(app, { brushSize: 5, pressure: { size: true } });
    await pen(app, GROW.slice(0, 3), { up: false });
    await set(app, { pressure: { size: false } });
    await pen(app, GROW.slice(3), { from: 3 });
    const c = await columns(app, 16, 9);
    expect([c[1], c[13]]).toEqual([1, 5]);
    expect((await app.meta()).undo_label).toBe("trazo de lápiz");
  });

  test("F48-N1 unas preferencias viejas o un mínimo que no vale no rompen nada", async ({ app, page }) => {
    await app.newSprite(16, 9);
    expect(await app.state("s => s.pressure")).toEqual({ size: false, opacity: false, minSize: 1, minOpacity: 10 });
    await button(page).click();
    await panel(page).getByRole("switch", { name: "Tamaño" }).click();
    await panel(page).getByLabel("Tamaño mínimo").fill("99");
    await panel(page).getByLabel("Tamaño mínimo").press("Enter");
    await expect(page.getByText("Usa un valor entre 1 y 64.")).toBeVisible();
    expect(await app.state("s => s.pressure.minSize")).toBe(1);
    // Un mínimo mayor que el pincel no lo engorda.
    await page.keyboard.press("Escape");
    await set(app, { brushSize: 3, pressure: { minSize: 40 } });
    await pen(app, [[8, 4, 0]]);
    expect((await columns(app, 16, 9)).reduce((a, b) => a + b)).toBe(9);
  });
});
