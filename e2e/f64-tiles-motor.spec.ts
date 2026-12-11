/**
 * F64 Capas de tiles, el motor (fase 1, sin panel todavía): una capa de tiles
 * nueva, dibujar un tile en modo píxeles y ponerlo con el lápiz en modo tiles.
 * La capa se crea por el motor y el modo se elige en el estado, como lo harán
 * los botones; el lápiz se usa con el ratón sobre el lienzo.
 */
import { expect, FG, test, type App } from "./fixtures";

const NONE = "#00000000";

/** Capa de tiles de 4×4 encima de la activa, elegida. */
async function tileLayer(app: App) {
  await app.page.evaluate(() => {
    const w = window as any;
    const s = w.__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const id = d.engine.layer_add_tilemap(d.layer, undefined, 4, 4);
    w.__spritefox.useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, layer: id, meta: JSON.parse(d.engine.meta()) } : x)) });
  });
}

/** Tile de la capa activa en el píxel (x, y) del frame actual. */
const tileAt = (app: App, x: number, y: number) =>
  app.page.evaluate(([x, y]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((d: any) => d.id === s.activeId);
    return d.engine.tile_at(d.layer, d.frame, x, y) ?? null;
  }, [x, y] as const);

const tiles = (app: App, settings: Record<string, unknown>) =>
  app.page.evaluate((v) => (window as any).__spritefox.useApp.setState(v), settings);

test.describe("F64 Capas de tiles (motor)", () => {
  test("F64-H1 dibujar un tile y repetirlo con el lápiz en modo tiles", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app);
    const meta = await app.meta();
    expect((meta as any).tilesets).toHaveLength(1);
    expect((meta as any).tilesets[0]).toMatchObject({ tile_w: 4, tile_h: 4, count: 1 });

    // Modo píxeles (automático): el trazo crea el tile 1 en la celda (0, 0).
    await app.click(1, 1);
    expect(await tileAt(app, 1, 1)).toBe(1);
    expect(((await app.meta()) as any).tilesets[0].count).toBe(2);

    // Modo tiles: el lápiz pone el tile 1 en otras dos celdas, de un trazo.
    await tiles(app, { tileMode: "tiles", tile: 1 });
    await app.drag([9, 5], [13, 5]);
    expect(await tileAt(app, 9, 5)).toBe(1);
    expect(await tileAt(app, 13, 5)).toBe(1);
    expect(await app.pick(9, 5)).toBe(FG);
    expect(await app.pick(13, 5)).toBe(FG);
    expect(await app.pick(10, 5)).toBe(NONE);
    // Y se ve en el lienzo.
    const [r, g, b] = await app.screenPixel(9, 5);
    expect("#" + [r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")).toBe(FG.slice(0, 7));

    // Un paso de deshacer por trazo.
    await app.key("Meta+z");
    expect(await tileAt(app, 9, 5)).toBe(0);
    expect(await tileAt(app, 13, 5)).toBe(0);
    expect(await app.pick(9, 5)).toBe(NONE);
    expect(await tileAt(app, 1, 1)).toBe(1);
    await app.key("Shift+Meta+z");
    expect(await tileAt(app, 13, 5)).toBe(1);
  });

  test("F64-H2 en modo píxeles, cambiar un tile repetido crea otro (automático)", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app);
    await app.click(1, 1);
    await tiles(app, { tileMode: "tiles", tile: 1 });
    await app.click(5, 1);
    await tiles(app, { tileMode: "pixels", tilePixelMode: "auto" });
    // Un píxel más en la segunda celda: el tile 1 sigue en la primera.
    await app.click(6, 2);
    expect(await tileAt(app, 1, 1)).toBe(1);
    expect(await tileAt(app, 5, 1)).toBe(2);
    expect(await app.pick(2, 2)).toBe(NONE);
    expect(await app.pick(6, 2)).toBe(FG);
  });

  test("F64-H3 el cuentagotas en modo tiles elige el tile de la celda, con sus volteos", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app);
    await app.click(0, 1);
    // Tile 1 volteado en horizontal: su píxel pasa de la columna 0 a la 3.
    await tiles(app, { tileMode: "tiles", tile: 0x8000_0001 });
    await app.click(5, 5);
    expect(await app.pick(7, 5)).toBe(FG);
    expect(await app.pick(4, 5)).toBe(NONE);
    await tiles(app, { tile: 0, tool: "pipette" });
    await app.click(6, 6);
    expect(await app.state<number>("s => s.tile")).toBe(0x8000_0001);
  });

  test("F64-E1 el modo tiles en una capa normal dibuja píxeles", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tiles(app, { tileMode: "tiles", tile: 1 });
    await app.click(3, 3);
    expect(await app.pick(3, 3)).toBe(FG);
  });
});
