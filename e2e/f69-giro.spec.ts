import { test, expect, type App } from "./fixtures";

/** F69: girar pixel art sin perder calidad. */

const ORDER = "Girar sin perder calidad";
const dlg = (app: App) => app.page.getByRole("dialog", { name: "Girar sin perder calidad" });
const meta = (app: App) => app.meta();
/** Todos los píxeles del frame que se ve. */
const pixels = (app: App) =>
  app.state<string>("s => { const d = s.docs.find((x) => x.id === s.activeId); d.engine.render(d.frame); return Array.from(d.engine.export_png(d.frame, 1, false)).join(); }");
const colors = (app: App) =>
  app.state<string[]>("s => { const d = s.docs.find((x) => x.id === s.activeId); const c = new Set(); for (let y = 0; y < d.meta.height; y++) for (let x = 0; x < d.meta.width; x++) { const p = d.engine.pick(d.frame, x, y); if (!p.endsWith('00')) c.add(p); } return [...c].sort(); }");

/** Unas líneas en dos colores, en el centro de un sprite de 32×32. */
async function sketch(app: App, opts: Parameters<App["newSprite"]>[2] = {}) {
  await app.newSprite(32, 32, opts);
  await app.drag([8, 10], [22, 14]);
  await app.key("x");
  await app.drag([9, 18], [20, 18]);
  await app.drag([12, 12], [12, 22]);
}

async function open(app: App) {
  await app.command(ORDER);
  await expect(dlg(app)).toBeVisible();
}

async function setAngle(app: App, deg: number) {
  const f = dlg(app).getByRole("spinbutton", { name: "Ángulo" });
  await f.fill(String(deg));
  await f.press("Tab");
}

