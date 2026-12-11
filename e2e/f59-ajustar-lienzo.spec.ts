/**
 * F59: «Ajustar al lienzo», mientras se transforma o se pega: el mayor tamaño
 * que cabe entero, con la misma proporción y centrado. Sigue flotando.
 */
import { test, expect, type App } from "./fixtures";
import { png } from "./png";

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];
const BLUE = [0, 0, 255, 255];
const WHITE = [255, 255, 255, 255];
const HEX = { red: "#ff0000ff", green: "#00ff00ff", blue: "#0000ffff", white: "#ffffffff", no: "#00000000" };

/** Un color por esquina: rojo y verde arriba; azul y blanco abajo. */
const corners = (w: number, h: number) => png(w, h, (x, y) => [[RED, GREEN], [BLUE, WHITE]][+(y >= h / 2)][+(x >= w / 2)]);

type Box = { x: number; y: number; w: number; h: number; angle: number; px: number; py: number };
const floating = (app: App) => app.state<Box | null>("s => s.docs.find(d => d.id === s.activeId).meta.floating");
const box = async (app: App) => { const f = await floating(app); return f && [f.x, f.y, f.w, f.h]; };
const bar = (app: App) => app.page.getByRole("toolbar", { name: /^Opciones de/ });
const fit = (app: App) => bar(app).getByRole("button", { name: "Ajustar al lienzo", exact: true });

/** Pega una imagen de otra app con un color por esquina. */
async function paste(app: App, w: number, h: number) {
  await app.page.evaluate((b) => void ((window as any).__clip.image = b), [...corners(w, h)]);
  await app.key("Meta+v");
  await expect.poll(async () => !!(await floating(app))).toBe(true);
}

async function turn(app: App, angle: number) {
  const field = bar(app).getByLabel("Ángulo");
  await field.fill(String(angle));
  await field.press("Enter");
  await expect.poll(async () => (await floating(app))?.angle).toBe(angle);
  await app.page.locator("[data-canvas]").focus();
}

/** Los colores del frame en píxeles finos, fila a fila. */
const pixels = (app: App, frame?: number) =>
  app.page.evaluate((f) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const { width, height } = d.meta;
    return Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => d.engine.pick(f ?? d.frame, x, y) as string));
  }, frame ?? null);
/** Lo pintado: x, y, ancho y alto del rectángulo que ocupa, y cuántos píxeles son. */
async function painted(app: App, frame?: number) {
  const rows = await pixels(app, frame);
  const at = rows.flatMap((r, y) => r.flatMap((c, x) => (c === HEX.no ? [] : [[x, y]])));
  if (!at.length) return null;
  const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { rect: [x, y, Math.max(...xs) - x + 1, Math.max(...ys) - y + 1], count: at.length };
}
/** Cuánto se sale del lienzo la caja girada, y el hueco que le queda. */
async function room(app: App) {
  const t = (await floating(app))!;
  const { width, height } = await app.meta();
  const a = (t.angle * Math.PI) / 180;
  const pts = [[t.x, t.y], [t.x + t.w, t.y], [t.x, t.y + t.h], [t.x + t.w, t.y + t.h]].map(([x, y]) => [
    t.px + (x - t.px) * Math.cos(a) - (y - t.py) * Math.sin(a),
    t.py + (x - t.px) * Math.sin(a) + (y - t.py) * Math.cos(a),
  ]);
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
  return { left: Math.min(...xs), right: width - Math.max(...xs), top: Math.min(...ys), bottom: height - Math.max(...ys) };
}

