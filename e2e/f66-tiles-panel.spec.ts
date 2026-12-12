/**
 * F66 Capas de tiles, la interfaz: crear una capa de tiles desde la timeline,
 * el panel del tileset (elegir un tile, el modo, volteos, añadir, borrar,
 * reordenar, propiedades), convertir capas y los comandos.
 */
import { expect, FG, test, type App } from "./fixtures";
import type { Page } from "@playwright/test";

type Tileset = { id: number; name: string; tile_w: number; tile_h: number; base_index: number; count: number };
type Layer = { id: number; name: string; kind: string; tileset?: number };

const tilesets = async (app: App) => ((await app.meta()) as unknown as { tilesets: Tileset[] }).tilesets;
const layers = async (app: App) => ((await app.meta()) as unknown as { layers: Layer[] }).layers;
const activeLayer = async (app: App) => {
  const { layer } = (await app.doc())!;
  return (await layers(app)).find((l) => l.id === layer)!;
};
const tile = (app: App) => app.state<number>("s => s.tile >>> 0");
const tileAt = (app: App, x: number, y: number) =>
  app.page.evaluate(([x, y]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((d: any) => d.id === s.activeId);
    return d.engine.tile_at(d.layer, d.frame, x, y) ?? null;
  }, [x, y] as const);

const panel = (page: Page) => page.getByRole("region", { name: "Tileset" });
const tilesList = (page: Page) => panel(page).getByRole("listbox");
const option = (page: Page, name: string) => tilesList(page).getByRole("option", { name, exact: true });

/** «Nueva capa de tiles…» desde la cabecera de las capas, con tiles de w×h. */
async function newTileLayer(app: App, w: number, h: number) {
  await app.page.getByRole("button", { name: /^Nueva capa de tiles…/ }).click();
  const dlg = app.page.getByRole("dialog", { name: "Nueva capa de tiles" });
  await expect(dlg).toBeVisible();
  await dlg.getByLabel("Ancho").fill(String(w));
  // Con el tamaño enlazado, el alto ya sigue al ancho; si no, se escribe.
  await dlg.getByLabel("Alto").fill(String(h));
  await dlg.getByRole("button", { name: "Crear" }).click();
  await expect(dlg).toBeHidden();
}