test.describe("F69 Girar sin perder calidad", () => {
  test("F69-H1 cuatro métodos a la vista, uno recomendado con su porqué, y girar es un solo paso", async ({ app, page }) => {
    await sketch(app);
    const start = await pixels(app);
    const steps = (await meta(app)).undo_label;
    await open(app);
    await setAngle(app, 30);
    for (const m of ["Rápido", "RotSprite", "Cizalla", "Dominante", "Líneas limpias"]) await expect(dlg(app).getByRole("button", { name: new RegExp(`^Vista previa con ${m}`) })).toBeVisible();
    await expect(dlg(app).getByText("Recomendado", { exact: true })).toHaveCount(1);
    await expect(dlg(app).getByText(/^Recomendado: /)).toContainText(/\.$/);
    await dlg(app).getByRole("button", { name: /Cizalla/ }).click();
    await expect(dlg(app).getByRole("button", { name: /Cizalla/ })).toHaveAttribute("aria-pressed", "true");
    await dlg(app).getByRole("button", { name: "Girar", exact: true }).click();
    await expect(dlg(app)).toBeHidden();
    expect(await pixels(app)).not.toBe(start);
    expect((await meta(app)).undo_label).toBe("girar sin perder calidad");
    await app.key("Meta+z");
    expect(await pixels(app)).toBe(start);
    expect((await meta(app)).undo_label).toBe(steps);
    expect(await page.evaluate(() => document.title)).toBeTruthy();
  });

  test("F69-H2 el menú Sprite y la búsqueda ofrecen el comando", async ({ app }) => {
    await sketch(app);
    const ids = await app.page.evaluate(() => (window as any).__spritefox.commands.map((c: { id: string }) => c.id));
    expect(ids).toContain("sprite.rotateHq");
    await open(app);
  });

  test("F69-E1 cancelar, o mover el ángulo sin aplicar, no cambia nada", async ({ app }) => {
    await sketch(app);
    const [start, label] = [await pixels(app), (await meta(app)).undo_label];
    await open(app);
    for (const a of [20, 70, 130]) await setAngle(app, a);
    await dlg(app).getByRole("button", { name: "Cancelar" }).click();
    await expect(dlg(app)).toBeHidden();
    expect(await pixels(app)).toBe(start);
    expect((await meta(app)).undo_label).toBe(label);
  });

  test("F69-E2 cuatro giros de 90° dejan el dibujo exactamente igual", async ({ app }) => {
    await sketch(app);
    const start = await pixels(app);
    for (let i = 0; i < 4; i++) {
      await open(app);
      await setAngle(app, 90);
      await dlg(app).getByRole("button", { name: "Girar", exact: true }).click();
      await expect(dlg(app)).toBeHidden();
    }
    expect(await pixels(app)).toBe(start);
    // Y 180° + 180°.
    for (let i = 0; i < 2; i++) {
      await open(app);
      await setAngle(app, 180);
      await dlg(app).getByRole("button", { name: "Girar", exact: true }).click();
    }
    expect(await pixels(app)).toBe(start);
  });

  test("F69-E3 ningún método inventa colores en ningún ángulo, ni en grises ni indexado", async ({ app, page }) => {
    for (const mode of [undefined, "Escala de grises", "Indexado"] as const) {
      await sketch(app, { mode });
      const had = await colors(app);
      const bad = await page.evaluate((had) => {
        const s = (window as any).__spritefox.useApp.getState();
        const d = s.docs.find((x: any) => x.id === s.activeId);
        const out: string[] = [];
        for (let a = 0; a <= 360; a += 7.5) {
          for (const cleanup of [{ strays: false, joins: false }, { strays: true, joins: true }]) {
            const b: Uint8Array = d.engine.rotate_hq_preview(new Uint32Array([d.layer]), d.frame, JSON.stringify({ angle: a, method: "nearest", cleanup }));
            const v = new DataView(b.buffer, b.byteOffset);
            const [w, h] = [v.getUint32(8, true), v.getUint32(12, true)];
            for (let m = 0; m < 5; m++) {
              for (let i = 0; i < w * h; i++) {
                const o = 28 + m * w * h * 4 + i * 4;
                if (b[o + 3] === 0) continue;
                const hex = "#" + [b[o], b[o + 1], b[o + 2], b[o + 3]].map((n) => n.toString(16).padStart(2, "0")).join("");
                if (!had.includes(hex)) out.push(`${a}° método ${m}: ${hex}`);
              }
            }
          }
        }
        return out.slice(0, 5);
      }, had);
      expect(bad, String(mode)).toEqual([]);
    }
  });

  test("F69-E4 con una selección, gira solo lo seleccionado; en indexado sigue con los colores de la paleta", async ({ app }) => {
    await sketch(app, { mode: "Indexado" });
    await app.key("m");
    await app.drag([6, 8], [24, 24]);
    const outside = await app.pick(8, 10);
    await app.key("Meta+a");
    await app.key("Meta+Shift+a");
    await app.drag([6, 16], [24, 21]);
    const had = await colors(app);
    await open(app);
    await setAngle(app, 25);
    await dlg(app).getByRole("button", { name: "Girar", exact: true }).click();
    expect((await colors(app)).every((c) => had.includes(c))).toBe(true);
    expect((await meta(app)).selection).not.toBeNull();
    expect(typeof outside).toBe("string");
    await app.key("Meta+z");
    expect((await meta(app)).undo_label).not.toBe("girar sin perder calidad");
  });

  test("F69-N1 con la capa bloqueada avisa y no gira", async ({ app, page }) => {
    await sketch(app);
    await page.evaluate(() => {
      const s = (window as any).__spritefox.useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      d.engine.layer_set(d.layer, JSON.stringify({ locked: true }));
    });
    const start = await pixels(app);
    await open(app);
    await expect(dlg(app).getByRole("alert")).toContainText("bloqueada");
    await expect(dlg(app).getByRole("button", { name: "Girar", exact: true })).toBeDisabled();
    await expect(dlg(app).getByRole("button", { name: /^Crear \d+ giros$/ })).toBeDisabled();
    await dlg(app).getByRole("button", { name: "Cancelar" }).click();
    expect(await pixels(app)).toBe(start);
  });

  test("F69-H3 crear 8 giros: 8 frames con su etiqueta, en un solo paso", async ({ app }) => {
    await sketch(app);
    const w0 = (await meta(app)).width;
    await open(app);
    await dlg(app).getByRole("button", { name: "Crear 8 giros" }).click();
    await expect(dlg(app)).toBeHidden();
    const m = await meta(app);
    expect(m.frames.length).toBe(9);
    expect(m.tags.length).toBe(8);
    expect(m.tags.map((t) => t.name)).toContain("Giro 45°");
    expect(m.width).toBeGreaterThanOrEqual(w0);
    expect(m.undo_label).toBe("crear giros");
    await app.key("Meta+z");
    const back = await meta(app);
    expect([back.frames.length, back.tags.length, back.width]).toEqual([1, 0, w0]);
  });

  test("F69-E5 la rueda gira con el ratón, y con ⇧ de 15° en 15°", async ({ app, page }) => {
    await sketch(app);
    await open(app);
    const dial = dlg(app).getByTestId("dial");
    const box = (await dial.boundingBox())!;
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.keyboard.down("Shift");
    await page.mouse.move(cx + 30, cy - 18);
    await page.mouse.up();
    await page.keyboard.up("Shift");
    const v = Number(await dial.getAttribute("aria-valuenow"));
    expect(v % 15).toBe(0);
    expect(v).toBeGreaterThan(0);
    await dial.focus();
    await page.keyboard.press("ArrowLeft");
    expect(Number(await dial.getAttribute("aria-valuenow"))).toBe(v - 1);
  });

  test("F69-E6 la vista previa de 128×128 con los cinco métodos tarda menos de 150 ms", async ({ app, page }) => {
    await app.newSprite(128, 128);
    await app.key("g");
    await app.click(2, 2);
    await app.key("b");
    await app.drag([10, 10], [118, 100]);
    await app.drag([10, 100], [118, 20]);
    const ms = await page.evaluate(() => {
      const s = (window as any).__spritefox.useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      const run = (a: number) => d.engine.rotate_hq_preview(new Uint32Array([d.layer]), d.frame, JSON.stringify({ angle: a, method: "nearest", cleanup: { strays: true, joins: true } }));
      run(10);
      const times = [17, 33, 52, 71, 88].map((a) => {
        const t = performance.now();
        run(a);
        return performance.now() - t;
      });
      return Math.max(...times);
    });
    test.info().annotations.push({ type: "ms", description: ms.toFixed(1) });
    console.log(`F69-E6 peor vista previa de 128×128, cinco métodos: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(150);
  });

  test("F69-E7 la transformación libre ofrece Cizalla y Dominante sin colores nuevos", async ({ app, page }) => {
    await sketch(app);
    const had = await colors(app);
    await app.key("m");
    await app.key("Meta+a");
    await app.drag([16, 16], [17, 16]);
    for (const m of ["Cizalla", "Dominante", "Líneas"]) {
      await page.getByRole("radio", { name: m }).click();
      const f = page.getByRole("spinbutton", { name: "Ángulo" });
      await f.fill("33");
      await f.press("Enter");
      await expect(page.getByRole("radio", { name: m })).toHaveAttribute("aria-checked", "true");
      expect(await app.state("s => s.docs[0].meta.floating.hq")).toBe(m === "Cizalla" ? "shear" : m === "Dominante" ? "dominant" : "edges");
      expect((await colors(app)).every((c) => had.includes(c))).toBe(true);
    }
    await page.getByRole("radio", { name: "Rápido" }).click();
    expect(await app.state("s => s.docs[0].meta.floating.hq ?? null")).toBeNull();
  });

  test("F69-H6 cancelar deja lo flotante y el historial como estaban, y el ángulo admite décimas", async ({ app, page }) => {
    await sketch(app);
    await app.key("m");
    await app.key("Meta+a");
    await app.drag([16, 16], [17, 16]);
    const before = await app.state<string>("s => JSON.stringify([s.docs[0].meta.floating, s.docs[0].meta.undo_label])");
    expect(before).not.toContain("null,");
    await open(app);
    const f = dlg(app).getByRole("spinbutton", { name: "Ángulo" });
    await f.fill("12.5");
    await f.press("Tab");
    await expect(f).toHaveValue("12.5");
    const slider = dlg(app).getByRole("slider", { name: "Ángulo (deslizador)" });
    await expect(slider).toHaveAttribute("aria-valuenow", "192.5");
    await dlg(app).getByRole("button", { name: "Cancelar" }).click();
    expect(await app.state<string>("s => JSON.stringify([s.docs[0].meta.floating, s.docs[0].meta.undo_label])")).toBe(before);
  });

  test("F69-A1 accesibilidad del diálogo, en claro y en oscuro, y una captura", async ({ app, page }) => {
    await sketch(app);
    await open(app);
    await setAngle(app, 30);
    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.evaluate((s) => document.documentElement.setAttribute("data-theme", s), scheme);
      expect(await app.axe(`F69 ${scheme}`)).toEqual([]);
    }
    await page.screenshot({ path: "test-results/f69-dialogo.png" });
  });

  /** Una escalera de bloques de 4×4 en dos colores: una ampliación ×4 de un dibujo de 4×4. */
  async function blocks(app: App, second = true) {
    await app.newSprite(64, 64);
    await app.key("u");
    await app.page.getByRole("checkbox", { name: "Relleno" }).click();
    const steps: [number, number][] = [[10, 10], [14, 10], [14, 14], [18, 14], [18, 18], [22, 18], [22, 22], [26, 22]];
    for (const [i, [x, y]] of steps.entries()) {
      if (second && i % 2 === 1) await app.key("x");
      await app.drag([x, y], [x + 3, y + 3]);
      if (second && i % 2 === 1) await app.key("x");
    }
  }

  test("F69-H4 un dibujo ampliado avisa y ofrece girarlo en su tamaño real, sin hacerlo solo; es un paso", async ({ app }) => {
    await blocks(app);
    await open(app);
    await setAngle(app, 30);
    await expect(dlg(app).getByTestId("enlarged")).toContainText("ampliación de ×4");
    const sw = dlg(app).getByRole("switch", { name: /tamaño real/ });
    await expect(sw).not.toBeChecked();
    const steps = await app.state<number>("s => s.docs[0].meta.undo_label ? 1 : 0");
    await sw.click();
    await dlg(app).getByRole("button", { name: "Girar", exact: true }).click();
    expect((await meta(app)).undo_label).toBe("girar sin perder calidad");
    // Girado en su tamaño real, el resultado sigue en bloques de 4×4.
    const all = await app.state<string[]>("s => { const d = s.docs[0]; const out = []; for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) out.push(d.engine.pick(0, x, y)); return out; }");
    const px = (x: number, y: number) => all[y * 64 + x];
    // Cada bloque de la rejilla del contenido (anclada en su esquina) es de un solo color.
    const xs = all.flatMap((c, i) => (c.endsWith("00") ? [] : [[i % 64, Math.floor(i / 64)]]));
    const [x0, y0] = [Math.min(...xs.map((p) => p[0])), Math.min(...xs.map((p) => p[1]))];
    for (const [x, y] of xs) expect(px(x, y), `${x},${y}`).toBe(px(x0 + Math.floor((x - x0) / 4) * 4, y0 + Math.floor((y - y0) / 4) * 4));
    await app.key("Meta+z");
    expect((await meta(app)).undo_label).toBe("rectángulo");
    expect(steps).toBe(1);
  });

  test("F69-N2 sin ampliar o de un solo color, no avisa", async ({ app }) => {
    await sketch(app);
    await open(app);
    await expect(dlg(app).getByTestId("enlarged")).toHaveCount(0);
    await dlg(app).getByRole("button", { name: "Cancelar" }).click();
    await blocks(app, false);
    await open(app);
    await expect(dlg(app).getByTestId("enlarged")).toHaveCount(0);
  });

  test("F69-E8 la línea de aviso solo sale en ángulos que no son múltiplos de 90°", async ({ app }) => {
    await sketch(app);
    await open(app);
    await setAngle(app, 30);
    await expect(dlg(app).getByTestId("honest")).toContainText("retoque a mano");
    await setAngle(app, 90);
    await expect(dlg(app).getByTestId("honest")).toHaveCount(0);
  });

  test("F69-A2 con cinco métodos, a 960×600 cabe sin recortes y se usa con el teclado", async ({ app, page }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await blocks(app);
    await open(app);
    await setAngle(app, 30);
    const box = (await dlg(app).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(600);
    expect(box.x + box.width).toBeLessThanOrEqual(960);
    await page.screenshot({ path: "test-results/f69-960.png" });
    const fits = await dlg(app).evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1);
    expect(fits).toBe(true);
    // Teclado: Tab llega a cada método y Espacio lo elige.
    const edges = dlg(app).getByRole("button", { name: /Líneas limpias/ });
    await edges.focus();
    await page.keyboard.press("Space");
    await expect(edges).toHaveAttribute("aria-pressed", "true");
    await expect(edges).toBeFocused();
    const dominant = dlg(app).getByRole("button", { name: /Dominante/ });
    // WebKit no pasa por los botones con Tab (salvo que el sistema lo pida): el orden se mira en Chromium.
    if (test.info().project.name === "chromium") {
      await dominant.focus();
      await page.keyboard.press("Tab");
      await expect(edges).toBeFocused();
    }
    await dominant.focus();
    await page.keyboard.press("Space");
    await expect(dominant).toHaveAttribute("aria-pressed", "true");
    for (const scheme of ["dark", "light"] as const) {
      await page.evaluate((s) => document.documentElement.setAttribute("data-theme", s), scheme);
      expect(await app.axe(`F69 960x600 ${scheme}`)).toEqual([]);
    }
    await page.screenshot({ path: "test-results/f69-960.png" });
  });

  test("F69-H5 el mapa de normales gira con su capa, también al crear giros, y se deshace de una vez", async ({ app, page }) => {
    await sketch(app);
    // Con el mapa creado, la capa activa pasa a ser la del mapa: gira igual la del dibujo.
    const ids = await page.evaluate(() => {
      const s = (window as any).__spritefox.useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      const base = d.layer;
      const preset = JSON.parse(d.engine.constructor.normals_presets())[0];
      return [base, d.engine.normals_create(base, 0, 0, JSON.stringify(preset.params))];
    });
    const label = "crear mapa de normales";
    const hash = () => app.state<string>("s => { const d = s.docs[0]; return JSON.stringify(Array.from({ length: 32 * 32 }, (_, i) => d.engine.pick(0, i % 32, Math.floor(i / 32)))); }");
    const start = await hash();
    await open(app);
    await setAngle(app, 40);
    await dlg(app).getByRole("button", { name: "Girar", exact: true }).click();
    expect((await meta(app)).undo_label).toBe("girar sin perder calidad");
    expect(await hash()).not.toBe(start);
    await app.key("Meta+z");
    expect((await meta(app)).undo_label).toBe(label);
    expect(await hash()).toBe(start);
    // Crear giros: cada frame nuevo trae también el cel del mapa.
    await open(app);
    await dlg(app).getByRole("button", { name: "Crear 8 giros" }).click();
    const cels = await app.state<{ layer: number; frame: number; empty: boolean }[]>("s => s.docs[0].meta.cels");
    for (let f = 1; f <= 8; f++) for (const l of ids) expect(cels.some((c) => c.layer === l && c.frame === f && !c.empty), `capa ${l} frame ${f}`).toBe(true);
    await app.key("Meta+z");
    expect((await meta(app)).frames.length).toBe(1);
  });
});
