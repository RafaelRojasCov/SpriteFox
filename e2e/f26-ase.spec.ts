import { readFileSync } from "node:fs";
import { test, expect, FG, type App } from "./fixtures";

/** F26: abrir y exportar .ase. */

async function exportAse(app: App, pixel = false) {
  const { page } = app;
  await app.key("Alt+Shift+Meta+s");
  const dlg = page.getByRole("dialog", { name: /^Exportar/ });
  await dlg.getByRole("radio", { name: ".ase" }).click();
  if (pixel) await dlg.getByRole("radio", { name: "Píxel", exact: true }).click();
  const dl = page.waitForEvent("download");
  await dlg.getByRole("button", { name: "Exportar…" }).click();
  const file = await dl;
  await expect(dlg).toBeHidden();
  return { name: file.suggestedFilename(), buffer: readFileSync(await file.path()) };
}

async function open(app: App, name: string, buffer: Buffer) {
  const chooser = app.page.waitForEvent("filechooser");
  await app.key("Meta+o");
  await (await chooser).setFiles({ name, mimeType: "application/octet-stream", buffer });
}

/** Lo que se ve en cada frame. */
const seen = (app: App) =>
  app.state<string[]>(`s => { const d = s.docs.find((x) => x.id === s.activeId);
    return d.meta.frames.map((_, f) => Array.from(d.engine.export_png(f, 1, false)).join()); }`);
const what = (app: App) =>
  app.state(`s => { const m = s.docs.find((x) => x.id === s.activeId).meta;
    return { layers: m.layers.map((l) => [l.name, l.kind, l.depth, l.opacity, l.blend]), frames: m.frames, tags: m.tags.map((t) => [t.name, t.from, t.to, t.direction, t.repeat, t.color]), palette: m.palette }; }`);

/** Un .ase mínimo de 4×4, con un cel rojo de 2×1 en (1, 1) y los trozos que se pidan. */
function tiny(...extra: Buffer[]) {
  const chunk = (kind: number, data: Buffer) => {
    const h = Buffer.alloc(6);
    h.writeUInt32LE(data.length + 6, 0);
    h.writeUInt16LE(kind, 4);
    return Buffer.concat([h, data]);
  };
  const layer = Buffer.alloc(18 + 4);
  layer.writeUInt16LE(3, 0); // visible y editable
  layer[12] = 255;
  layer.writeUInt16LE(4, 16);
  layer.write("Roja", 18);
  const cel = Buffer.alloc(20 + 8);
  cel.writeInt16LE(1, 2);
  cel.writeInt16LE(1, 4);
  cel[6] = 255;
  cel.writeUInt16LE(2, 16);
  cel.writeUInt16LE(1, 18);
  Buffer.from([255, 0, 0, 255, 255, 0, 0, 255]).copy(cel, 20);
  const chunks = [chunk(0x2004, layer), chunk(0x2005, cel), ...extra.map((b) => chunk(b.readUInt16LE(0), b.subarray(2)))];
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(128 + 16);
  head.writeUInt16LE(0xa5e0, 4);
  head.writeUInt16LE(1, 6);
  head.writeUInt16LE(4, 8);
  head.writeUInt16LE(4, 10);
  head.writeUInt16LE(32, 12);
  head.writeUInt32LE(1, 14);
  head.writeUInt32LE(16 + body.length, 128);
  head.writeUInt16LE(0xf1fa, 132);
  head.writeUInt16LE(chunks.length, 134);
  head.writeUInt16LE(120, 136);
  return Buffer.concat([head, body]);
}

test.describe("F26 Abrir y exportar .ase", () => {
  test("F26-H1 exportar y volver a abrir: todo igual", async ({ app, page }) => {
    await app.openSample();
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await dlg.getByRole("radio", { name: ".ase" }).click();
    await expect(dlg.getByLabel("Escala")).toBeHidden();
    await expect(dlg.getByText(/^Para seguir en otro editor/)).toBeVisible();
    expect(await app.axe("S24 .ase")).toEqual([]);
    await page.keyboard.press("Escape");

    const before = [await what(app), await seen(app)];
    const file = await exportAse(app);
    expect(file.name).toBe("maceta (ejemplo).ase");
    expect(file.buffer.readUInt16LE(4)).toBe(0xa5e0);
    await open(app, "maceta.ase", file.buffer);
    await expect(page.getByRole("tab", { name: "maceta.ase" })).toBeVisible();
    expect([await what(app), await seen(app)]).toEqual(before);
    const m = await app.meta();
    expect([m.width, m.subdivision, m.dirty]).toEqual([32, 1, false]);
    // Guardar pide un .spritefox: el .ase no se pisa.
    const dl = page.waitForEvent("download");
    await app.key("Meta+s");
    expect((await dl).suggestedFilename()).toBe("maceta.spritefox");
  });

  test("F26-H2 a resolución de píxel", async ({ app }) => {
    await app.openSample();
    const { buffer } = await exportAse(app, true);
    await open(app, "chica.ase", buffer);
    await expect.poll(async () => (await app.meta()).width).toBe(16);
  });

  test("F26-H3 soltar un .ase en la ventana lo abre, también con otro sprite delante", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const data = await page.evaluateHandle((bytes) => {
      const t = new DataTransfer();
      t.items.add(new File([new Uint8Array(bytes)], "heroe.ase"));
      return t;
    }, [...tiny()]);
    await page.dispatchEvent("body", "drop", { dataTransfer: data });
    await expect(page.getByRole("tab", { name: "heroe.ase" })).toBeVisible();
    expect([await app.pick(1, 1), await app.pick(2, 1), await app.pick(3, 1)]).toEqual(["#ff0000ff", "#ff0000ff", "#00000000"]);
    const m = await app.meta();
    expect([m.layers[0].name, m.frames[0].duration_ms]).toEqual(["Roja", 120]);
    await app.click(0, 0);
    expect(await app.pick(0, 0)).toBe(FG);
  });

  test("F26-E1 indexado: los colores y el transparente", async ({ app }) => {
    await app.newSprite(8, 8, { mode: "Indexado" });
    await app.click(2, 2);
    const before = [await what(app), await seen(app)];
    const { buffer } = await exportAse(app);
    await open(app, "i.ase", buffer);
    await expect.poll(() => app.state("s => s.docs.length")).toBe(2);
    expect([await what(app), await seen(app)]).toEqual(before);
    expect(await app.state("s => s.docs[1].meta.color_mode")).toBe("indexed");
  });

  test("F26-E2 lo que SpriteFox no tiene se dice", async ({ app, page }) => {
    const slice = Buffer.alloc(2 + 4);
    slice.writeUInt16LE(0x2022, 0);
    await open(app, "con-slices.ase", tiny(slice));
    await expect(page.getByText("con-slices.ase se ha abierto sin las zonas con nombre (slices).", { exact: true })).toBeVisible();
  });

  test("F26-N1 un archivo dañado avisa y no abre nada", async ({ app, page }) => {
    await open(app, "roto.ase", tiny().subarray(0, 160));
    await expect(page.getByText(/^No se pudo abrir roto\.ase\. .*dañado/).first()).toBeVisible();
    expect(await app.state("s => s.docs.length")).toBe(0);
  });
});
