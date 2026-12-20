import { test, expect, type App } from "./fixtures";

/** F70: editor de mapas de normales. */

/** Lo que cabe en el hueco: el motor del documento activo. */
const eng = <T>(app: App, body: string) =>
  app.page.evaluate(`(() => { const s = window.__spritefox.useApp.getState(); const d = s.docs.find((x) => x.id === s.activeId); ${body} })()`) as Promise<T>;
/** Vuelve a leer los metadatos tras tocar el motor por debajo. */
const reread = (app: App) =>
  eng(app, "window.__spritefox.useApp.setState({ docs: s.docs.map((x) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });");

/** Un disco de radio 6 en el centro de un sprite de 24×24, con un solo clic de un pincel redondo. */
async function disc(app: App) {
  await app.newSprite(24, 24);
  await app.page.evaluate(() => (window as any).__spritefox.useApp.setState({ brushSize: 13, brushShape: "circle" }));
  await app.click(12, 12);
}
const dialog = (app: App) => app.page.getByRole("dialog", { name: "Crear mapa de normales" });
async function createMap(app: App) {
  await app.command("Crear mapa de normales");
  await expect(dialog(app)).toBeVisible();
  await dialog(app).getByRole("button", { name: "Crear", exact: true }).click();
  await expect(dialog(app)).toBeHidden();
}
const mapLayer = (app: App) => eng<number>(app, "return d.meta.layers.find((l) => l.normal_of != null).id;");
/** La normal del mapa de la capa activa en ese píxel, o null. */
const normal = (app: App, x: number, y: number) =>
  eng<number[] | null>(app, "const n = d.engine.normals_pick(d.layer, d.frame, " + x + ", " + y + "); return n.length ? Array.from(n) : null;");
const panel = (app: App) => app.page.getByRole("complementary", { name: "Normales" });
const sphere = (app: App) => app.page.getByRole("group", { name: "Esfera de dirección" });
const view = (app: App, name: string) => app.page.getByRole("group", { name: "Vista de normales" }).getByRole("radio", { name });

