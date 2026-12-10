import { readFileSync } from "node:fs";
import { test, expect, FG, type App } from "./fixtures";
import { png } from "./png";

/** F46: capas de referencia. */

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];
const BLUE = [0, 0, 255, 255];
const WHITE = [255, 255, 255, 255];
/** Un color por esquina: rojo y verde arriba; azul y blanco abajo. */
const corners = (w: number, h = w) => png(w, h, (x, y) => [[RED, GREEN], [BLUE, WHITE]][+(y >= h / 2)][+(x >= w / 2)]);

async function add(app: App, buffer: Buffer, name = "foto.png") {
  const chooser = app.page.waitForEvent("filechooser");
  await app.command("imagen de referencia");
  await (await chooser).setFiles({ name, mimeType: "image/png", buffer });
}
/** Añade una y deja su opacidad al máximo, para comparar colores. */
async function addOpaque(app: App, buffer: Buffer) {
  await add(app, buffer);
  await expect(app.page.getByText("foto, añadida como referencia", { exact: true })).toBeVisible();
  await props(app, async (dlg) => dlg.getByRole("spinbutton", { name: "Opacidad" }).fill("255"));
}
/** Abre las propiedades de la referencia «foto», cambia algo y lo aplica. */
async function props(app: App, change: (dlg: ReturnType<App["page"]["getByRole"]>) => Promise<unknown>) {
  await row(app).dblclick();
  const dlg = app.page.getByRole("dialog", { name: "Imagen de referencia" });
  await change(dlg);
  await dlg.getByRole("button", { name: "Aplicar" }).click();
  await expect(dlg).toBeHidden();
}
const row = (app: App, name = "foto") => app.page.getByRole("list", { name: "Capas" }).getByRole("button", { name, exact: true });
const layers = (app: App) =>
  app.state<[string, string][]>("s => s.docs.find((d) => d.id === s.activeId).meta.layers.map((l) => [l.name, l.kind])");
const place = (app: App) =>
  app.state<number[] | null>("s => { const r = s.docs.find((d) => d.id === s.activeId).meta.layers.find((l) => l.reference)?.reference; return r ? [r.x, r.y, r.w, r.h] : null; }");
const exported = (app: App) => app.state<string>("s => { const d = s.docs.find((x) => x.id === s.activeId); return Array.from(d.engine.export_png(d.frame, 1, false)).join(); }");
/** Se lee la imagen en otro momento: se espera a verla. */
const shows = (app: App, x: number, y: number, c: number[]) => expect.poll(() => app.screenPixel(x, y), { message: `en ${x}, ${y}` }).toEqual(c);