test.describe("F66 Capas de tiles (interfaz)", () => {
  test("F66-H1 crear una capa de tiles desde la timeline: icono, panel y un tile para empezar", async ({ app, page }) => {
    await app.newSprite(32, 32, { bg: "Transparente" });
    await expect(panel(page)).toHaveCount(0);
    await newTileLayer(app, 8, 8);

    const l = await activeLayer(app);
    expect(l.kind).toBe("tilemap");
    const [ts] = await tilesets(app);
    expect(ts).toMatchObject({ tile_w: 8, tile_h: 8, count: 2 });
    // Su fila dice que es de tiles.
    await expect(page.getByRole("listitem").filter({ hasText: l.name }).getByRole("button", { name: l.name, exact: true })).toHaveAttribute("aria-description", /capa de tiles/);

    // El panel, con el vacío y un tile vacío elegido.
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).getByRole("heading", { name: ts.name })).toBeVisible();
    await expect(tilesList(page).getByRole("option")).toHaveCount(2);
    await expect(option(page, "Tile 1")).toHaveAttribute("aria-selected", "true");
    expect(await tile(app)).toBe(1);

    // Accesible.
    expect(await app.axe("panel del tileset")).toEqual([]);
  });

  test("F66-H2 elegir un tile y cambiar entre píxeles y tiles", async ({ app, page }) => {
    await app.newSprite(32, 16, { bg: "Transparente" });
    await newTileLayer(app, 8, 8);
    // Modo píxeles (automático): pintar en una celda vacía crea un tile.
    await app.click(1, 1);
    await expect(tilesList(page).getByRole("option")).toHaveCount(3);
    expect(await tileAt(app, 1, 1)).toBe(2);

    await option(page, "Tile 2").click();
    expect(await tile(app)).toBe(2);
    await expect(option(page, "Tile 2")).toHaveAttribute("aria-selected", "true");

    // Píxeles → Tiles con el conmutador; el lápiz pone el tile entero.
    await panel(page).getByRole("radio", { name: "Tiles" }).click();
    expect(await app.state<string>("s => s.tileMode")).toBe("tiles");
    await app.click(20, 3);
    expect(await tileAt(app, 20, 3)).toBe(2);
    expect(await app.pick(17, 1)).toBe(FG);

    // Y de vuelta, con su atajo.
    await app.key("Alt+t");
    expect(await app.state<string>("s => s.tileMode")).toBe("pixels");
    await expect(panel(page).getByRole("radio", { name: "Píxeles" })).toHaveAttribute("aria-checked", "true");

    // El sub-modo, con lo que hace en su descripción.
    const manual = panel(page).getByRole("radio", { name: "Manual" });
    await expect(manual).toHaveAttribute("aria-description", /todas las celdas/);
    await manual.click();
    expect(await app.state<string>("s => s.tilePixelMode")).toBe("manual");

    // Con el teclado: las flechas eligen.
    await option(page, "Tile 2").focus();
    await page.keyboard.press("ArrowLeft");
    expect(await tile(app)).toBe(1);
    await expect(option(page, "Tile 1")).toBeFocused();
  });

  test("F66-H3 voltear y girar el tile elegido", async ({ app, page }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await newTileLayer(app, 4, 4);
    await app.click(0, 1);
    await option(page, "Tile 2").click();
    const preview = panel(page).getByRole("img");
    await expect(preview).toHaveAttribute("aria-label", "Tile 2, tal cual");

    await app.key("Alt+h");
    expect(await tile(app)).toBe((0x8000_0002) >>> 0);
    await expect(preview).toHaveAttribute("aria-label", "Tile 2, volteado en horizontal");
    await panel(page).getByRole("button", { name: /^Voltear en vertical/ }).click();
    await expect(preview).toHaveAttribute("aria-label", "Tile 2, girado 180°");
    await app.key("Alt+v");
    await app.key("Alt+h");
    await expect(preview).toHaveAttribute("aria-label", "Tile 2, tal cual");

    await app.key("Alt+r");
    await expect(preview).toHaveAttribute("aria-label", "Tile 2, girado a la derecha");
    await panel(page).getByRole("button", { name: /^Girar a la izquierda/ }).click();
    await expect(preview).toHaveAttribute("aria-label", "Tile 2, tal cual");
    await panel(page).getByRole("button", { name: /^Voltear por la diagonal/ }).click();
    await expect(preview).toHaveAttribute("aria-label", "Tile 2, volteado por la diagonal");

    // Se pone tal y como se ve: el píxel de la columna 0 pasa a la fila 0.
    await panel(page).getByRole("radio", { name: "Tiles" }).click();
    await app.click(9, 9);
    expect(await app.pick(9, 8)).toBe(FG);
    expect(await app.pick(8, 9)).toBe("#00000000");
  });

  test("F66-H4 añadir, duplicar, borrar y ordenar tiles; propiedades del tileset", async ({ app, page }) => {
    await app.newSprite(32, 8, { bg: "Transparente" });
    await newTileLayer(app, 8, 8);
    await app.click(1, 1);
    await app.click(10, 2);
    await expect(tilesList(page).getByRole("option")).toHaveCount(4); // vacío, 1 (vacío), 2 y 3

    // Añadir detrás del elegido.
    await option(page, "Tile 2").click();
    await panel(page).getByRole("button", { name: "Añadir tile" }).click();
    await expect(tilesList(page).getByRole("option")).toHaveCount(5);
    expect(await tile(app)).toBe(3);
    expect(await tileAt(app, 10, 2)).toBe(4); // el que había detrás se renumera

    // Duplicar el 2 desde el menú.
    await option(page, "Tile 2").click();
    await panel(page).getByRole("button", { name: "Opciones del tileset" }).click();
    await page.getByRole("button", { name: "Duplicar el tile elegido" }).click();
    await expect(tilesList(page).getByRole("option")).toHaveCount(6);
    expect(await tile(app)).toBe(3);

    // Borrar el elegido con la tecla: vuelve al de delante.
    await option(page, "Tile 3").focus();
    await page.keyboard.press("Backspace");
    await expect(tilesList(page).getByRole("option")).toHaveCount(5);
    expect(await tile(app)).toBe(2);

    // Borrar los que no se usan: el 1 y el que se añadió.
    await panel(page).getByRole("button", { name: "Opciones del tileset" }).click();
    await page.getByRole("button", { name: "Borrar los que no se usan" }).click();
    await expect(tilesList(page).getByRole("option")).toHaveCount(3);
    await expect(page.getByRole("status")).toContainText("Borrados 2 tiles");
    expect(await tileAt(app, 1, 1)).toBe(1);
    expect(await tileAt(app, 10, 2)).toBe(2);
    expect(await tile(app)).toBe(1); // el elegido sigue siendo el mismo dibujo, ahora el 1

    // Arrastrar el 2 delante del 1: las celdas siguen viéndose igual.
    const a = (await option(page, "Tile 1").boundingBox())!;
    const b = (await option(page, "Tile 2").boundingBox())!;
    await option(page, "Tile 1").click();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 6, a.y + a.height / 2, { steps: 6 });
    await page.mouse.up();
    expect(await tileAt(app, 1, 1)).toBe(2);
    expect(await tileAt(app, 10, 2)).toBe(1);
    expect(await tile(app)).toBe(2); // el elegido sigue siendo el mismo tile
    expect(await app.pick(1, 1)).toBe(FG);
    // Y con el teclado, de vuelta.
    await option(page, "Tile 2").focus();
    await page.keyboard.press("Alt+ArrowLeft");
    expect(await tileAt(app, 1, 1)).toBe(1);
    expect(await tile(app)).toBe(1);

    // Propiedades: nombre y número del primer tile.
    await panel(page).getByRole("button", { name: "Opciones del tileset" }).click();
    await page.getByRole("button", { name: "Propiedades del tileset…" }).click();
    const dlg = page.getByRole("dialog", { name: "Propiedades del tileset" });
    await dlg.getByLabel("Nombre").fill("Suelo");
    await dlg.getByLabel("Número del primer tile").fill("0");
    await dlg.getByRole("button", { name: "Aplicar" }).click();
    await expect(panel(page).getByRole("heading", { name: "Suelo" })).toBeVisible();
    await expect(option(page, "Tile 0")).toHaveAttribute("aria-selected", "true");
    expect((await tilesets(app))[0]).toMatchObject({ name: "Suelo", base_index: 0 });
  });

  test("F66-H5 convertir una capa en capa de tiles y de vuelta", async ({ app, page }) => {
    await app.newSprite(16, 8, { bg: "Transparente" });
    await app.click(1, 1);
    await app.click(9, 1); // la misma celda, repetida
    await page.getByRole("listitem").filter({ hasText: "Capa 1" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Convertir en capa de tiles…" }).click();
    const dlg = page.getByRole("dialog", { name: "Convertir en capa de tiles" });
    await dlg.getByLabel("Ancho").fill("8");
    await dlg.getByLabel("Alto").fill("8");
    await dlg.getByRole("button", { name: "Convertir" }).click();
    expect((await activeLayer(app)).kind).toBe("tilemap");
    expect((await tilesets(app))[0]).toMatchObject({ tile_w: 8, count: 2 });
    expect(await tileAt(app, 9, 1)).toBe(1);
    await expect(option(page, "Tile 1")).toHaveAttribute("aria-selected", "true");
    expect(await app.pick(9, 1)).toBe(FG);

    await page.getByRole("listitem").filter({ hasText: "Capa 1" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Convertir en capa normal" }).click();
    expect((await activeLayer(app)).kind).toBe("image");
    await expect(panel(page)).toHaveCount(0);
    expect(await app.pick(9, 1)).toBe(FG);

    // Y desde la búsqueda.
    await app.command("Convertir en capa de tiles");
    await page.getByRole("dialog", { name: "Convertir en capa de tiles" }).getByRole("button", { name: "Convertir" }).click();
    expect((await activeLayer(app)).kind).toBe("tilemap");
    await app.command("Convertir la capa de tiles en capa normal");
    expect((await activeLayer(app)).kind).toBe("image");
  });

  test("F66-E1 el tile elegido siempre existe: otra capa, otro tileset, tiles borrados; tiles no cuadrados", async ({ app, page }) => {
    await app.newSprite(32, 32, { bg: "Transparente" });
    await newTileLayer(app, 8, 8);
    await app.click(1, 1);
    await app.click(10, 1);
    await option(page, "Tile 3").click();

    // Una capa de tiles con su tileset nuevo, de 8×4: se elige su tile vacío.
    await newTileLayer(app, 8, 4);
    expect(await tile(app)).toBe(1);
    expect((await tilesets(app)).map((t) => t.count)).toEqual([4, 2]);
    // No cuadrado: girar y la diagonal, no.
    await expect(panel(page).getByRole("button", { name: /^Girar a la derecha/ })).toBeDisabled();
    await expect(panel(page).getByRole("button", { name: /^Voltear por la diagonal/ })).toBeDisabled();
    await expect(panel(page).getByRole("button", { name: /^Voltear en horizontal/ })).toBeEnabled();

    // Otra capa con el primer tileset: se elige su tile 1.
    await page.getByRole("button", { name: /^Nueva capa de tiles…/ }).click();
    const dlg = page.getByRole("dialog", { name: "Nueva capa de tiles" });
    await dlg.getByRole("radio", { name: "Uno que ya existe" }).click();
    await dlg.getByRole("combobox", { name: "Usar el tileset" }).click();
    await page.getByRole("option", { name: /^Tileset 1/ }).click();
    await dlg.getByRole("button", { name: "Crear" }).click();
    expect((await tilesets(app)).length).toBe(2);
    expect((await activeLayer(app)).tileset).toBe((await tilesets(app))[0].id);
    expect(await tile(app)).toBe(1);
    await expect(tilesList(page).getByRole("option")).toHaveCount(4);

    // Borrar los tiles que no se usan deja el elegido en uno que existe.
    await option(page, "Tile 3").click();
    await panel(page).getByRole("button", { name: "Añadir tile" }).click();
    expect(await tile(app)).toBe(4);
    await app.command("Borrar los tiles que no se usan");
    const count = (await tilesets(app))[0].count;
    expect(count).toBe(3);
    expect(await tile(app)).toBeLessThan(count);
    // Deshacer y rehacer tampoco lo dejan fuera.
    await app.key("Meta+z");
    await option(page, "Tile 4").click();
    await app.key("Shift+Meta+z");
    expect(await tile(app)).toBeLessThan((await tilesets(app))[0].count);
  });

  test("F66-N1 sin capa de tiles: ni panel ni comandos de tiles; el fondo no se convierte", async ({ app, page }) => {
    await app.newSprite(16, 16, { bg: "Blanco" });
    await expect(panel(page)).toHaveCount(0);
    const before = await app.state<number>("s => s.tile");
    await app.key("Alt+h");
    expect(await app.state<number>("s => s.tile")).toBe(before);
    await expect(page.getByRole("status")).toContainText("elige un tile que no sea el vacío");
    await app.key("Alt+t");
    expect(await app.state<string>("s => s.tileMode")).toBe("pixels");
    await expect(page.getByRole("status")).toContainText("elige antes una capa de tiles");
    // El fondo no se puede convertir en capa de tiles.
    await page.getByRole("listitem").filter({ hasText: "Fondo" }).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Convertir en capa de tiles…" })).toHaveAttribute("data-disabled", "");
    await page.keyboard.press("Escape");
    await app.command("Convertir en capa de tiles");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await layers(app)).every((l) => l.kind !== "tilemap")).toBe(true);
  });
  test("F66-E2 en una ventana baja y con la vista previa anclada, los colores siguen a la vista", async ({ app, page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await app.newSprite(32, 32, { bg: "Transparente" });
    await page.evaluate(() => {
      const s = (window as any).__spritefox.useApp;
      s.setState({ preview: { ...s.getState().preview, open: true, docked: true } });
    });
    await newTileLayer(app, 16, 16);
    const color = page.getByRole("complementary", { name: "Color" });
    const c = (await color.boundingBox())!;
    const t = (await panel(page).boundingBox())!;
    // El selector de color tiene su sitio y el tileset empieza donde acaba, sin taparlo.
    expect(c.height).toBeGreaterThanOrEqual(200);
    expect(t.y).toBeGreaterThanOrEqual(c.y + c.height - 1);
    await expect(page.getByRole("slider").first()).toBeInViewport();
    await expect(tilesList(page)).toBeVisible();
  });
});
