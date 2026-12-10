import { readFileSync } from "node:fs";
import { test, expect, type App } from "./fixtures";

/** F49: exportar sin los frames vacíos. */

/** Cada frame pintado lleva su color en (0, 0), para saber cuál es. */
const COLORS = ["#ff0000ff", "#00ff00ff", "#0000ffff", "#ffff00ff", "#ff00ffff", "#00ffffff"];

const claude = (app: App, tool: string, args: object) =>
  app.page.evaluate(([t, a]) => (window as any).__spritefox.claude(t, a) as Promise<{ text: string }>, [tool, args] as const);

/** Animación de 4×4 con `n` frames, de 110, 120… ms; solo los de `painted` tienen dibujo. */
async function animation(app: App, n: number, painted: number[], alpha = "ff") {
  await app.newSprite(4, 4);
  for (let f = 0; f < n; f++) {
    if (f > 0) await claude(app, "add_frame", { after: f - 1 });
    await claude(app, "set_frame_duration", { frame: f, duration_ms: 110 + f * 10 });
    if (painted.includes(f)) await claude(app, "set_pixels", { frame: f, pixels: [{ x: 0, y: 0, color: COLORS[f].slice(0, 7) + alpha }] });
  }
  expect((await app.meta()).frames).toHaveLength(n);
  await rename(app);
}

/** Con tildes, cada navegador escribe a su manera el nombre de lo descargado. */
const rename = (app: App) => app.state("s => (window.__spritefox.useApp.setState({ docs: s.docs.map(d => ({ ...d, name: 'anim' })) }), 0)");

async function tag(app: App, from: number, to: number, name: string, direction = "forward") {
  await app.page.evaluate(([a, b, n, dir]) => {
    const w = (window as any).__spritefox, s = w.useApp.getState(), d = s.docs.find((x: any) => x.id === s.activeId);
    d.engine.tag_add(a, b, n);
    d.engine.tag_set(JSON.parse(d.engine.meta()).tags.length - 1, JSON.stringify({ direction: dir }));
    w.useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
  }, [from, to, name, direction] as const);
}

async function dialog(app: App, kind: "export" | "sheet") {
  await app.state(`s => (window.__spritefox.useApp.setState({ dialog: { kind: '${kind}' } }), 0)`);
  const dlg = app.page.getByRole("dialog", { name: /^Exportar/ });
  await expect(dlg).toBeVisible();
  return dlg;
}
type Dlg = Awaited<ReturnType<typeof dialog>>;
const box = (dlg: Dlg) => dlg.getByRole("checkbox", { name: "Saltar frames vacíos" });
const go = (dlg: Dlg) => dlg.getByRole("button", { name: "Exportar…" });

function downloads(app: App) {
  const files: Record<string, Buffer> = {};
  app.page.on("download", async (d) => { files[d.suggestedFilename()] = readFileSync(await d.path()); });
  return files;
}

/** Exporta y devuelve lo descargado: nombre → bytes. */
async function save(app: App, dlg: Dlg, count: number) {
  const files = downloads(app);
  await go(dlg).click();
  await expect.poll(() => Object.keys(files).length).toBe(count);
  await expect(dlg).toBeHidden();
  return files;
}

/** Abre un archivo con el motor: por frame, color en (x, 0) y duración. */
const read = (app: App, bytes: Buffer, xs = [0]) =>
  app.page.evaluate(([b, at]) => {
    const e = (window as any).__spritefox.Engine.open(new Uint8Array(b), 1);
    const m = JSON.parse(e.meta());
    return m.frames.map((f: { duration_ms: number }, i: number) => [...at.map((x) => e.pick(i, x, 0) as string), f.duration_ms]);
  }, [[...bytes], xs] as const) as Promise<(string | number)[][]>;

