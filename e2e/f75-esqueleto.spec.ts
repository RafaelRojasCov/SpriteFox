import { test, expect, type App } from "./fixtures";

/** F75: esqueleto — crear y posar sobre el lienzo. */

const settle = (app: App) => app.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30)))));

/**
 * Una pierna de 2 px de ancho en un sprite de 32×32 con tres frames iguales:
 * «Muslo» (rojo, filas 4–9) y «Canilla» (azul, filas 10–15), en las columnas 14–15.
 * Con `empty`, una tercera capa «Vacía» sin dibujo.
 */
async function leg(app: App, opts: { sub?: "2×2"; empty?: boolean } = {}) {
  await app.newSprite(32, 32, opts.sub ? { sub: opts.sub } : {});
  await app.page.evaluate((empty) => {
    const w = window as any;
    const s = w.__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const e = d.engine;
    const thigh = d.layer;
    e.layer_set(thigh, JSON.stringify({ name: "Muslo" }));
    e.mcp_call("draw", JSON.stringify({ shape: "rectangle", points: [[14, 4], [15, 9]], color: "#ff0000", filled: true }), thigh, 0);
    const shin = e.layer_add(thigh, false);
    e.layer_set(shin, JSON.stringify({ name: "Canilla" }));
    e.mcp_call("draw", JSON.stringify({ shape: "rectangle", points: [[14, 10], [15, 15]], color: "#0000ff", filled: true }), shin, 0);
    if (empty) e.layer_set(e.layer_add(shin, false), JSON.stringify({ name: "Vacía" }));
    e.frame_add(0, true);
    e.frame_add(1, true);
    w.__spritefox.useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, layer: thigh, meta: JSON.parse(e.meta()) } : x)) });
  }, !!opts.empty);
  await settle(app);
}

type Rig = { rest_frame: number; bones: { id: number; layer: number; parent: number | null; joint: [number, number] }[]; keys: { frame: number; bone: number; angle: number; dx: number; dy: number }[] } | null;
const rig = (app: App) => app.state<Rig>("s => JSON.parse(s.docs.find(d => d.id === s.activeId).engine.rig())");

/** Crea el esqueleto con todas las capas desde el comando. */
async function create(app: App) {
  await app.command("Esqueleto");
  const dlg = app.page.getByRole("dialog", { name: "Crear esqueleto" });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Crear esqueleto" }).click();
  await expect(dlg).toBeHidden();
  await settle(app);
}

const goFrame = async (app: App, f: number) => {
  await app.page.evaluate((f) => {
    const { useApp } = (window as any).__spritefox;
    const s = useApp.getState();
    useApp.setState({ docs: s.docs.map((x: any) => (x.id === s.activeId ? { ...x, frame: f } : x)) });
  }, f);
  await settle(app);
};

const framePixels = (app: App, f: number) =>
  app.page.evaluate(async (f) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const { framePixels } = await import("/src/engine/engine.ts");
    return Array.from(framePixels(d.engine, f));
  }, f);