test.describe("F59 Ajustar al lienzo", () => {
  test("F59-H1 más ancha que el lienzo: entera, centrada y proporcionada; se aplica y se deshace", async ({ app }) => {
    await app.newSprite(8, 8);
    await paste(app, 20, 10);
    expect(await box(app)).toEqual([0, 0, 20, 10]);
    await fit(app).click();
    expect(await box(app)).toEqual([0, 2, 8, 4]);
    // Sigue flotando, y el teclado es del lienzo: las flechas la mueven y ↩ la deja.
    await app.key("ArrowDown");
    expect(await box(app)).toEqual([0, 3, 8, 4]);
    await app.key("ArrowUp");
    await app.key("Enter");
    expect(await floating(app)).toBeNull();
    expect(await painted(app)).toEqual({ rect: [0, 2, 8, 4], count: 32 });
    expect([await app.pick(0, 2), await app.pick(7, 2), await app.pick(0, 5), await app.pick(7, 5)]).toEqual([HEX.red, HEX.green, HEX.blue, HEX.white]);
    expect((await app.meta()).undo_label).toBe("pegar");
    await app.key("Meta+z");
    expect(await painted(app)).toBeNull();
    expect((await app.meta()).undo_label).toBeNull();
    await app.key("Meta+Shift+z");
    expect(await painted(app)).toEqual({ rect: [0, 2, 8, 4], count: 32 });
  });

  test("F59-H2 más alta que el lienzo", async ({ app }) => {
    await app.newSprite(8, 8);
    await paste(app, 10, 20);
    await fit(app).click();
    expect(await box(app)).toEqual([2, 0, 4, 8]);
    await app.key("Enter");
    expect([await app.pick(2, 0), await app.pick(5, 0), await app.pick(2, 7), await app.pick(5, 7), await app.pick(1, 0)]).toEqual([HEX.red, HEX.green, HEX.blue, HEX.white, HEX.no]);
  });

  test("F59-H3 menor que el lienzo: crece hasta llenarlo", async ({ app }) => {
    await app.newSprite(16, 12);
    await paste(app, 4, 2);
    await fit(app).click();
    expect(await box(app)).toEqual([0, 2, 16, 8]);
    await app.key("Enter");
    expect([await app.pick(0, 2), await app.pick(15, 2), await app.pick(0, 9), await app.pick(15, 9)]).toEqual([HEX.red, HEX.green, HEX.blue, HEX.white]);
  });

  test("F59-H4 lo dibujado, con ⌘T y en varios frames a la vez", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.drag([1, 1], [2, 1]);
    await app.key("Alt+n");
    const frame = (n: number) => app.page.getByRole("toolbar", { name: "Frames" }).getByRole("button", { name: new RegExp(`^Frame ${n},`) });
    await frame(1).click();
    await frame(2).click({ modifiers: ["Shift"] });
    await app.key("Meta+t");
    expect(await box(app)).toEqual([1, 1, 2, 1]);
    await fit(app).click();
    expect(await box(app)).toEqual([0, 2, 8, 4]);
    await app.key("Enter");
    for (const f of [0, 1]) expect(await painted(app, f), `frame ${f + 1}`).toEqual({ rect: [0, 2, 8, 4], count: 32 });
    await app.key("Meta+z");
    for (const f of [0, 1]) expect(await painted(app, f), `frame ${f + 1}`).toEqual({ rect: [1, 1, 2, 1], count: 2 });
  });

  test("F59-H5 en varias capas a la vez", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Shift+n");
    await app.click(2, 1);
    await app.page.getByRole("list", { name: "Capas" }).getByText("Capa 1").click({ modifiers: ["Shift"] });
    await app.key("Meta+t");
    await fit(app).click();
    await app.key("Enter");
    expect(await painted(app)).toEqual({ rect: [0, 2, 8, 4], count: 32 });
  });

  test("F59-H6 desde la búsqueda, y Esc la cancela entera", async ({ app }) => {
    await app.newSprite(8, 8);
    await paste(app, 20, 10);
    await app.command("ajustar al lienzo");
    expect(await box(app)).toEqual([0, 2, 8, 4]);
    await app.key("Escape");
    expect(await floating(app)).toBeNull();
    expect(await painted(app)).toBeNull();
    expect((await app.meta()).undo_label).toBeNull();
  });

  test("F59-E1 movida fuera y agrandada a propósito, no pierde nada", async ({ app }) => {
    await app.newSprite(16, 16);
    await paste(app, 40, 40);
    for (let i = 0; i < 12; i++) await app.key("ArrowLeft");
    await app.drag([4, 4], [1, 2]);
    // Desde fuera por los cuatro lados, vuelve entera.
    await fit(app).click();
    expect(await box(app)).toEqual([0, 0, 16, 16]);
    await app.key("Enter");
    expect([await app.pick(0, 0), await app.pick(15, 0), await app.pick(0, 15), await app.pick(15, 15)]).toEqual([HEX.red, HEX.green, HEX.blue, HEX.white]);
  });

  test("F59-E2 girada: lo que se ve cabe entero, y no podría ser mayor", async ({ app }) => {
    await app.newSprite(32, 32);
    await paste(app, 60, 30);
    for (const angle of [30, -45, 100, 163]) {
      await turn(app, angle);
      await fit(app).click();
      const r = await room(app);
      const sides = Object.values(r);
      // Medio píxel: ningún centro de píxel se queda fuera.
      expect(Math.min(...sides), `${angle}°: ${JSON.stringify(r)}`).toBeGreaterThan(-0.5);
      expect(Math.min(r.left + r.right, r.top + r.bottom), `${angle}°`).toBeLessThan(2);
      expect(Math.abs(r.left - r.right), `${angle}°, centrada`).toBeLessThan(1.001);
      expect(Math.abs(r.top - r.bottom), `${angle}°, centrada`).toBeLessThan(1.001);
      const { w, h } = (await floating(app))!;
      expect(Math.abs(w / h - 2), `${angle}°: ${w}×${h}`).toBeLessThan(0.15);
    }
    await app.key("Enter");
    const colors = new Set((await pixels(app)).flat());
    expect([HEX.red, HEX.green, HEX.blue, HEX.white].every((c) => colors.has(c))).toBe(true);
  });

  test("F59-E3 a 90°, de lado y sin perder ni una fila", async ({ app }) => {
    for (const angle of [90, -90]) {
      await app.newSprite(8, 8);
      await paste(app, 16, 6);
      await turn(app, angle);
      await fit(app).click();
      await app.key("Enter");
      expect(await painted(app), `${angle}°`).toEqual({ rect: [2, 0, 3, 8], count: 24 });
      const [top, bottom] = angle > 0 ? [HEX.red, HEX.green] : [HEX.green, HEX.red];
      const x = angle > 0 ? 4 : 2;
      expect([await app.pick(x, 0), await app.pick(x, 7)], `${angle}°`).toEqual([top, bottom]);
    }
  });

  test("F59-E4 volteada mientras flota: no se aplica ni se recorta", async ({ app }) => {
    await app.newSprite(8, 8);
    await paste(app, 20, 10);
    await app.key("Shift+h");
    expect(await box(app)).toEqual([0, 0, 20, 10]);
    await app.key("Shift+v");
    await fit(app).click();
    expect(await box(app)).toEqual([0, 2, 8, 4]);
    await app.key("Enter");
    expect([await app.pick(0, 2), await app.pick(7, 2), await app.pick(0, 5), await app.pick(7, 5)]).toEqual([HEX.white, HEX.blue, HEX.green, HEX.red]);
    await app.key("Meta+z");
    expect(await painted(app)).toBeNull();
  });

  test("F59-E5 girada y volteada: se ve el reflejo de lo que había, en el mismo sitio", async ({ app }) => {
    for (const [key, mirror] of [["Shift+h", (r: string[][]) => r.map((x) => [...x].reverse())], ["Shift+v", (r: string[][]) => [...r].reverse()]] as const) {
      await app.newSprite(16, 16);
      await paste(app, 10, 4);
      await turn(app, 30);
      const before = await pixels(app);
      await app.key(key);
      expect((await floating(app))?.angle).toBe(-30);
      expect(await pixels(app)).toEqual(mirror(before));
    }
  });

  test("F59-E6 con sub-píxeles: por píxeles enteros o por sub-píxeles, según el paso", async ({ app }) => {
    await app.newSprite(8, 8, { sub: "2×2" });
    await paste(app, 20, 9);
    expect(await box(app)).toEqual([0, 0, 40, 18]);
    await fit(app).click();
    expect(await box(app)).toEqual([0, 4, 16, 8]);
    await bar(app).getByRole("radio", { name: "Sub-píxel" }).click();
    await fit(app).click();
    expect(await box(app)).toEqual([0, 4, 16, 7]);
    await app.key("Enter");
    expect(await painted(app)).toEqual({ rect: [0, 4, 16, 7], count: 112 });
  });

  test("F59-E7 otra vez, o tras girarla y volverla, no cambia de proporción", async ({ app }) => {
    await app.newSprite(16, 16);
    await paste(app, 200, 90);
    await fit(app).click();
    const first = await box(app);
    expect(first).toEqual([0, 4, 16, 7]);
    await fit(app).click();
    expect(await box(app)).toEqual(first);
    await turn(app, 50);
    await fit(app).click();
    const turned = await box(app);
    await fit(app).click();
    expect(await box(app)).toEqual(turned);
    await turn(app, 0);
    await fit(app).click();
    expect(await box(app)).toEqual(first);
  });

  test("F59-E8 una tira finísima no desaparece", async ({ app }) => {
    await app.newSprite(8, 8);
    await paste(app, 100, 2);
    await fit(app).click();
    expect(await box(app)).toEqual([0, 3, 8, 1]);
    // Girada, se acorta hasta caber.
    await turn(app, 60);
    await fit(app).click();
    expect((await box(app))?.slice(2)).toEqual([8, 1]);
    expect(Math.min(...Object.values(await room(app)))).toBeGreaterThan(-0.5);
  });

  test("F59-E9 en la ventana más pequeña se ve, y la barra no se rompe", async ({ app, page }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    for (const sub of ["Ninguna", "2×2"] as const) {
      await app.newSprite(8, 8, { sub });
      await paste(app, 20, 10);
      await expect(bar(app)).toHaveCSS("height", "36px");
      for (const name of ["Rejillas", "Papel cebolla", "Silueta en negro", "Vista previa"]) {
        await expect(bar(app).getByRole("button", { name: new RegExp(`^${name}`) }), name).toBeInViewport({ ratio: 1 });
      }
      // Sin desplazar la barra.
      await expect(fit(app)).toBeInViewport({ ratio: 1 });
      await fit(app).click();
      expect((await box(app))?.[2]).toBe(sub === "2×2" ? 16 : 8);
      await bar(app).getByRole("button", { name: /^Aplicar/ }).click();
      expect(await floating(app)).toBeNull();
    }
    expect(await app.axe("F59 a 960 px")).toEqual([]);
  });

  test("F59-E10 Cancelar y Aplicar se ven siempre, también con el panel derecho ancho", async ({ app, page }) => {
    const button = (name: string) => bar(app).getByRole("button", { name: new RegExp(`^${name}`) });
    for (const [w, panelWidth] of [[960, 240], [960, 560], [1280, 240], [1280, 560], [1800, 240]]) {
      await page.setViewportSize({ width: w, height: 700 });
      await page.evaluate((panelWidth) => (window as any).__spritefox.useApp.setState({ panelWidth }), panelWidth);
      await app.newSprite(8, 8, { sub: "2×2" });
      await paste(app, 4, 4);
      for (const b of [fit(app), button("Cancelar"), button("Aplicar"), button("Rejillas"), button("Vista previa")]) await expect(b, `${w}, ${panelWidth}`).toBeInViewport({ ratio: 1 });
      // No se tapan con las opciones, que se siguen alcanzando desplazándolas.
      await bar(app).getByRole("radio", { name: "RotSprite" }).scrollIntoViewIfNeeded();
      await expect(button("Aplicar")).toBeInViewport({ ratio: 1 });
      await (panelWidth === 560 ? button("Cancelar") : button("Aplicar")).click();
      await expect.poll(() => floating(app)).toBeNull();
      expect(await pixels(app).then((r) => r.flat().some((c) => c !== HEX.no))).toBe(panelWidth !== 560);
    }
  });

  test("F59-N1 sin nada flotando no hay botón, y la búsqueda dice qué falta", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.drag([1, 1], [3, 3]);
    await app.key("m");
    await app.key("Meta+a");
    await expect(fit(app)).toHaveCount(0);
    const before = await app.meta();
    await app.command("ajustar al lienzo");
    expect(await app.state<string>("s => s.status")).toContain("pega algo o pulsa ⌘T");
    expect((await app.meta()).revision).toBe(before.revision);
  });
});
