import { test, expect, type App } from "./fixtures";

/** F71: luz sobre el lienzo. */

const GRAY = 0x80;
const tools = (app: App) => app.page.getByRole("navigation", { name: "Herramientas" });
const startLight = async (app: App) => {
  await tools(app).getByRole("button", { name: /^Luz/ }).click();
  await expect(app.page.getByRole("region", { name: "Luz" })).toBeVisible();
};
const settle = (app: App) => app.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30)))));

/** Pinta un rectángulo opaco con el motor y deja el meta al día. */
async function paint(app: App, x0: number, y0: number, x1: number, y1: number, color = "#808080") {
  await app.page.evaluate(([x0, y0, x1, y1, color]) => {
    const { useApp } = (window as any).__spritefox;
    const s = useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    d.engine.mcp_call("draw", JSON.stringify({ shape: "rectangle", points: [[x0, y0], [x1, y1]], color, filled: true }), d.layer, 0);
    useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
  }, [x0, y0, x1, y1, color] as const);
}
const setLights = (app: App, patch: Record<string, unknown>, lights?: Record<string, unknown>[]) =>
  app.page.evaluate(([patch, lights]) => {
    const L = (window as any).__light;
    L.setState({ ...(patch as object), ...(lights ? { lights, sel: 0 } : {}) });
  }, [patch, lights ?? null] as const);
const light = (x: number, y: number, over: Record<string, unknown> = {}) => ({ x, y, height: 6, radius: 12, intensity: 1, color: "#ffffff", ...over });
const state = <T>(app: App, fn: string) => app.page.evaluate(`(${fn})((window.__light).getState())`) as Promise<T>;
/** Los píxeles del frame (con o sin luz) copiados a un array normal. */
async function pixels(app: App, lit: boolean): Promise<number[]> {
  return app.page.evaluate(async (lit) => {
    const w = window as any;
    const s = w.__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const { framePixels, lightPixels } = await import("/src/engine/engine.ts");
    const px = lit ? lightPixels(d.engine, [d.layer], d.frame, w.__lightOpts(d)) : framePixels(d.engine, d.frame);
    return Array.from(px);
  }, lit);
}

