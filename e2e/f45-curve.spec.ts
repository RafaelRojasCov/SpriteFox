import { test, expect, type App } from "./fixtures";

/** F45: la herramienta Curva. Se arrastra como una línea, se dobla con el ratón y un clic la fija. */

/** El lienzo, fila a fila: # pintado, . transparente. */
const rows = (app: App, n = 9) =>
  app.page.evaluate((n) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (d.engine.pick(d.frame, x, y).endsWith("00") ? "." : "#")).join(""));
  }, n);
const EMPTY = ".........";
const BLANK = Array(9).fill(EMPTY);
const ARC = [EMPTY, EMPTY, "...###...", "..#...#..", "..#...#..", ".#.....#.", ".#.....#.", "#.......#", "#.......#"];
const LINE = [...Array(8).fill(EMPTY), "#########"];

/** Lleva el ratón a un píxel, sin pulsar. */
async function to(app: App, x: number, y: number) {
  const s = await app.screen(x, y);
  await app.page.mouse.move(s.x, s.y, { steps: 4 });
  await app.page.waitForTimeout(40);
}
/** La línea de abajo, a punto de doblarse hasta (4, 2). */
async function base(app: App) {
  await app.drag([0, 8], [8, 8]);
  await to(app, 4, 2);
}
const start = async (app: App, opts: Parameters<App["newSprite"]>[2] = {}) => {
  await app.newSprite(9, 9, opts);
  await app.key("Shift+l");
};
const untouched = async (app: App) => {
  const m = await app.meta();
  return [m.undo_label, m.dirty];
};
const set = (app: App, p: Record<string, unknown>) => app.page.evaluate((p) => (window as any).__spritefox.useApp.setState(p), p);

