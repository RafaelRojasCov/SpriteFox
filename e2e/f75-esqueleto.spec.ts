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

/** Claves por motor: [frame, índice de la pieza, ángulo]. */
const setKeys = async (app: App, keys: [number, number, number][]) => {
  await app.page.evaluate((keys) => {
    const { useApp } = (window as any).__spritefox;
    const s = useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const bones = JSON.parse(d.engine.rig()).bones;
    for (const [f, i, a] of keys) d.engine.rig_set_key(f, bones[i].id, a, 0, 0, "linear");
    useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
  }, keys);
  await settle(app);
};

/** Copias del último frame hasta tener `n` más. */
const addFrames = async (app: App, n: number) => {
  await app.page.evaluate((n) => {
    const { useApp } = (window as any).__spritefox;
    const s = useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    for (let i = 0; i < n; i++) d.engine.frame_add(d.meta.frames.length - 1 + i, true);
    useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
  }, n);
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

  test("F75-H10 borrar el frame de reposo avisa y el reposo pasa al anterior", async ({ app }) => {
    await leg(app);
    await goFrame(app, 1);
    await create(app);
    expect((await rig(app))!.rest_frame).toBe(1);
    await app.command("Borrar frame");
    await settle(app);
    expect((await rig(app))!.rest_frame).toBe(0);
    expect(await app.state<string>("s => s.toast?.title ?? ''")).toBe("La pose de reposo pasó al frame 1");
  });

  test("F75-H5 generar 8 frames entre dos poses, un solo deshacer", async ({ app, page }) => {
    await leg(app);
    await addFrames(app, 7);
    await create(app);
    await setKeys(app, [[1, 0, 0], [9, 0, 90]]);
    const before = await framePixels(app, 5);
    await page.getByRole("region", { name: "Esqueleto" }).getByRole("button", { name: "Generar frames…" }).click();
    const dlg = page.getByRole("dialog", { name: "Generar frames" });
    await expect(dlg.getByRole("spinbutton", { name: "Desde el frame" })).toHaveValue("2");
    await expect(dlg.getByRole("spinbutton", { name: "Hasta el frame" })).toHaveValue("10");
    await dlg.getByRole("button", { name: "Generar" }).click();
    await expect(dlg).toBeHidden();
    expect(await app.state<string>("s => s.toast?.title ?? ''")).toBe("9 frames generados");
    expect(await framePixels(app, 5)).not.toEqual(before);
    expect((await app.meta()).undo_label).toBe("generar frames");
    await app.key("Meta+z");
    expect(await framePixels(app, 5)).toEqual(before);
  });

  test("F75-H6 retoque conservado y reemplazado", async ({ app, page }) => {
    await leg(app);
    await create(app);
    await setKeys(app, [[2, 0, 90]]);
    const generate = async (choice?: string) => {
      await page.getByRole("region", { name: "Esqueleto" }).getByRole("button", { name: "Generar frames…" }).click();
      const dlg = page.getByRole("dialog", { name: "Generar frames" });
      if (choice) {
        await expect(dlg).toContainText("1 frame tiene retoques a mano");
        await expect(dlg.getByRole("radio", { name: "Conservar retoques" })).toBeChecked();
        await dlg.getByRole("radio", { name: choice }).click();
      }
      await dlg.getByRole("button", { name: "Generar" }).click();
      await expect(dlg).toBeHidden();
    };
    await generate();
    await app.page.evaluate(() => {
      const s = (window as any).__spritefox.useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      const thigh = JSON.parse(d.engine.rig()).bones[0].layer;
      d.engine.mcp_call("draw", JSON.stringify({ shape: "rectangle", points: [[0, 0], [0, 0]], color: "#00ff00", filled: true }), thigh, 2);
    });
    await generate("Conservar retoques");
    expect(await app.pick(0, 0, 2)).toBe("#00ff00ff");
    expect(await app.state<string>("s => s.toast?.title ?? ''")).toContain("1 con retoques se conservaron");
    await generate("Reemplazar");
    expect(await app.pick(0, 0, 2)).not.toBe("#00ff00ff");
  });

  test("F75-H7 marcas en la línea de tiempo siguen al mover un frame", async ({ app, page }) => {
    await leg(app);
    await create(app);
    await setKeys(app, [[2, 0, 30]]);
    await expect(page.getByRole("button", { name: /^Frame 1,.*pose de reposo/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Frame 3,.*pose clave/ })).toBeVisible();
    await goFrame(app, 2);
    await app.command("Mover frame a la izquierda");
    await settle(app);
    await expect(page.getByRole("button", { name: /^Frame 2,.*pose clave/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Frame 3,.*pose clave/ })).toHaveCount(0);
  });

  test("F75-H8 guardar y abrir conserva el esqueleto", async ({ app }) => {
    await leg(app);
    await create(app);
    await setKeys(app, [[2, 0, 45]]);
    const [a, b] = await app.page.evaluate(() => {
      const w = window as any;
      const s = w.__spritefox.useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      const back = w.__spritefox.Engine.open(d.engine.save(), 3);
      const strip = (r: any) => ({ rest: r.rest_frame, method: r.method, joints: r.bones.map((x: any) => x.joint), keys: r.keys.map((k: any) => [k.frame, k.angle, k.ease]) });
      return [strip(JSON.parse(d.engine.rig())), strip(JSON.parse(back.rig()))];
    });
    expect(b).toEqual(a);
  });

  test("F75-H9 borrar esqueleto deja los píxeles", async ({ app, page }) => {
    await leg(app);
    await create(app);
    await goFrame(app, 2);
    await app.drag([15, 8], [11, 4]);
    const posed = await framePixels(app, 2);
    await page.getByRole("region", { name: "Esqueleto" }).getByRole("button", { name: "Borrar esqueleto" }).click();
    const dlg = page.getByRole("dialog", { name: "Borrar esqueleto" });
    await expect(dlg).toContainText("Los píxeles se quedan como están");
    await dlg.getByRole("button", { name: "Borrar" }).click();
    await expect(dlg).toBeHidden();
    expect(await rig(app)).toBeNull();
    expect(await framePixels(app, 2)).toEqual(posed);
  });

  test("F75-R1 un arrastre se deshace de una vez: clave y píxeles", async ({ app }) => {
    await leg(app);
    await create(app);
    await goFrame(app, 2);
    await app.drag([15, 8], [11, 4]);
    await settle(app);
    expect((await rig(app))!.keys.length).toBe(1);
    await app.key("Meta+z");
    await settle(app);
    expect((await rig(app))!.keys, "la clave también se va").toEqual([]);
    expect(await app.pick(15, 8, 2)).toBe("#ff0000ff");
  });

  test("F75-R2 «Cómo sigue» no toca frames fuera del tramo de la clave", async ({ app, page }) => {
    await leg(app);
    await addFrames(app, 3);
    await create(app);
    await setKeys(app, [[2, 0, 90]]);
    const last = await framePixels(app, 5);
    await goFrame(app, 2);
    await page.getByRole("region", { name: "Esqueleto" }).getByRole("radio", { name: "Se mantiene" }).click();
    await settle(app);
    expect((await rig(app))!.keys[0]).toEqual(expect.objectContaining({ ease: "hold" }));
    expect(await framePixels(app, 5), "el frame 6, copia del reposo, queda igual").toEqual(last);
  });

  test("F75-R3 Tab recorre las piezas y después sale del lienzo", async ({ app, page }) => {
    await leg(app);
    await create(app);
    await app.click(15, 8);
    const onCanvas = () => page.evaluate(() => document.activeElement?.matches("canvas[data-canvas]") ?? false);
    expect(await onCanvas()).toBe(true);
    await app.key("Tab");
    expect(await onCanvas(), "con otra pieza por elegir, Tab se queda").toBe(true);
    await app.key("Tab");
    expect(await onCanvas(), "pasada la última pieza, Tab sigue de largo").toBe(false);
  });

  test("F75-R4 sin padre, el selector dice «Nada», y se puede volver a elegir", async ({ app, page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await leg(app);
    await create(app);
    const panel = page.getByRole("region", { name: "Esqueleto" });
    const thigh = panel.getByRole("combobox", { name: "Muslo cuelga de" });
    await expect(thigh).toHaveText("Nada");
    await thigh.click();
    await page.getByRole("option", { name: "Canilla" }).click();
    await expect(thigh).toHaveText("Canilla");
    await thigh.click();
    await page.getByRole("option", { name: "Nada" }).click();
    await expect(thigh).toHaveText("Nada");
    expect((await rig(app))!.bones[0].parent).toBeNull();
    expect(errors).toEqual([]);
  });

  test("F75-A1 axe en claro y oscuro a 960×600 con el panel y el diálogo", async ({ app, page }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await leg(app);
    await create(app);
    await goFrame(app, 2);
    await app.drag([15, 8], [11, 4]);
    const panel = page.getByRole("region", { name: "Esqueleto" });
    await expect(panel.getByRole("spinbutton", { name: "Ángulo" })).toBeVisible();
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
      await settle(app);
      expect(await app.axe(`panel ${theme}`)).toEqual([]);
      await panel.getByRole("button", { name: "Generar frames…" }).click();
      await expect(page.getByRole("dialog", { name: "Generar frames" })).toBeVisible();
      expect(await app.axe(`diálogo ${theme}`)).toEqual([]);
      await app.key("Escape");
    }
  });
});