test.describe("F71 Luz sobre el lienzo", () => {
  test("F71-H1 el foco se arrastra, más cerca es más claro y nada cambia hasta aplicar", async ({ app, page }) => {
    await app.newSprite(64, 64);
    await paint(app, 4, 4, 59, 59);
    const before = await app.meta();
    await startLight(app);
    await setLights(app, { volume: "flat" }, [light(32, 32, { radius: 16, height: 8 })]);
    await settle(app);
    const at = async (x: number, y: number) => (await app.screenPixel(x, y))[0];
    const [near, mid, far] = [await at(36, 32), await at(41, 32), await at(55, 32)];
    expect(near, "más cerca, más claro").toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(GRAY);
    expect(far, "fuera del alcance, el dibujo tal cual").toBe(GRAY);
    // Arrastrar la esfera con el ratón: la luz se va a otro lado.
    await app.drag([32, 32], [12, 12]);
    await settle(app);
    const moved = await state<{ x: number; y: number }[]>(app, "s => s.lights");
    expect(Math.abs(moved[0].x - 12)).toBeLessThanOrEqual(1);
    expect(Math.abs(moved[0].y - 12)).toBeLessThanOrEqual(1);
    expect(await at(16, 12)).toBeGreaterThan(await at(36, 32));
    expect(await at(36, 32), "ya no alumbra donde estaba").toBe(GRAY);
    // A3: ni revisión ni historial.
    const after = await app.meta();
    expect([after.revision, after.undo_label, after.dirty]).toEqual([before.revision, before.undo_label, before.dirty]);
    // Esc lo descarta y deja el lienzo como estaba.
    await app.key("Escape");
    await settle(app);
    expect(await app.state<string>("s => s.tool")).toBe("pencil");
    expect(await at(16, 12)).toBe(GRAY);
    expect((await app.meta()).revision).toBe(before.revision);
  });

  test("F71-H2 aplicar es exactamente lo que se veía, en un paso de deshacer", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await paint(app, 2, 2, 29, 29, "#6a4a30");
    await startLight(app);
    await setLights(app, { steps: 4, dither: true, hueShift: 0.5, ambient: 0.6, darken: true, volume: "rounded" }, [light(14, 14, { radius: 14 })]);
    await settle(app);
    const plain = await pixels(app, false);
    const seen = await pixels(app, true);
    expect(seen).not.toEqual(plain);
    const m0 = await app.meta();
    await page.getByRole("button", { name: "Aplicar la luz" }).click();
    await settle(app);
    const m1 = await app.meta();
    expect(m1.revision).toBeGreaterThan(m0.revision);
    expect(m1.undo_label).toBe("luz");
    expect(await app.state<string>("s => s.tool"), "al aplicar se sale de la herramienta").toBe("pencil");
    expect(await pixels(app, false)).toEqual(seen);
    await app.key("Meta+z");
    expect(await pixels(app, false), "un solo paso de deshacer").toEqual(plain);
    expect((await app.meta()).undo_label).not.toBe("luz");
  });

  test("F71-H3 el alfa, la selección, las capas bloqueadas y los sub-píxeles", async ({ app, page }) => {
    await app.newSprite(16, 16, { sub: "2×2" });
    await paint(app, 1, 1, 14, 14);
    // Un píxel translúcido y uno transparente.
    await page.evaluate(() => {
      const { useApp } = (window as any).__spritefox;
      const s = useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      d.engine.mcp_call("set_pixels", JSON.stringify({ pixels: [{ x: 7, y: 7, color: "#808080" + "50" }, { x: 8, y: 7, color: "#00000000" }] }), d.layer, 0);
      d.engine.select_rect(0, 0, 14, 32, "replace");
      useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
    });
    await startLight(app);
    await setLights(app, { volume: "flat", selectionOnly: true }, [light(7, 7, { radius: 8, height: 4 })]);
    await settle(app);
    const lit = await pixels(app, true);
    const plain = await pixels(app, false);
    const W = (await app.meta()).width;
    expect(W).toBe(32);
    const px = (a: number[], x: number, y: number) => a.slice((y * W + x) * 4, (y * W + x) * 4 + 4);
    // Sub-píxeles: el motor trabaja con los 32×32 finos.
    expect(lit.length).toBe(32 * 32 * 4);
    expect(px(lit, 12, 14)[0], "dentro de la selección se aclara").toBeGreaterThan(GRAY);
    expect(px(lit, 20, 14), "fuera de la selección, igual").toEqual(px(plain, 20, 14));
    expect(px(lit, 15, 14)[3], "el alfa no cambia").toBe(px(plain, 15, 14)[3]);
    expect(px(lit, 16, 14), "lo transparente sigue transparente").toEqual(px(plain, 16, 14));
    // Capa bloqueada: no hay dónde poner la luz y se dice.
    await page.evaluate(() => {
      const { useApp } = (window as any).__spritefox;
      const s = useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      d.engine.layer_set(d.layer, JSON.stringify({ locked: true }));
      useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
    });
    await settle(app);
    const rev = (await app.meta()).revision;
    await page.getByRole("button", { name: "Aplicar la luz" }).click();
    expect((await app.meta()).revision).toBe(rev);
    expect(await app.state<string>("s => s.tool"), "sigue en la herramienta").toBe("light");
  });

  test("F71-H4 indexado: ningún color fuera de la paleta", async ({ app, page }) => {
    await app.newSprite(16, 16, { mode: "Indexado" });
    await page.evaluate(() => {
      const { useApp } = (window as any).__spritefox;
      const s = useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      d.engine.mcp_call("set_palette", JSON.stringify({ colors: ["#000000", "#303030", "#606060", "#909090", "#c0c0c0"] }), d.layer, 0);
      d.engine.mcp_call("draw", JSON.stringify({ shape: "rectangle", points: [[1, 1], [14, 14]], color: "#606060", filled: true }), d.layer, 0);
      useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
    });
    await startLight(app);
    await setLights(app, { hueShift: 1, steps: 0 }, [light(8, 8, { radius: 10, color: "#ff8040" })]);
    await settle(app);
    const palette = (await app.meta()).palette.map((c) => c.slice(0, 7));
    const hex = (a: number[]) => a.map((v) => v.toString(16).padStart(2, "0")).join("");
    const colors = async (lit: boolean) => {
      const a = await pixels(app, lit);
      return new Set(Array.from({ length: a.length / 4 }, (_, i) => (a[i * 4 + 3] ? `#${hex(a.slice(i * 4, i * 4 + 3))}` : null)).filter(Boolean));
    };
    const seen = await colors(true);
    expect([...seen].filter((c) => !palette.includes(c as string))).toEqual([]);
    expect(seen.size).toBeGreaterThan(1);
    await expect(page.getByRole("switch", { name: "Solo colores de la paleta" })).toBeDisabled();
    await page.getByRole("button", { name: "Aplicar la luz" }).click();
    await settle(app);
    expect([...(await colors(false))].filter((c) => !palette.includes(c as string))).toEqual([]);
  });

  test("F71-H5 la vista previa de 256×256 cabe en un frame (menos de 12 ms)", async ({ app, page }) => {
    await app.newSprite(256, 256);
    await paint(app, 0, 0, 255, 255);
    await startLight(app);
    await setLights(app, { volume: "rounded", steps: 4, dither: true, hueShift: 0.5 }, [light(60, 100, { radius: 90, color: "#ffd9a0" }), light(180, 120, { radius: 90, color: "#a0c0ff" })]);
    const ms = await page.evaluate(() => {
      const w = window as any;
      const s = w.__spritefox.useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      const opts = w.__lightOpts(d);
      const layers = Uint32Array.from([d.layer]);
      for (let i = 0; i < 5; i++) d.engine.light_preview(layers, d.frame, opts);
      const t = performance.now();
      const n = 40;
      for (let i = 0; i < n; i++) d.engine.light_preview(layers, d.frame, opts);
      return (performance.now() - t) / n;
    });
    console.log(`F71 vista previa 256×256: ${ms.toFixed(2)} ms`);
    expect(ms).toBeLessThan(12);
  });

  test("F71-H6 teclado: elegir, mover, alcance, altura, aplicar y Esc", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await paint(app, 2, 2, 29, 29);
    await app.key("k");
    await expect(page.getByRole("region", { name: "Luz" })).toBeVisible();
    await setLights(app, { volume: "flat" }, [light(16, 16, { radius: 10, height: 5 })]);
    await page.getByRole("img", { name: /lienzo/i }).focus();
    const rev = (await app.meta()).revision;
    await app.key("ArrowRight");
    await app.key("Shift+ArrowDown");
    await app.key("+");
    await app.key("Alt+ArrowUp");
    const l = (await state<{ x: number; y: number; radius: number; height: number }[]>(app, "s => s.lights"))[0];
    expect([l.x, l.y, l.radius, l.height]).toEqual([17, 24, 11, 6]);
    expect((await app.meta()).revision, "el teclado tampoco toca el documento").toBe(rev);
    // Con campos: el alcance también se escribe.
    const alcance = page.getByRole("region", { name: "Luz" }).getByRole("spinbutton", { name: "Alcance" });
    await alcance.fill("7");
    await alcance.press("Enter");
    expect((await state<{ radius: number }[]>(app, "s => s.lights"))[0].radius).toBe(7);
    await page.getByRole("img", { name: /lienzo/i }).focus();
    const plain = await pixels(app, false);
    await app.key("Enter");
    await settle(app);
    expect(await pixels(app, false)).not.toEqual(plain);
    expect(await app.state<string>("s => s.tool")).toBe("pencil");
    // Y Esc lo descarta.
    await app.key("k");
    await app.key("Escape");
    expect(await app.state<string>("s => s.tool")).toBe("pencil");
  });

  test("F71-H7 varios focos, ajustes preparados y como capa nueva", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await paint(app, 2, 2, 29, 29);
    await startLight(app);
    const panel = page.getByRole("region", { name: "Luz" });
    for (let i = 0; i < 5; i++) if (await panel.getByRole("button", { name: "Añadir foco" }).isEnabled()) await panel.getByRole("button", { name: "Añadir foco" }).click();
    expect((await state<unknown[]>(app, "s => s.lights")).length).toBe(4);
    await expect(panel.getByRole("button", { name: "Añadir foco" })).toBeDisabled();
    await panel.getByRole("button", { name: "Foco 2" }).click();
    expect(await state<number>(app, "s => s.sel")).toBe(1);
    await panel.getByRole("button", { name: "Quitar foco" }).click();
    expect((await state<unknown[]>(app, "s => s.lights")).length).toBe(3);
    // Un ajuste preparado deja un solo foco y se recuerda.
    await panel.getByRole("button", { name: "Antorcha" }).click();
    expect((await state<unknown[]>(app, "s => s.lights")).length).toBe(1);
    expect(await state<string>(app, "s => s.preset")).toBe("torch");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.light")!));
    expect(saved.preset).toBe("torch");
    // Como capa nueva: el dibujo no cambia.
    const m0 = await app.meta();
    const plain = await pixels(app, false);
    const seen = await pixels(app, true);
    await panel.getByRole("switch", { name: "Como capa nueva" }).click();
    await page.getByRole("button", { name: "Aplicar la luz" }).click();
    await settle(app);
    const m1 = await app.meta();
    expect(m1.layers.length).toBe(m0.layers.length + 1);
    expect(m1.undo_label).toBe("luz en capa nueva");
    expect(await pixels(app, false)).toEqual(seen);
    await app.key("Meta+z");
    expect(await pixels(app, false)).toEqual(plain);
    expect((await app.meta()).layers.length).toBe(m0.layers.length);
  });

  test("F71-H8 Claude: apply_light con los mismos parámetros", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await paint(app, 2, 2, 29, 29);
    const out = await page.evaluate(() => {
      const { useApp } = (window as any).__spritefox;
      const s = useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      const before = d.engine.pick(0, 16, 16);
      const r = d.engine.mcp_call("apply_light", JSON.stringify({ lights: [{ x: 16, y: 16, radius: 10, height: 4 }], volume: "flat" }), d.layer, 0);
      return { before, after: d.engine.pick(0, 16, 16), r, far: d.engine.pick(0, 28, 28) };
    });
    expect(out.after).not.toBe(out.before);
    expect(out.far).toBe(out.before);
  });

  test("F71-H9 el borde cambia el alcance, ⌥ y arrastrar la altura, y «Seguir el ratón»", async ({ app, page }) => {
    await app.newSprite(64, 64);
    await paint(app, 4, 4, 59, 59);
    await startLight(app);
    await setLights(app, { volume: "flat" }, [light(32, 32, { radius: 10, height: 4 })]);
    await settle(app);
    const first = async () => (await state<{ x: number; y: number; radius: number; height: number }[]>(app, "s => s.lights"))[0];
    await app.drag([42, 32], [47, 32]);
    expect(Math.abs((await first()).radius - 15)).toBeLessThanOrEqual(1);
    expect(Math.abs((await first()).x - 32), "el borde no mueve el foco").toBeLessThanOrEqual(0.5);
    await app.drag([32, 32], [32, 24], ["Alt"]);
    const h = await first();
    expect(Math.abs(h.height - 12)).toBeLessThanOrEqual(1);
    expect([h.x, h.y], "⌥ no mueve el foco").toEqual([32, 32]);
    // Fuera del lienzo también se puede.
    await app.drag([32, 32], [-6, 70]);
    const out = await first();
    expect(out.x).toBeLessThan(0);
    expect(out.y).toBeGreaterThan(64);
    // Seguir el ratón: sin pulsar, el foco acompaña al puntero.
    await page.getByRole("button", { name: "Seguir el ratón" }).click();
    const p = await app.screen(20, 20);
    await page.mouse.move(p.x - 30, p.y);
    await page.mouse.move(p.x, p.y, { steps: 3 });
    await settle(app);
    const f = await first();
    expect([Math.floor(f.x), Math.floor(f.y)], "el centro del píxel").toEqual([20, 20]);
  });

  test("F71-N1 sin la herramienta, Aplicar la luz no hace nada", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await paint(app, 1, 1, 14, 14);
    const plain = await pixels(app, false);
    await app.command("Aplicar la luz");
    expect(await pixels(app, false)).toEqual(plain);
    expect((await app.meta()).undo_label).not.toBe("luz");
    await expect(page.getByRole("region", { name: "Luz" })).toHaveCount(0);
  });

  test("F71-A1 accesibilidad de la herramienta", async ({ app }) => {
    await app.newSprite(32, 32);
    await paint(app, 2, 2, 29, 29);
    await startLight(app);
    expect(await app.axe("luz")).toEqual([]);
  });

  test("F71-P1 a 960×600 la barra de opciones enseña Intensidad, Alcance y Altura enteras", async ({ app, page }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await app.newSprite(32, 32);
    await startLight(app);
    const bar = page.getByRole("toolbar", { name: "Opciones de Luz" });
    for (const name of ["Intensidad", "Alcance", "Altura"]) {
      const field = bar.getByRole("spinbutton", { name });
      await expect(field).toBeVisible();
      const [f, b] = await Promise.all([field.evaluate((e) => e.closest("div")!.getBoundingClientRect().right), bar.evaluate((e) => e.querySelector("[role=toolbar] > div, :scope > div")!.getBoundingClientRect().right)]);
      expect(f, `${name} cabe en la zona de opciones`).toBeLessThanOrEqual(b - 4);
    }
    await expect(page.getByRole("button", { name: "Aplicar la luz" })).toBeVisible();
  });
});
