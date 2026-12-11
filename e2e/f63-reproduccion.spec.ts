import { test, expect, type App } from "./fixtures";

/** F63: los botones de reproducción, en una barra entre el lienzo y la línea de tiempo. */

const NAMES = [/^Primer frame/, /^Frame anterior/, /^Reproducir \(|^Reproducir$/, /^Frame siguiente/, /^Último frame/];
const bar = (app: App) => app.page.getByRole("group", { name: "Reproducción" });
const button = (app: App, i: number) => bar(app).getByRole("button", { name: NAMES[i] });
const canvas = (app: App) => app.page.getByRole("img", { name: /lienzo/i });
const boxOf = async (l: ReturnType<App["page"]["locator"]>) => {
  const { x, y, width, height } = (await l.boundingBox())!;
  return { left: x, top: y, right: x + width, bottom: y + height, width, height };
};

/** La barra está al pie del lienzo, sobre la línea de tiempo, a todo lo ancho del lienzo y no más. */
async function placed(app: App) {
  const b = await boxOf(bar(app));
  const c = await boxOf(canvas(app));
  const tools = await boxOf(app.page.getByRole("navigation", { name: "Herramientas" }));
  const colors = await boxOf(app.page.getByRole("complementary", { name: "Color" }));
  const timeline = await boxOf(app.page.locator("[data-guide=timeline]"));
  expect(Math.abs(b.top - c.bottom), "pegada al lienzo, sin taparlo").toBeLessThanOrEqual(1);
  expect(Math.abs(b.bottom - timeline.top), "pegada a la línea de tiempo").toBeLessThanOrEqual(1);
  expect(Math.abs(b.left - tools.right), "empieza donde acaban las herramientas").toBeLessThanOrEqual(1);
  expect(Math.abs(b.right - colors.left), "acaba donde empieza el panel derecho").toBeLessThanOrEqual(1);
  expect(b.height).toBeGreaterThanOrEqual(36);
  expect(b.height).toBeLessThanOrEqual(40);
}

/** Al cambiar la ventana, las herramientas pasan a dos columnas un instante después: se espera a que se asiente. */
const inPlace = (app: App) => expect(() => placed(app)).toPass({ timeout: 10_000 });

async function three(app: App) {
  await app.newSprite(8, 8);
  for (let i = 0; i < 2; i++) await app.key("Alt+n");
  expect((await app.doc()).frame).toBe(2);
}

test.describe("F63 Barra de reproducción", () => {
  test("F63-H1 está entre el lienzo y la línea de tiempo, sin meterse bajo el panel derecho", async ({ app, page }) => {
    await three(app);
    await inPlace(app);
    await page.setViewportSize({ width: 960, height: 600 });
    await inPlace(app);
    await app.page.evaluate(() => (window as any).__spritefox.useApp.setState({ cells: "large" }));
    await inPlace(app);
    for (let i = 0; i < 5; i++) await expect(button(app, i)).toBeInViewport({ ratio: 1 });
  });

  test("F63-H2 los cinco botones van en fila, en su orden y desde la izquierda", async ({ app }) => {
    await three(app);
    const b = await boxOf(bar(app));
    const at = [];
    for (let i = 0; i < 5; i++) at.push(await boxOf(button(app, i)));
    expect(at[0].left - b.left).toBeLessThan(16);
    for (let i = 1; i < 5; i++) {
      expect(at[i].top).toBe(at[0].top);
      expect(at[i].left).toBeGreaterThanOrEqual(at[i - 1].right);
    }
    expect(at[4].right - b.left, "juntos, no repartidos por la barra").toBeLessThan(200);
  });

  test("F63-H3 cambian de frame, reproducen y detienen", async ({ app }) => {
    await three(app);
    await app.setDurations(60);
    const frame = async () => (await app.doc()).frame;
    await button(app, 0).click();
    expect(await frame()).toBe(0);
    await button(app, 3).click();
    expect(await frame()).toBe(1);
    await button(app, 4).click();
    expect(await frame()).toBe(2);
    await button(app, 1).click();
    expect(await frame()).toBe(1);
    await expect(button(app, 2)).toHaveAttribute("aria-pressed", "false");
    await button(app, 2).click();
    const stop = bar(app).getByRole("button", { name: /^Detener/ });
    await expect(stop).toHaveAttribute("aria-pressed", "true");
    await expect.poll(frame).not.toBe(1);
    await stop.click();
    await expect(button(app, 2)).toHaveAttribute("aria-pressed", "false");
    const still = await frame();
    await app.page.waitForTimeout(200);
    expect(await frame()).toBe(still);
  });

  test("F63-H4 la línea de tiempo se queda sin ellos y gana ese ancho", async ({ app, page }) => {
    await three(app);
    const timeline = page.locator("[data-guide=timeline]");
    for (const name of [...NAMES, /^Detener/]) await expect(timeline.getByRole("button", { name })).toHaveCount(0);
    const outer = await boxOf(timeline);
    const cells = await boxOf(timeline.locator(":scope > :last-child"));
    expect(outer.right - cells.right).toBeLessThanOrEqual(1);
  });

  test("F63-H5 el dibujo sale centrado en lo que queda de lienzo, y se pinta donde se hace clic", async ({ app }) => {
    await app.newSprite(8, 8);
    const c = await boxOf(canvas(app));
    const a = await app.screen(0, 0);
    const z = await app.screen(7, 7);
    expect(Math.abs((a.x + z.x) / 2 - (c.left + c.right) / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs((a.y + z.y) / 2 - (c.top + c.bottom) / 2)).toBeLessThanOrEqual(1);
    await app.click(7, 7);
    expect(await app.pick(7, 7)).toBe("#6fcf6aff");
    // Hasta el último píxel de lienzo es lienzo: con la vista bajada, se pinta junto a la barra.
    const b = await boxOf(bar(app));
    await app.page.evaluate((dy) => {
      const w = (window as any).__spritefox;
      const s = w.useApp.getState();
      const p = w.pans.get(s.activeId);
      w.pans.set(s.activeId, { x: p.x, y: p.y + dy });
    }, b.top - 3 - a.y);
    await app.page.mouse.click(a.x, b.top - 3);
    expect(await app.pick(0, 0)).toBe("#6fcf6aff");
  });

  test("F63-E3 un sprite nuevo cuenta con la barra: se abre con aire arriba y abajo", async ({ app }) => {
    await app.newSprite(45, 45);
    const c = await boxOf(canvas(app));
    const { zoom } = await app.doc();
    const a = await app.screen(0, 0);
    expect(a.y - zoom / 2 - c.top).toBeGreaterThanOrEqual(31);
  });

  test("F63-H6 las etiquetas emergentes salen hacia arriba, con su atajo", async ({ app, page }) => {
    await three(app);
    await button(app, 1).hover();
    const tip = page.locator("[data-radix-popper-content-wrapper]").filter({ hasText: "Frame anterior" });
    await expect(tip).toBeVisible();
    await expect(tip).toContainText(",");
    const t = await boxOf(tip);
    expect(t.bottom).toBeLessThanOrEqual((await boxOf(button(app, 1))).top);
  });

  test("F63-H7 la guía de primeros pasos no tapa la barra", async ({ app, page }) => {
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ guideSeen: false }));
    await app.newSprite(8, 8);
    const guide = page.getByRole("region", { name: "Primeros pasos" });
    await guide.getByRole("button", { name: "Siguiente" }).click();
    await expect(guide).toContainText("Anima");
    const clear = async () => (await boxOf(bar(app))).top - (await boxOf(guide)).bottom;
    expect(await clear()).toBeGreaterThanOrEqual(0);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ cells: "large" }));
    await expect.poll(clear).toBeGreaterThanOrEqual(0);
    // Sin atajo, la guía nombra el botón y dice dónde está.
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ keymap: { "frame.play": "" } }));
    await expect(guide).toContainText("el botón ▷, justo encima,");
  });

  test("F63-H8 con la vista previa anclada, las dos barras forman una sola franja", async ({ app, page }) => {
    await app.openSample();
    const set = (o: object) => page.evaluate((o) => (window as any).__spritefox.useApp.setState(o), o);
    const edges = (sel: string) => page.locator(sel).evaluate((el) => {
      const mid = (b: Element) => { const r = b.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
      const r = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      return { top: r.top, bottom: r.bottom, line: `${css.borderTopWidth} ${css.borderTopColor}`, back: getComputedStyle(el.closest(".bg-surface")!).backgroundColor, buttons: [...el.querySelectorAll("button:not([role=combobox])")].map(mid).every((m) => m === mid(el.querySelector("button")!)) && mid(el.querySelector("button")!) };
    });
    for (const [width, height, panelWidth] of [[1440, 900, 240], [1440, 901, 420], [960, 600, 240]]) {
      await page.setViewportSize({ width, height });
      const preview = await app.state<object>("s => s.preview");
      for (const dockH of [120, 173]) {
        await set({ panelWidth, preview: { ...preview, open: true, docked: true, dockH } });
        await expect.poll(async () => edges("[data-preview-zoom]"), `${width}×${height}, ${dockH}`).toEqual(await edges("[data-guide=playback]"));
      }
    }
    // Una línea de lado a lado, y sin nada en medio.
    const [a, b] = [(await page.locator("[data-guide=playback]").boundingBox())!, (await page.locator("[data-preview-zoom]").boundingBox())!];
    expect(b.x - (a.x + a.width)).toBeLessThanOrEqual(1);
  });

  test("F63-E1 con un solo frame no se puede reproducir, y los atajos siguen", async ({ app }) => {
    await app.newSprite(8, 8);
    await expect(button(app, 2)).toBeDisabled();
    await app.key("Alt+n");
    await expect(button(app, 2)).toBeEnabled();
    await app.key("Home");
    expect((await app.doc()).frame).toBe(0);
    await app.key("Enter");
    await expect(bar(app).getByRole("button", { name: /^Detener/ })).toBeVisible();
    await app.key("Enter");
    await expect(button(app, 2)).toBeVisible();
  });

  test("F63-E2 la vista previa flotante no baja hasta la barra", async ({ app, page }) => {
    await three(app);
    await page.getByRole("button", { name: /^Vista previa \(/ }).click();
    const preview = page.getByRole("region", { name: "Vista previa" });
    await preview.getByRole("button", { name: "Mover la vista previa" }).focus();
    for (let i = 0; i < 60; i++) await page.keyboard.press("ArrowDown");
    const clear = async () => (await boxOf(bar(app))).top - (await boxOf(preview)).bottom;
    expect(await clear()).toBeGreaterThanOrEqual(-1);
    await page.setViewportSize({ width: 960, height: 600 });
    await expect.poll(clear).toBeGreaterThanOrEqual(-1);
  });

  for (const theme of ["dark", "light"] as const) {
    test(`F63-A1-${theme} accesible, y se usa con el teclado`, async ({ app, page }) => {
      await page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
      await three(app);
      expect(await app.axe("barra de reproducción")).toEqual([]);
      await button(app, 0).focus();
      await page.keyboard.press("Enter");
      expect((await app.doc()).frame).toBe(0);
      await button(app, 4).focus();
      await page.keyboard.press("Space");
      expect((await app.doc()).frame).toBe(2);
    });
  }
});