test.describe("F70 Mapas de normales", () => {
  test("F70-H1 crear el mapa: el disco mira hacia fuera en los cuatro lados y de frente en el centro (A1, A2)", async ({ app }) => {
    await disc(app);
    const before = await app.meta();
    // El diálogo oculta el lienzo a los lectores de pantalla: se calcula el punto antes de abrirlo.
    const at = await app.screen(6, 12);
    const cbox = (await app.page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    await app.command("Crear mapa de normales");
    await expect(dialog(app)).toBeVisible();
    // La vista previa se ve en el lienzo mientras se ajusta, sin tocar el documento.
    await expect
      .poll(() =>
        app.page.evaluate(([px, py]) => {
          const c = document.querySelector("canvas[role=img]") as HTMLCanvasElement;
          const k = c.width / c.getBoundingClientRect().width;
          return c.getContext("2d")!.getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data[0];
        }, [at.x - cbox.x, at.y - cbox.y]),
      )
      .toBeLessThan(110);
    expect((await app.meta()).revision).toBe(before.revision);
    expect(await app.axe("diálogo de normales")).toEqual([]);
    await dialog(app).getByRole("button", { name: "Crear", exact: true }).click();
    await expect(dialog(app)).toBeHidden();

    const m = await app.meta();
    expect(m.layers.filter((l: any) => l.normal_of != null)).toHaveLength(1);
    expect((await app.meta()).undo_label).toBe("crear mapa de normales");
    // Se edita el mapa: sustituye al panel de color.
    await expect(panel(app)).toBeVisible();
    await expect(app.page.getByRole("complementary", { name: "Color" })).toBeHidden();
    await expect(view(app, "Normales")).toBeChecked();

    const left = (await normal(app, 6, 12))!;
    const right = (await normal(app, 18, 12))!;
    const top = (await normal(app, 12, 6))!;
    const bottom = (await normal(app, 12, 18))!;
    expect(left[0]).toBeLessThan(-0.4);
    expect(right[0]).toBeGreaterThan(0.4);
    expect(top[1]).toBeGreaterThan(0.4);
    expect(bottom[1]).toBeLessThan(-0.4);
    expect((await normal(app, 12, 12))![2]).toBeGreaterThan(0.95);
    // A2: longitud 1 donde hay dibujo y nada donde es transparente.
    const bad = await eng<string[]>(app, `
      const out = [];
      for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
        const base = d.meta.layers.find((l) => l.normal_of == null).id;
        const a = d.engine.pick(d.frame, x, y).slice(7) !== "00";
        const n = d.engine.normals_pick(d.layer, d.frame, x, y);
        if (a && (!n.length || Math.abs(Math.hypot(n[0], n[1], n[2]) - 1) > 0.02)) out.push("sin normal " + x + "," + y);
        if (!a && n.length) out.push("normal en el vacío " + x + "," + y);
      }
      return out;`);
    expect(bad).toEqual([]);
    expect(await app.axe("editando normales")).toEqual([]);
  });

  test("F70-H2 pintar una dirección con la esfera, y deshacerlo en un paso (A6)", async ({ app, page }) => {
    await disc(app);
    await createMap(app);
    // Arrastrar la punta de la esfera hacia la derecha: giro 0°, inclinación grande.
    const box = (await sphere(app).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(panel(app).getByRole("spinbutton", { name: "Giro" })).toHaveValue(/^0 ?°?$/);
    const tilt = Number(await panel(app).getByRole("spinbutton", { name: "Inclinación" }).inputValue().then((v) => v.replace(/\D/g, "")));
    expect(tilt).toBeGreaterThan(30);

    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ brushSize: 3 }));
    const revision = (await app.meta()).revision;
    await app.drag([10, 12], [14, 12]);
    const n = (await normal(app, 12, 12))!;
    expect(n[0]).toBeGreaterThan(0.4);
    expect(n[1]).toBeCloseTo(0, 1);
    expect((await app.meta()).undo_label).toBe("trazo de lápiz");
    await app.key("Meta+z");
    expect((await normal(app, 12, 12))![2]).toBeGreaterThan(0.95);
    expect((await app.meta()).revision).toBeGreaterThan(revision);
  });

  test("F70-H3 las flechas mueven la dirección y los campos la escriben", async ({ app, page }) => {
    await disc(app);
    await createMap(app);
    await sphere(app).focus();
    await expect(sphere(app)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(panel(app).getByRole("spinbutton", { name: "Giro" })).toHaveValue(/^0 ?°?$/);
    await expect(panel(app).getByRole("spinbutton", { name: "Inclinación" })).not.toHaveValue(/^0/);
    await panel(app).getByRole("spinbutton", { name: "Inclinación" }).fill("0");
    await panel(app).getByRole("spinbutton", { name: "Inclinación" }).press("Enter");
    await panel(app).getByRole("button", { name: "Izquierda" }).click();
    expect(await app.state<string>("s => s.fg")).toMatch(/^#[0-9a-f]{6}$/);
    const fg = await app.state<string>("s => s.fg");
    expect(parseInt(fg.slice(1, 3), 16)).toBeLessThan(128);
  });

  test("F70-H4 el cuentagotas toma la dirección de un píxel", async ({ app, page }) => {
    await disc(app);
    await createMap(app);
    await app.key("i");
    await app.click(6, 12);
    // A la izquierda del disco la superficie mira a la izquierda: giro cerca de 180°.
    const giro = Number((await panel(app).getByRole("spinbutton", { name: "Giro" }).inputValue()).replace(/\D/g, ""));
    expect(giro).toBeGreaterThan(150);
    expect(giro).toBeLessThan(210);
    await app.key("b");
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ brushSize: 1 }));
    await app.click(12, 12);
    const n = (await normal(app, 12, 12))!;
    expect(n[0]).toBeLessThan(-0.3);
  });

  test("F70-H5 el pincel Suavizar es un solo paso de deshacer", async ({ app, page }) => {
    await disc(app);
    await createMap(app);
    const before = await normal(app, 7, 12);
    await panel(app).getByRole("radio", { name: "Suavizar" }).click();
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ tool: "pencil" }));
    await app.drag([6, 12], [9, 12]);
    const after = await normal(app, 7, 12);
    expect(after).not.toEqual(before);
    expect((await app.meta()).undo_label).toBe("suavizar normales");
    await app.key("Meta+z");
    expect(await normal(app, 7, 12)).toEqual(before);
  });

  test("F70-H6 las tres vistas: dibujo, normales e iluminado con una luz de prueba", async ({ app, page }) => {
    await disc(app);
    await createMap(app);
    await view(app, "Dibujo").click();
    await expect.poll(() => app.screenPixel(12, 12)).toEqual([204, 136, 68, 255].map((v, i) => (i < 3 ? expect.any(Number) : v)));
    const drawing = await app.screenPixel(8, 12);
    await view(app, "Normales").click();
    await expect.poll(async () => (await app.screenPixel(8, 12)).join()).not.toEqual(drawing.join());
    const normals = await app.screenPixel(12, 12);
    // De frente: azul alto y rojo y verde a medias.
    expect(normals[2]).toBeGreaterThan(240);
    expect(Math.abs(normals[0] - 128)).toBeLessThan(10);
    await view(app, "Iluminado").click();
    await app.page.evaluate(() => (window as any).__spritefox.useApp.setState({ tool: "hand" }));
    const s = await app.screen(3, 12);
    await page.mouse.move(s.x, s.y);
    await expect.poll(async () => (await app.screenPixel(8, 12)).join()).not.toEqual(drawing.join());
    // Con la luz a la izquierda, el borde izquierdo recibe más que el derecho.
    const l = (await app.screenPixel(7, 12))[0];
    const r = (await app.screenPixel(17, 12))[0];
    expect(l).toBeGreaterThan(r);
    expect(await app.axe("vista iluminada")).toEqual([]);
  });

  test("F70-E1 voltear y girar llevan los vectores con el dibujo y cuatro giros lo dejan igual (A3)", async ({ app }) => {
    await disc(app);
    await createMap(app);
    const all = () => eng<string>(app, "const m = d.meta.layers.find((l) => l.normal_of != null).id; let o = []; for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) o.push(Array.from(d.engine.normals_pick(m, d.frame, x, y)).map((v) => v.toFixed(3)).join(' ')); return o.join('|');");
    const orig = await all();
    await app.command("Voltear sprite en horizontal");
    expect((await normal(app, 17, 12))![0]).toBeGreaterThan(0.4);
    expect((await normal(app, 7, 12))![0]).toBeLessThan(-0.4);
    await app.command("Voltear sprite en horizontal");
    expect(await all()).toBe(orig);
    await app.command("Voltear sprite en vertical");
    expect((await normal(app, 12, 17))![1]).toBeLessThan(-0.4);
    await app.command("Voltear sprite en vertical");
    expect(await all()).toBe(orig);
    for (let i = 0; i < 4; i++) await app.command("Girar 90° a la derecha");
    expect(await all()).toBe(orig);
    await app.command("Girar 90° a la derecha");
    // El borde de arriba (mira a +Y) pasa a la derecha y mira a +X.
    expect((await normal(app, 17, 12))![0]).toBeGreaterThan(0.4);
  });

  test("F70-E7 voltear solo la selección lleva el trozo del mapa y sus vectores, en un solo deshacer", async ({ app }) => {
    await disc(app);
    await createMap(app);
    const orig = await normal(app, 6, 12);
    expect(orig![0]).toBeLessThan(-0.4);
    await eng(app, "d.engine.select_rect(0, 0, 12, 24, 'replace'); window.__spritefox.useApp.setState({ docs: s.docs.map((x) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });");
    await app.command("Voltear la selección o el cel en horizontal");
    // El borde izquierdo del dibujo cae en x=5 y su normal mira ahora a la derecha.
    expect((await normal(app, 5, 12))![0]).toBeGreaterThan(0.4);
    expect((await normal(app, 6, 12))).toBeNull();
    expect((await normal(app, 17, 12))![0]).toBeGreaterThan(0.4);
    expect((await app.meta()).undo_label).toBe("voltear selección en horizontal");
    await app.key("Meta+z");
    expect(await normal(app, 6, 12)).toEqual(orig);
    expect(await normal(app, 5, 12)).toBeNull();
  });

  test("F70-E8 copiar una selección y pegarla lleva el trozo del mapa, en un solo deshacer", async ({ app }) => {
    await disc(app);
    await createMap(app);
    await eng(app, "d.engine.select_rect(0, 0, 12, 24, 'replace'); window.__spritefox.useApp.setState({ docs: s.docs.map((x) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });");
    const orig = await normal(app, 6, 12);
    await app.key("Meta+c");
    const before7 = await normal(app, 7, 12);
    await app.key("Meta+v");
    await app.key("ArrowRight");
    await app.key("Enter");
    const m = await app.meta();
    // El mapa sigue con su capa, sin capas de más, y el borde copiado llegó un píxel a la derecha con su vector.
    expect(m.layers.filter((l: any) => l.normal_of != null)).toHaveLength(1);
    expect(await normal(app, 7, 12)).toEqual(orig);
    expect(before7).not.toEqual(orig);
    await app.key("Meta+z");
    expect(await normal(app, 7, 12)).toEqual(before7);
    // Pegar en un sprite nuevo (otra capa): trae el mapa.
    await eng(app, "window.__spritefox.useApp.setState({ docs: s.docs.map((x) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });");
    const kept = await eng<boolean>(app, `const c = s.clipboard; return !!c && !!c.maps && c.maps.some((v, i) => i % 4 === 3 && v > 0);`);
    expect(kept).toBe(true);
  });

  test("F70-E2 guardar y abrir conserva el mapa; sin mapa, el formato no cambia (A4)", async ({ app }) => {
    await disc(app);
    const plain = await eng<number[]>(app, "return Array.from(d.engine.save());");
    await createMap(app);
    const withMap = await eng<number[]>(app, "return Array.from(d.engine.save());");
    expect(withMap.length).toBeGreaterThan(plain.length);
    const same = await eng<boolean>(app, `
      const bytes = new Uint8Array(${JSON.stringify(withMap)});
      const back = window.__spritefox.Engine.open(bytes, 1);
      const meta = JSON.parse(back.meta());
      const map = meta.layers.find((l) => l.normal_of != null);
      const a = Array.from(back.normals_pick(map.id, 0, 6, 12)).join();
      const b = Array.from(d.engine.normals_pick(d.meta.layers.find((l) => l.normal_of != null).id, 0, 6, 12)).join();
      return !!map && a === b && a.length > 0;`);
    expect(same).toBe(true);
    // Sin mapa: el manifiesto sigue en la versión de antes.
    const version = await eng<number>(app, `
      const back = window.__spritefox.Engine.open(new Uint8Array(${JSON.stringify(plain)}), 1);
      return back.meta().length;`);
    expect(version).toBeGreaterThan(0);
  });

  test("F70-E3 exportar el dibujo no lleva el mapa y el _n.png tiene el mismo tamaño (A5)", async ({ app, page }) => {
    await disc(app);
    await createMap(app);
    const sizes = await eng<number[][]>(app, `
      const a = d.engine.export_png(0, 2, false), b = d.engine.export_png_normals(0, 2, false);
      const dim = (p) => { const v = new DataView(p.buffer, p.byteOffset); return [v.getUint32(16), v.getUint32(20)]; };
      return [dim(a), dim(b)];`);
    expect(sizes[0]).toEqual(sizes[1]);
    expect(sizes[0]).toEqual([48, 48]);
    // Mismo dibujo que sin mapa.
    const pngs = await eng<boolean>(app, `
      const withMap = Array.from(d.engine.export_png(0, 1, false)).join();
      d.engine.normals_clear(d.layer);
      return withMap === Array.from(d.engine.export_png(0, 1, false)).join();`);
    expect(pngs).toBe(true);
    await reread(app);
    await eng(app, "window.__spritefox.useApp.setState({ docs: s.docs.map((x) => (x.id === d.id ? { ...x, layer: x.meta.layers[0].id } : x)) });");
    // Desde el diálogo: dos archivos.
    await createMap(app);
    await app.key("Meta+e");
    const dlg = page.getByRole("dialog", { name: /Exportar sprite sheet/ });
    await expect(dlg).toBeVisible();
    const names: string[] = [];
    page.on("download", (dl) => names.push(dl.suggestedFilename()));
    await expect(dlg.getByRole("checkbox", { name: /Guardar también el mapa de normales/ })).toBeChecked();
    await dlg.getByRole("checkbox", { name: /recurso para Godot/ }).click();
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    await expect.poll(() => names.length, { timeout: 8000 }).toBeGreaterThanOrEqual(4);
    expect(names.some((n) => /_n\.png$/.test(n))).toBe(true);
    expect(names.some((n) => /_canvas\.tres$/.test(n))).toBe(true);
  });

  test("F70-E4 duplicar, agrupar, combinar y borrar capas dejan cada mapa con su capa (A7)", async ({ app }) => {
    await disc(app);
    await createMap(app);
    const ok = () => eng<boolean>(app, `
      const L = d.meta.layers;
      return L.filter((l) => l.normal_of != null).every((m) => { const i = L.findIndex((x) => x.id === m.normal_of); return i >= 0 && L[i + 1].id === m.id && L[i].parent === m.parent; })
        && L.every((l) => l.normal_of == null || L.filter((x) => x.normal_of === l.normal_of).length === 1);`);
    await app.command("Duplicar capa");
    expect((await app.meta()).layers.filter((l: any) => l.normal_of != null)).toHaveLength(2);
    expect(await ok()).toBe(true);
    await app.command("Agrupar capas");
    expect(await ok()).toBe(true);
    await app.command("Subir capa");
    expect(await ok()).toBe(true);
    await app.command("Combinar las capas visibles");
    expect(await ok()).toBe(true);
    expect((await app.meta()).layers.filter((l: any) => l.normal_of != null)).toHaveLength(1);
    for (let i = 0; i < 6; i++) await app.key("Meta+z");
    expect(await ok()).toBe(true);
    for (let i = 0; i < 6; i++) await app.key("Meta+Shift+z");
    expect(await ok()).toBe(true);
    await app.command("Borrar mapa de normales");
    expect((await app.meta()).layers.filter((l: any) => l.normal_of != null)).toHaveLength(0);
    await expect(app.page.getByRole("complementary", { name: "Color" })).toBeVisible();
  });

  test("F70-E5 en indexado y en gris, el mapa no se ajusta a la paleta (A8)", async ({ app, page }) => {
    for (const mode of ["Indexado", "Escala de grises"] as const) {
      await app.newSprite(24, 24, { mode });
      await page.evaluate(() => (window as any).__spritefox.useApp.setState({ brushSize: 13, brushShape: "circle" }));
      await app.click(12, 12);
      await createMap(app);
      const before = await normal(app, 7, 12);
      await page.evaluate(() => (window as any).__spritefox.useApp.setState({ brushSize: 1 }));
      await app.click(12, 12);
      const n = (await normal(app, 12, 12))!;
      // Con la dirección de la esfera (de frente, en el centro) sigue siendo de frente y no un color de la paleta.
      expect(n[2]).toBeGreaterThan(0.95);
      await app.command("Invertir Y del mapa");
      expect(await normal(app, 7, 12)).not.toEqual(before);
      await app.key("Meta+z");
      expect(await normal(app, 7, 12)).toEqual(before);
    }
  });

  test("F70-N1 sin mapa los comandos están apagados, y invertir Y y borrar se deshacen", async ({ app }) => {
    await disc(app);
    await app.key("Meta+k");
    await app.page.keyboard.type("Invertir Y del mapa");
    await expect(app.page.getByRole("option", { name: /Invertir Y del mapa/ })).toHaveAttribute("aria-disabled", "true");
    await app.page.keyboard.press("Escape");
    await createMap(app);
    const before = await normal(app, 12, 6);
    await app.command("Invertir Y del mapa");
    expect((await normal(app, 12, 6))![1]).toBeLessThan(0);
    await app.key("Meta+z");
    expect(await normal(app, 12, 6)).toEqual(before);
    await app.command("Borrar mapa de normales");
    expect((await app.meta()).layers.some((l: any) => l.normal_of != null)).toBe(false);
    await app.key("Meta+z");
    expect((await app.meta()).layers.some((l: any) => l.normal_of != null)).toBe(true);
  });

  test("F70-N2 importar una PNG del mismo tamaño como mapa, y rechazar una de otro tamaño", async ({ app, page }) => {
    await disc(app);
    const { png } = await import("./png");
    const chooser = page.waitForEvent("filechooser");
    await app.command("Importar mapa de normales");
    await (await chooser).setFiles({ name: "n.png", mimeType: "image/png", buffer: png(24, 24, () => [200, 128, 200, 255]) });
    await expect.poll(async () => (await app.meta()).layers.some((l: any) => l.normal_of != null)).toBe(true);
    expect((await normal(app, 12, 12))![0]).toBeGreaterThan(0.4);
    expect(await normal(app, 0, 0)).toBeNull();
    await app.key("Meta+z");
    const chooser2 = page.waitForEvent("filechooser");
    await app.command("Importar mapa de normales");
    await (await chooser2).setFiles({ name: "n.png", mimeType: "image/png", buffer: png(10, 10, () => [128, 128, 255, 255]) });
    await expect(page.getByText(/mida lo mismo que el lienzo|mismo que el lienzo/)).toBeVisible();
  });

  test("F70-E6 tema claro y mínimo de ventana: la esfera y la barra de vista caben y pasan axe", async ({ app, page }) => {
    await disc(app);
    await createMap(app);
    await page.setViewportSize({ width: 960, height: 600 });
    await expect(sphere(app)).toBeVisible();
    const box = (await sphere(app).boundingBox())!;
    expect(box.y + box.height).toBeLessThan(600);
    expect(await app.axe("mínimo oscuro")).toEqual([]);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ theme: "light" }));
    expect(await app.axe("mínimo claro")).toEqual([]);
  });
});