test.describe("F45 Curva", () => {
  test("F45-H1 se arrastra, se dobla y un clic la fija, en un paso de deshacer", async ({ app, page }) => {
    await start(app);
    await expect(page.getByRole("button", { name: "Curva" })).toHaveAttribute("aria-current", "true");
    expect(await app.axe("curva")).toEqual([]);
    await base(app);
    // Al soltar, aún no hay nada pintado de verdad.
    expect(await untouched(app)).toEqual([null, false]);
    await app.click(4, 2);
    expect(await rows(app)).toEqual(ARC);
    expect((await app.meta()).undo_label).toBe("curva");
    // Ya está: mover el ratón no la cambia.
    await to(app, 4, 6);
    expect(await rows(app)).toEqual(ARC);
    await app.key("Meta+z");
    expect(await rows(app)).toEqual(BLANK);
    await app.key("Shift+Meta+z");
    expect(await rows(app)).toEqual(ARC);
  });

  test("F45-H2 se ve mientras se arrastra y mientras se dobla", async ({ app, page }) => {
    await start(app);
    const bottom = await app.screenPixel(4, 8);
    const top = await app.screenPixel(4, 2);
    await to(app, 0, 8);
    await page.mouse.down();
    await to(app, 8, 8);
    await expect.poll(() => app.screenPixel(4, 8)).not.toEqual(bottom);
    await page.mouse.up();
    await to(app, 4, 2);
    await expect.poll(() => app.screenPixel(4, 2)).not.toEqual(top);
    await expect.poll(() => app.screenPixel(4, 8)).toEqual(bottom);
    // Se puede rectificar antes de fijarla.
    await to(app, 4, 6);
    await expect.poll(() => app.screenPixel(4, 2)).toEqual(top);
    expect(await rows(app)).toEqual(BLANK);
  });

  test("F45-H3 Intro también la fija, y con el clic derecho pinta con el color de fondo", async ({ app, page }) => {
    await start(app);
    await base(app);
    await app.key("Enter");
    expect(await rows(app)).toEqual(ARC);
    expect(await app.state("s => s.playing")).toBe(false);
    await app.key("Meta+z");
    await set(app, { bg: "#ff0000" });
    await app.drag([0, 8], [8, 8], [], "right");
    const s = await app.screen(4, 2);
    await page.mouse.click(s.x, s.y, { button: "right" });
    expect(await rows(app)).toEqual(ARC);
    expect(await app.pick(4, 2)).toBe("#ff0000ff");
  });

  test("F45-H4 está en la barra, junto a Línea, y en la búsqueda", async ({ app, page }) => {
    await app.newSprite(9, 9);
    const names = await page.getByRole("navigation", { name: "Herramientas" }).getByRole("button").evaluateAll((l) => l.map((b) => b.getAttribute("aria-label")));
    expect(names[names.findIndex((n) => n?.startsWith("Línea")) + 1]).toBe("Curva (⇧L)");
    await app.command("bezier");
    expect(await app.state("s => s.tool")).toBe("curve");
    const bar = page.getByRole("toolbar", { name: "Opciones de curva" });
    await expect(bar.getByRole("button", { name: /^Simetría/ })).toBeVisible();
    await expect(bar.getByRole("textbox", { name: "Opacidad" }).or(bar.getByRole("spinbutton", { name: "Opacidad" }))).toBeVisible();
  });

  test("F45-E1 Esc la cancela sin rastro, y se puede empezar otra", async ({ app }) => {
    await start(app);
    const before = await app.screenPixel(4, 2);
    await base(app);
    await expect.poll(() => app.screenPixel(4, 2)).not.toEqual(before);
    await app.key("Escape");
    await expect.poll(() => app.screenPixel(4, 2)).toEqual(before);
    expect(await untouched(app)).toEqual([null, false]);
    await base(app);
    await app.click(4, 2);
    expect(await rows(app)).toEqual(ARC);
  });

  test("F45-E2 Esc mientras se arrastra también: al soltar no queda nada", async ({ app, page }) => {
    await start(app);
    await to(app, 0, 8);
    await page.mouse.down();
    await to(app, 8, 8);
    await app.key("Escape");
    await page.mouse.up();
    await to(app, 4, 2);
    await app.key("Enter");
    expect(await rows(app)).toEqual(BLANK);
    expect(await untouched(app)).toEqual([null, false]);
  });

  test("F45-E3 sin doblarla queda recta, igual que una línea", async ({ app }) => {
    await start(app);
    await app.drag([0, 8], [8, 8]);
    await app.click(8, 8);
    expect(await rows(app)).toEqual(LINE);
  });

  test("F45-E4 también con tres clics, y ⌘Z o ⌫ quitan el último", async ({ app }) => {
    await start(app);
    await app.click(0, 8);
    await app.click(6, 3);
    await app.key("Meta+z");
    await app.click(2, 5);
    await app.key("Backspace");
    await app.click(8, 8);
    await app.click(4, 2);
    expect(await rows(app)).toEqual(ARC);
  });

  test("F45-E5 ⇧ al arrastrar la lleva a ángulos de 45°", async ({ app }) => {
    await start(app);
    await app.drag([0, 8], [8, 7], ["Shift"]);
    await app.click(4, 2);
    expect(await rows(app)).toEqual(ARC);
  });

  test("F45-E6 por píxel pinta bloques; por sub-píxel, el detalle", async ({ app }) => {
    await start(app, { sub: "2×2" });
    await base(app);
    await app.click(4, 2);
    const big = await rows(app, 18);
    expect(big).toEqual(ARC.flatMap((r) => Array(2).fill([...r].map((c) => c + c).join(""))));
    await app.key("Meta+z");
    await app.key("s");
    await base(app);
    await app.click(4, 2);
    const fine = (await rows(app, 18)).join("").split("#").length - 1;
    expect(fine).toBeGreaterThan(17);
    expect(fine).toBeLessThan(40);
  });

  test("F45-E7 con simetría y dentro de lo seleccionado", async ({ app }) => {
    await start(app);
    await set(app, { symmetry: { ...(await app.state<object>("s => s.symmetry")), v: true } });
    await app.drag([0, 3], [8, 3]);
    await app.click(4, 0);
    const r = await rows(app);
    expect(r[0]).toContain("#");
    expect(r).toEqual([...r].reverse());
    await app.key("Meta+z");
    await set(app, { symmetry: { ...(await app.state<object>("s => s.symmetry")), v: false, down: true } });
    await app.drag([0, 3], [8, 3]);
    await app.click(4, 0);
    const g = await rows(app);
    expect(g).toEqual(g.map((_, y) => g.map((row) => row[y]).join("")));
    await app.key("Meta+z");
    await set(app, { symmetry: { ...(await app.state<object>("s => s.symmetry")), down: false } });
    await app.key("m");
    await app.drag([0, 0], [3, 8]);
    await app.key("Shift+l");
    await base(app);
    await app.click(4, 2);
    expect(await rows(app)).toEqual(ARC.map((row) => row.slice(0, 4) + "....."));
  });

  test("F45-E8 con opacidad, tinta y mosaico", async ({ app }) => {
    await start(app);
    await set(app, { toolOpacity: 128 });
    await base(app);
    await app.click(4, 2);
    expect((await app.pick(4, 2)).slice(7)).toBe("80");
    await app.key("Meta+z");
    // Solo donde ya hay color: en un lienzo vacío no pinta.
    await set(app, { toolOpacity: 255, ink: "lock_alpha" });
    await base(app);
    await app.click(4, 2);
    expect(await rows(app)).toEqual(BLANK);
    await set(app, { ink: "compose", tiled: "both" });
    // Lo que sale por la derecha entra por la izquierda.
    await app.drag([6, 4], [11, 4]);
    await app.click(8, 4);
    expect((await rows(app))[4]).toBe("###...###");
  });

  test("F45-E9 cambiar de herramienta o de frame a medias la deja", async ({ app }) => {
    await start(app);
    await base(app);
    await app.key("l");
    await app.key("Shift+l");
    await app.key("Enter");
    await app.key("Escape");
    expect(await untouched(app)).toEqual([null, false]);
    await base(app);
    await app.key("Shift+n");
    await app.page.waitForTimeout(80);
    await base(app);
    await app.click(4, 2);
    expect(await rows(app)).toEqual(ARC);
  });

  test("F45-E10 acercar o mover la vista a medias no la pierde", async ({ app, page }) => {
    await start(app);
    await base(app);
    await app.key("Meta+-");
    await page.mouse.wheel(0, 30);
    await page.waitForTimeout(80);
    await app.click(4, 2);
    expect(await rows(app)).toEqual(ARC);
  });

  test("F45-E11 de celda en celda, sus extremos se ajustan y el doblez va libre", async ({ app }) => {
    await start(app);
    await set(app, { grid: { ...(await app.state<object>("s => s.grid")), snap: true, size: 8 } });
    await app.drag([1, 7], [7, 8]);
    await app.click(4, 2);
    expect(await rows(app)).toEqual(ARC);
  });

  test("F45-N1 en una capa bloqueada lo dice y no empieza", async ({ app, page }) => {
    await app.newSprite(9, 9);
    await page.getByRole("button", { name: /^Bloquear/ }).first().click();
    await app.key("Shift+l");
    await base(app);
    await expect(page.getByText(/bloqueada/).first()).toBeVisible();
    await app.click(4, 2);
    await app.key("Enter");
    expect(await rows(app)).toEqual(BLANK);
  });

  test("F45-N2 con solo el principio no pinta nada", async ({ app }) => {
    await start(app);
    await app.click(3, 3);
    await app.key("Enter");
    expect([await rows(app), await untouched(app)]).toEqual([BLANK, [null, false]]);
    expect(await app.state("s => s.playing")).toBe(false);
  });
});