test.describe("F75 Esqueleto", () => {
  test("F75-H1 crear desde el comando, dos piezas, aviso de la vacía", async ({ app }) => {
    await leg(app, { empty: true });
    await app.command("Esqueleto");
    const dlg = app.page.getByRole("dialog", { name: "Crear esqueleto" });
    await expect(dlg).toBeVisible();
    for (const n of ["Muslo", "Canilla", "Vacía"]) await expect(dlg.getByRole("checkbox", { name: n })).toBeChecked();
    await expect(dlg).toContainText("El frame 1 será la pose de reposo");
    expect(await app.axe("crear esqueleto")).toEqual([]);
    await dlg.getByRole("button", { name: "Crear esqueleto" }).click();
    await expect(dlg).toBeHidden();
    const r = await rig(app);
    expect(r!.bones.length).toBe(2);
    expect(r!.bones[0].joint).toEqual([15, 4]);
    expect(await app.state<string>("s => s.toast?.title ?? ''")).toContain("Vacía");
    expect(await app.state<string>("s => s.tool")).toBe("bones");
  });

  test("F75-H2 arrastrar el muslo 90° en el frame 3 posa y genera ese frame", async ({ app }) => {
    await leg(app);
    await create(app);
    await goFrame(app, 2);
    // De abajo del muslo hacia la izquierda de la articulación: un cuarto en sentido horario.
    await app.drag([15, 8], [11, 4]);
    await settle(app);
    const r = await rig(app);
    expect(r!.keys).toEqual([expect.objectContaining({ frame: 2, bone: r!.bones[0].id, angle: 90, dx: 0, dy: 0 })]);
    expect(await app.pick(11, 4, 2), "el muslo, tendido a la izquierda").toBe("#ff0000ff");
    expect(await app.pick(15, 8, 2), "donde estaba, nada").not.toBe("#ff0000ff");
    expect(await app.pick(15, 8, 1), "los otros frames, sin tocar").toBe("#ff0000ff");
  });

  test("F75-H3 teclado = arrastre", async ({ app }) => {
    // Un documento posado con el ratón y otro con el teclado: el mismo frame.
    await leg(app);
    await create(app);
    await goFrame(app, 2);
    await app.drag([15, 8], [11, 4]);
    const dragged = await framePixels(app, 2);
    await leg(app);
    await create(app);
    await goFrame(app, 2);
    await app.click(15, 8);
    for (let i = 0; i < 6; i++) await app.key("ArrowRight");
    await settle(app);
    const r = await rig(app);
    expect(r!.keys.find((k) => k.frame === 2)?.angle).toBe(90);
    expect(await framePixels(app, 2)).toEqual(dragged);
    await goFrame(app, 1);
    // Mayús: de un grado; Tab elige la siguiente pieza.
    await app.key("Shift+ArrowLeft");
    expect((await rig(app))!.keys.find((k) => k.frame === 1 && k.bone === r!.bones[0].id)?.angle).toBe(89);
    await app.key("Tab");
    await app.key("ArrowRight");
    expect((await rig(app))!.keys.find((k) => k.frame === 1 && k.bone === r!.bones[1].id)?.angle).toBe(15);
    // ⌫ quita la clave de la pieza elegida en este frame.
    await app.key("Backspace");
    expect((await rig(app))!.keys.some((k) => k.frame === 1 && k.bone === r!.bones[1].id)).toBe(false);
  });

  test("F75-H4 en el reposo, arrastrar mueve la articulación", async ({ app, page }) => {
    await leg(app);
    await create(app);
    await expect(page.getByText("Pose de reposo: arrastra para mover articulaciones")).toBeVisible();
    await app.drag([15, 4], [15, 6]);
    const r = await rig(app);
    expect(r!.bones[0].joint).toEqual([15, 6]);
    expect(r!.keys).toEqual([]);
  });

  test("F75-E1 Escape o ⌘Z durante el arrastre no deja clave", async ({ app, page }) => {
    await leg(app);
    await create(app);
    await goFrame(app, 2);
    const rev = (await app.meta()).revision;
    for (const cancel of ["Escape", "Meta+z"]) {
      const a = await app.screen(15, 8);
      const b = await app.screen(11, 4);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 4 });
      await page.keyboard.press(cancel);
      await page.mouse.up();
      await settle(app);
      expect((await rig(app))!.keys, cancel).toEqual([]);
      expect(await app.pick(15, 8, 2), cancel).toBe("#ff0000ff");
    }
    expect((await app.meta()).revision).toBe(rev);
  });

  test("F75-S1 documento con sub-píxeles: ⌥→ mueve 1 px = 2 finos", async ({ app }) => {
    await leg(app, { sub: "2×2" });
    await create(app);
    expect((await rig(app))!.bones[0].joint).toEqual([30, 8]);
    await goFrame(app, 1);
    await app.click(15, 8);
    await app.key("Alt+ArrowRight");
    await settle(app);
    const r = await rig(app);
    expect(r!.keys).toEqual([expect.objectContaining({ frame: 1, angle: 0, dx: 2, dy: 0 })]);
    expect(await app.pick(32, 16, 1), "el muslo, un píxel a la derecha").toBe("#ff0000ff");
    expect(await app.pick(28, 16, 1)).not.toBe("#ff0000ff");
  });
});