test.describe("F46 Capas de referencia", () => {
  test("F46-H1 se añade desde la búsqueda, se ve en el lienzo y no es del dibujo", async ({ app, page }) => {
    await app.newSprite(16, 16);
    const [active, before, empty] = [(await app.doc()).layer, await exported(app), await app.screenPixel(5, 5)];
    await add(app, corners(8));
    await expect(page.getByText("foto, añadida como referencia", { exact: true })).toBeVisible();
    expect(await layers(app)).toEqual([["foto", "reference"], ["Capa 1", "image"]]);
    expect(await place(app)).toEqual([4, 4, 8, 8]);
    expect((await app.doc()).layer, "se sigue dibujando en la misma capa").toBe(active);
    expect(await app.axe("F46")).toEqual([]);
    // A media opacidad, se adivina el rojo sobre el damero.
    await expect.poll(async () => (await app.screenPixel(5, 5))[0] - empty[0]).toBeGreaterThan(50);
    expect([await app.pick(5, 5), await exported(app)]).toEqual(["#00000000", before]);
    // Lo que se pinta encima la tapa.
    await app.key("b");
    await app.click(5, 5);
    expect(await app.pick(5, 5)).toBe(FG);
    await shows(app, 5, 5, [0x6f, 0xcf, 0x6a, 255]);
    await app.key("Meta+z");
    await app.key("Meta+z");
    expect(await layers(app)).toEqual([["Capa 1", "image"]]);
  });

  test("F46-H2 está en todos los frames, y sobre un fondo se ve lo que tiene encima", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Blanco" });
    await app.key("Shift+n");
    await addOpaque(app, corners(8));
    expect(await layers(app)).toEqual([["Fondo", "image"], ["foto", "reference"], ["Capa 2", "image"]]);
    await row(app, "Capa 2").click();
    await app.key("b");
    await app.click(5, 5);
    await shows(app, 5, 5, [0x6f, 0xcf, 0x6a, 255]);
    await shows(app, 6, 6, RED);
    await shows(app, 10, 5, GREEN);
    await shows(app, 1, 1, WHITE);
    await app.key("Alt+n");
    await expect.poll(async () => (await app.doc()).frame).toBe(1);
    await shows(app, 6, 6, RED);
    // Oculta, no se ve.
    await app.page.getByRole("button", { name: "Ocultar foto" }).click();
    await shows(app, 6, 6, WHITE);
  });

  test("F46-H3 se mueve y se escala en el lienzo, en un paso cada vez", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await addOpaque(app, corners(8));
    await page.getByRole("button", { name: "Colocar" }).click();
    expect(await app.state("s => s.tool")).toBe("move");
    await expect(page.getByText("Arrastra para mover la referencia")).toBeVisible();
    await app.drag([7, 7], [9, 6]);
    expect(await place(app)).toEqual([6, 3, 8, 8]);
    await shows(app, 7, 5, RED);
    // La esquina de abajo a la derecha, de (14, 11) a (10, 9): guarda la proporción.
    await app.drag([13.5, 10.5], [9.5, 8.5]);
    expect(await place(app)).toEqual([6, 3, 6, 6]);
    await app.drag([11.5, 5.5], [13.5, 5.5], ["Shift"]);
    expect(await place(app), "⇧: solo a lo ancho").toEqual([6, 3, 8, 6]);
    await app.key("ArrowLeft");
    expect(await place(app)).toEqual([5, 3, 8, 6]);
    for (const p of [[6, 3, 8, 6], [6, 3, 6, 6], [6, 3, 8, 8], [4, 4, 8, 8]]) {
      await app.key("Meta+z");
      expect(await place(app)).toEqual(p);
    }
  });

  test("F46-H4 sus propiedades: sitio, tamaño y opacidad; y se guarda con el proyecto", async ({ app, page }) => {
    await app.newSprite(16, 16, { sub: "2×2" });
    await addOpaque(app, corners(8, 4));
    expect(await place(app)).toEqual([8, 12, 16, 8]);
    await props(app, async (dlg) => {
      expect(await app.axe("F46 propiedades")).toEqual([]);
      await dlg.getByLabel("X", { exact: true }).fill("0");
      await dlg.getByLabel("Ancho").fill("16");
      await dlg.getByLabel("Ancho").press("Tab");
      await expect(dlg.getByLabel("Alto")).toHaveValue("8");
    });
    expect(await place(app)).toEqual([0, 12, 32, 16]);
    await shows(app, 1, 7, RED);
    const dl = page.waitForEvent("download");
    await app.key("Meta+s");
    const buffer = readFileSync(await (await dl).path());
    const chooser = page.waitForEvent("filechooser");
    await app.key("Meta+o");
    await (await chooser).setFiles({ name: "otro.spritefox", mimeType: "application/octet-stream", buffer });
    await expect.poll(() => app.state("s => s.docs.length")).toBe(2);
    expect([await layers(app), await place(app)]).toEqual([[["foto", "reference"], ["Capa 1", "image"]], [0, 12, 32, 16]]);
    await shows(app, 1, 7, RED);
  });

  test("F46-H5 se conserva al exportar y abrir .ase", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await addOpaque(app, corners(8));
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await dlg.getByRole("radio", { name: ".ase" }).click();
    const dl = page.waitForEvent("download");
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    const buffer = readFileSync(await (await dl).path());
    await expect(dlg).toBeHidden();
    const chooser = page.waitForEvent("filechooser");
    await app.key("Meta+o");
    await (await chooser).setFiles({ name: "otro.ase", mimeType: "application/octet-stream", buffer });
    await expect.poll(() => app.state("s => s.docs.length")).toBe(2);
    expect([await layers(app), await place(app)]).toEqual([[["foto", "reference"], ["Capa 1", "image"]], [4, 4, 8, 8]]);
    await shows(app, 10, 5, GREEN);
  });

  test("F46-E1 gira y se voltea con el sprite", async ({ app }) => {
    await app.newSprite(16, 8);
    await addOpaque(app, corners(8, 4));
    expect(await place(app)).toEqual([4, 2, 8, 4]);
    await app.command("girar 90° a la derecha");
    await expect.poll(() => place(app)).toEqual([2, 4, 4, 8]);
    // A la derecha: lo de abajo a la izquierda (azul) pasa arriba a la izquierda.
    await shows(app, 2, 5, BLUE);
    await shows(app, 5, 5, RED);
    await app.command("voltear sprite en horizontal");
    await shows(app, 2, 5, RED);
    await shows(app, 5, 5, BLUE);
  });

  test("F46-E2 no se puede pintar en ella, ni mover si está bloqueada", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await addOpaque(app, corners(8));
    await row(app).click();
    await app.key("b");
    await app.click(6, 6);
    await expect(page.getByText("La capa de referencia es solo una guía")).toBeVisible();
    expect(await exported(app)).toBe(await (async () => { await app.key("g"); await app.click(6, 6); return exported(app); })());
    await app.key("i");
    await app.click(6, 6);
    await expect(page.getByText("Ahí no hay color")).toBeVisible();
    await page.getByRole("button", { name: "Bloquear foto" }).click();
    await app.key("v");
    await app.drag([7, 7], [10, 10]);
    await expect(page.getByText("La capa está bloqueada")).toBeVisible();
    expect(await place(app)).toEqual([4, 4, 8, 8]);
  });

  test("F46-N1 un archivo que no es una PNG no añade nada", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await add(app, Buffer.from("hola"), "rota.png");
    await expect(page.getByText("La imagen de referencia no es una PNG válida.", { exact: true })).toBeVisible();
    expect([await layers(app), (await app.meta()).dirty]).toEqual([[["Capa 1", "image"]], false]);
  });
});