test.describe("F49 Exportar sin los frames vacíos", () => {
  test("F49-H1 GIF: viene apagada; al marcarla dice cuántos y los deja fuera", async ({ app }) => {
    await animation(app, 5, [0, 2, 3]);
    const dlg = await dialog(app, "export");
    await expect(box(dlg)).not.toBeChecked();
    await expect(dlg.getByText("16×16 px · 5 frames")).toBeVisible();
    await box(dlg).click();
    await expect(dlg.getByText("Se saltarán 2 de 5.", { exact: true })).toBeVisible();
    await expect(dlg.getByText("16×16 px · 3 frames")).toBeVisible();
    expect(await app.axe("S24 saltando")).toEqual([]);
    const files = await save(app, dlg, 1);
    expect(await read(app, files["anim.gif"])).toEqual([[COLORS[0], 110], [COLORS[2], 130], [COLORS[3], 140]]);
  });

  test("F49-H2 secuencia de PNG: se numeran seguidos", async ({ app }) => {
    await animation(app, 4, [1, 3]);
    const dlg = await dialog(app, "export");
    await dlg.getByRole("radio", { name: "Secuencia PNG" }).click();
    await box(dlg).click();
    const files = await save(app, dlg, 2);
    expect(Object.keys(files).sort()).toEqual(["anim-1.png", "anim-2.png"]);
    expect((await read(app, files["anim-1.png"]))[0][0]).toBe(COLORS[1]);
    expect((await read(app, files["anim-2.png"]))[0][0]).toBe(COLORS[3]);
    await expect(app.page.getByText("2 PNG exportados", { exact: true })).toBeVisible();
  });

  test("F49-H3 sprite sheet: frames, duraciones y etiquetas del JSON cuadran con la imagen", async ({ app }) => {
    await animation(app, 6, [1, 2, 5]);
    await tag(app, 0, 2, "andar");
    await tag(app, 3, 4, "nada");
    await tag(app, 4, 5, "salto", "reverse");
    const dlg = await dialog(app, "sheet");
    await box(dlg).click();
    await expect(dlg.getByText("Se saltarán 3 de 6.", { exact: true })).toBeVisible();
    await expect(dlg.getByText(/^3 frames de 4×4 en 3×1: la imagen mide 12×4\./)).toBeVisible();
    await expect(dlg.getByText(/Sin frames, no sale la etiqueta «nada»\.$/)).toBeVisible();
    expect(await app.axe("S25 saltando")).toEqual([]);
    const files = await save(app, dlg, 2);
    const j = JSON.parse(files["anim-sheet.json"].toString());
    expect(j.size).toEqual([12, 4]);
    expect(j.frames.map((f: any) => [f.frame, f.x, f.duration_ms])).toEqual([[0, 0, 120], [1, 4, 130], [2, 8, 160]]);
    // «nada» se queda sin frames: no sale.
    expect(j.tags).toEqual([{ name: "andar", from: 0, to: 1, direction: "forward" }, { name: "salto", from: 2, to: 2, direction: "reverse" }]);
    expect((await read(app, files["anim-sheet.png"], [0, 4, 8]))[0].slice(0, 3)).toEqual([COLORS[1], COLORS[2], COLORS[5]]);
  });

  test("F49-H4 sin marcarla, los vacíos salen como siempre", async ({ app }) => {
    await animation(app, 4, [1, 3]);
    await tag(app, 2, 2, "pausa");
    let files = await save(app, await dialog(app, "export"), 1);
    expect(await read(app, files["anim.gif"])).toHaveLength(4);
    files = await save(app, await dialog(app, "sheet"), 2);
    const j = JSON.parse(files["anim-sheet.json"].toString());
    expect(j.frames.map((f: any) => f.frame)).toEqual([0, 1, 2, 3]);
    expect(j.tags).toEqual([{ name: "pausa", from: 2, to: 2, direction: "forward" }]);
  });

  test("F49-E1 una etiqueta de ida y vuelta rebota en los que quedan", async ({ app }) => {
    await animation(app, 6, [0, 2, 3, 5]);
    await tag(app, 1, 4, "corto");
    await tag(app, 0, 4, "ida y vuelta", "ping_pong");
    const dlg = await dialog(app, "export");
    await box(dlg).click();
    await dlg.getByRole("radio", { name: "ida y vuelta (1–5)" }).click();
    await expect(dlg.getByText("Se saltarán 2 de 5.", { exact: true })).toBeVisible();
    const files = await save(app, dlg, 1);
    expect((await read(app, files["anim.gif"])).map((f) => f[0])).toEqual([COLORS[0], COLORS[2], COLORS[3], COLORS[2]]);
  });

  test("F49-E2 cuentan las capas que se exportan: una oculta no", async ({ app }) => {
    await animation(app, 3, [0, 1]);
    const id = JSON.parse((await claude(app, "get_document", {})).text).layers[0].id;
    await claude(app, "add_layer", { name: "otra", above: id });
    await claude(app, "set_pixels", { layer: "otra", frame: 2, pixels: [{ x: 0, y: 0, color: COLORS[2] }] });
    let dlg = await dialog(app, "export");
    await box(dlg).click();
    await expect(dlg.getByText("No hay ninguno vacío.", { exact: true })).toBeVisible();
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await claude(app, "set_layer", { layer: "otra", visible: false });
    dlg = await dialog(app, "export");
    await expect(box(dlg)).not.toBeChecked();
    await box(dlg).click();
    await expect(dlg.getByText("Se saltará 1 de 3.", { exact: true })).toBeVisible();
  });

  test("F49-E3 por sub-píxel se ve un detalle que por píxel desaparece", async ({ app }) => {
    await app.newSprite(4, 4, { sub: "2×2" });
    await claude(app, "set_pixels", { frame: 0, pixels: [{ x: 0, y: 0, color: COLORS[0] }] });
    await claude(app, "add_frame", { after: 0 });
    await rename(app);
    await app.page.evaluate(() => {
      const s = (window as any).__spritefox.useApp.getState(), d = s.docs.find((x: any) => x.id === s.activeId);
      d.engine.stroke_begin(d.layer, 1, JSON.stringify({ tool: "pencil", color: "#00ff00ff", size: 1, shape: "square", angle: 0, unit: "subpixel", pixel_perfect: false, filled: false }), 0, 0);
      d.engine.stroke_end();
    });
    const dlg = await dialog(app, "export");
    await box(dlg).click();
    await expect(dlg.getByText("No hay ninguno vacío.", { exact: true })).toBeVisible();
    await dlg.getByRole("radio", { name: "Píxel", exact: true }).click();
    await expect(dlg.getByText("Se saltará 1 de 2.", { exact: true })).toBeVisible();
    await dlg.getByLabel("Escala").fill("2");
    const files = await save(app, dlg, 1);
    const gif = files["anim.gif"];
    expect(gif.readUInt16LE(6)).toBe(8);
    expect(await read(app, gif)).toHaveLength(1);
  });

  test("F49-E4 lo muy transparente se ve en un PNG y no en un GIF", async ({ app }) => {
    await animation(app, 2, [0, 1], "50");
    const dlg = await dialog(app, "export");
    await box(dlg).click();
    await expect(dlg.getByText("Todos están vacíos: no hay nada que exportar.", { exact: true })).toBeVisible();
    await dlg.getByRole("radio", { name: "Secuencia PNG" }).click();
    await expect(dlg.getByText("No hay ninguno vacío.", { exact: true })).toBeVisible();
    await expect(go(dlg)).toBeEnabled();
  });

  test("F49-E5 no sale con un frame suelto en PNG ni en .ase", async ({ app }) => {
    await animation(app, 2, []);
    const dlg = await dialog(app, "export");
    await box(dlg).click();
    await expect(go(dlg)).toBeDisabled();
    for (const name of ["PNG (un frame)", ".ase"]) {
      await dlg.getByRole("radio", { name, exact: true }).click();
      await expect(box(dlg)).toHaveCount(0);
      await expect(go(dlg)).toBeEnabled();
    }
  });

  test("F49-E6 Claude puede pedir que un PNG vacío no se guarde", async ({ app }) => {
    await animation(app, 2, [0]);
    const files = downloads(app);
    const r = await claude(app, "export_png", { path: "/tmp/vacio.png", frame: 1, skip_empty: true });
    expect(r.text).toBe("El frame 1 está vacío: no se ha exportado.");
    await claude(app, "export_png", { path: "/tmp/lleno.png", frame: 0, skip_empty: true });
    await claude(app, "export_png", { path: "/tmp/siempre.png", frame: 1 });
    await expect.poll(() => Object.keys(files).sort()).toEqual(["lleno.png", "siempre.png"]);
  });

  for (const kind of ["export", "sheet"] as const) {
    test(`F49-N1 todos vacíos (${kind}): lo avisa y no guarda nada`, async ({ app, page }) => {
      await animation(app, 3, []);
      const files = downloads(app);
      const dlg = await dialog(app, kind);
      await box(dlg).click();
      await expect(dlg.getByText("Todos están vacíos: no hay nada que exportar.", { exact: true })).toBeVisible();
      await expect(go(dlg)).toBeDisabled();
      await expect(dlg).not.toContainText("NaN");
      // Intro en un campo tampoco exporta.
      await dlg.getByLabel("Escala").focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
      expect(Object.keys(files)).toEqual([]);
      await expect(dlg).toBeVisible();
      // Al quitarla, se puede.
      await box(dlg).click();
      await expect(go(dlg)).toBeEnabled();
    });
  }
});
