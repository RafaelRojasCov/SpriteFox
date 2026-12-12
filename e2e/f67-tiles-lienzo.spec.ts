/**
 * F67 Capas de tiles en el lienzo: la cuadrícula del tileset, la celda bajo el
 * puntero y el tile que va a poner el lápiz, los trazos en modo tiles, el aviso
 * de las herramientas que ahí no sirven y la celda en la barra de estado.
 * El conmutador de modo y el panel son de otra parte: aquí el modo se pone en
 * el estado y las capas con las acciones de `src/state/tiles.ts`.
 */
import { expect, FG, test, type App } from "./fixtures";

const NONE = "#00000000";

/** Las acciones de `src/state/tiles.ts` (el mismo módulo que usa la app). */
const tilesApi = (app: App, fn: string, ...args: unknown[]) =>
  app.page.evaluate(async ([fn, args]) => {
    const m = await import(/* @vite-ignore */ "/src/state/tiles.ts");
    return (m as any)[fn as string](...(args as unknown[]));
  }, [fn, args] as const);

/**
 * Capa de tiles nueva encima de la activa, de w×h píxeles por tile. La interfaz
 * le pone un tile vacío para empezar; aquí se quita, para que el primer tile
 * que se pinta sea el 1.
 */
const tileLayer = async (app: App, w = 4, h = 4) => {
  await tilesApi(app, "addTilemapLayer", w, h);
  await tilesApi(app, "removeUnusedTiles");
  await app.page.waitForTimeout(80);
};

const set = (app: App, v: Record<string, unknown>) => app.page.evaluate((v) => (window as any).__spritefox.useApp.setState(v), v);

/** Modo tiles con ese tile elegido y esa herramienta. */
const tilesMode = (app: App, tool: string, tile = 1) => set(app, { tileMode: "tiles", tool, tile });

const tileAt = (app: App, x: number, y: number) =>
  app.page.evaluate(([x, y]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((d: any) => d.id === s.activeId);
    return d.engine.tile_at(d.layer, d.frame, x, y) ?? null;
  }, [x, y] as const);

/** El color que se ve en el canvas, en el punto (x, y) del sprite (con decimales, en píxeles). */
async function seen(app: App, x: number, y: number): Promise<[number, number, number]> {
  const p = await app.screen(x - 0.5, y - 0.5);
  const box = (await app.page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
  return app.page.evaluate(([px, py]) => {
    const c = document.querySelector("canvas[role=img]") as HTMLCanvasElement;
    const k = c.width / c.getBoundingClientRect().width;
    const d = c.getContext("2d")!.getImageData(Math.floor((px - 0.01) * k), Math.floor((py - 0.01) * k), 1, 1).data;
    return [d[0], d[1], d[2]] as [number, number, number];
  }, [p.x - box.x, p.y - box.y]);
}

/** ¿Es ese color del naranja de la cuadrícula o de la celda (y no del gris del damero)? */
const warm = ([r, , b]: number[]) => r - b > 25;

const hover = async (app: App, x: number, y: number) => {
  const p = await app.screen(x, y);
  await app.page.mouse.move(p.x, p.y);
  await app.page.waitForTimeout(80);
};

const status = (app: App) => app.page.getByRole("group", { name: "Estado" });
const revision = async (app: App) => (await app.meta()).revision;

test.describe("F67 Capas de tiles en el lienzo", () => {
  test("F67-H1 la cuadrícula de tiles se ve solo en una capa de tiles, sin tocar las demás rejillas", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    // Capa normal: ni rastro, ni siquiera con la rejilla de píxeles.
    await set(app, { grid: { ...(await app.state<any>("s => s.grid")), pixel: true } });
    await app.page.waitForTimeout(80);
    expect(warm(await seen(app, 4, 8))).toBe(false);
    const normal = await app.state<number>("s => s.docs.find(d => d.id === s.activeId).layer");

    await tileLayer(app, 4, 4);
    // En el borde entre las celdas 0 y 1 (x = 4), sobre una fila cualquiera, y en el medio de una celda no.
    expect(warm(await seen(app, 4, 6.5))).toBe(true);
    expect(warm(await seen(app, 8, 6.5))).toBe(true);
    expect(warm(await seen(app, 6.5, 6.5))).toBe(false);
    expect(warm(await seen(app, 6.5, 4))).toBe(true);
    // La rejilla configurable y la de píxeles siguen ahí: la de píxeles pinta en x = 5.
    expect(await app.state("s => s.grid.pixel")).toBe(true);
    expect(warm(await seen(app, 5, 6.5))).toBe(false);

    // Otra capa: se va.
    await app.page.evaluate((id) => {
      const w = window as any;
      const s = w.__spritefox.useApp.getState();
      w.__spritefox.useApp.setState({ docs: s.docs.map((d: any) => (d.id === s.activeId ? { ...d, layer: id } : d)) });
    }, normal);
    await app.page.waitForTimeout(80);
    expect(warm(await seen(app, 4, 6.5))).toBe(false);
  });

  test("F67-H2 la cuadrícula respeta los sub-píxeles 2×2 y las proporciones 2:1", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente", sub: "2×2" });
    await tileLayer(app, 4, 4);
    expect(warm(await seen(app, 4, 6.5))).toBe(true);
    expect(warm(await seen(app, 4.5, 6.5))).toBe(false); // una línea de sub-píxel no es de tiles
    expect(warm(await seen(app, 6.5, 8))).toBe(true);
    // Píxeles 2:1: la cuadrícula sigue a los píxeles, que van el doble de anchos.
    await app.command("Propiedades del sprite");
    const dlg = app.page.getByRole("dialog", { name: /Propiedades/ });
    await dlg.getByRole("radio", { name: "Ancho 2:1" }).click();
    await dlg.getByRole("button", { name: "Cerrar" }).click();
    await app.page.waitForTimeout(80);
    expect(warm(await seen(app, 4, 6.5))).toBe(true);
    expect(warm(await seen(app, 6.5, 4))).toBe(true);
    expect(warm(await seen(app, 5.5, 6.5))).toBe(false);
    await tilesMode(app, "pencil", 1);
    await hover(app, 6, 6);
    expect(warm(await seen(app, 7.5, 5.5))).toBe(true);
    expect(warm(await seen(app, 3.5, 5.5))).toBe(false);
  });

  test("F67-H3 en modo tiles se resalta la celda bajo el puntero", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app, 4, 4);
    await tilesMode(app, "pencil", 1);
    await hover(app, 6, 6); // celda (1, 1)
    expect(warm(await seen(app, 6.5, 5.5))).toBe(true);
    expect(warm(await seen(app, 10.5, 10.5))).toBe(false);
    await hover(app, 10, 10);
    expect(warm(await seen(app, 10.5, 10.5))).toBe(true);
    expect(warm(await seen(app, 6.5, 5.5))).toBe(false);
    // En modo píxeles no hay celda resaltada.
    await set(app, { tileMode: "pixels" });
    await hover(app, 6, 6);
    expect(warm(await seen(app, 6.5, 5.5))).toBe(false);
  });

  test("F67-H4 el lápiz enseña el tile que va a poner, con sus volteos", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app, 4, 4);
    await app.click(0, 0); // tile 1: solo el píxel (0, 0), en verde
    await tilesMode(app, "pencil", 1);
    await hover(app, 9, 9); // celda (2, 2): el verde iría en (8, 8)
    const green = ([r, g]: number[]) => g - r > 10;
    expect(green(await seen(app, 8.5, 8.5))).toBe(true);
    expect(green(await seen(app, 11.5, 8.5))).toBe(false);
    // Volteado en horizontal: pasa a la otra punta de la fila.
    await tilesMode(app, "pencil", 0x8000_0001);
    expect(green(await seen(app, 11.5, 8.5))).toBe(true);
    expect(green(await seen(app, 8.5, 8.5))).toBe(false);
    // En vertical y en diagonal.
    await tilesMode(app, "pencil", 0x4000_0001);
    expect(green(await seen(app, 8.5, 11.5))).toBe(true);
    await tilesMode(app, "pencil", 0x2000_0001 | 0x8000_0000);
    // diagonal y luego H: (0,0) → (0,0) → (3,0)
    expect(green(await seen(app, 11.5, 8.5))).toBe(true);
    // Solo es una vista previa: la capa no cambió.
    expect(await tileAt(app, 9, 9)).toBe(0);
  });

  test("F67-H5 el lápiz pinta tiles: clics sueltos y arrastres, también rápidos", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app, 4, 4);
    await app.click(0, 0);
    await tilesMode(app, "pencil", 1);
    await app.click(6, 6);
    expect(await tileAt(app, 6, 6)).toBe(1);
    expect(await tileAt(app, 10, 6)).toBe(0);
    expect(await app.pick(4, 4)).toBe(FG);
    expect((await seen(app, 4.5, 4.5))[1]).toBeGreaterThan(150); // se ve pintado
    // Arrastre rápido de un lado a otro, de un solo movimiento.
    const a = await app.screen(1, 13);
    const b = await app.screen(14, 13);
    await app.page.mouse.move(a.x, a.y);
    await app.page.mouse.down();
    await app.page.mouse.move(b.x, b.y);
    await app.page.mouse.up();
    for (const x of [1, 5, 9, 13]) expect(await tileAt(app, x, 13)).toBe(1);
    // Un paso de deshacer por gesto.
    await app.key("Meta+z");
    for (const x of [1, 5, 9, 13]) expect(await tileAt(app, x, 13)).toBe(0);
    expect(await tileAt(app, 6, 6)).toBe(1);
    expect(await app.pick(13, 12)).toBe(NONE);
  });

  test("F67-H6 el borrador deja la celda vacía y se repinta", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app, 4, 4);
    await app.click(0, 0);
    await tilesMode(app, "pencil", 1);
    await app.drag([1, 5], [14, 5]);
    for (const x of [1, 5, 9, 13]) expect(await tileAt(app, x, 5)).toBe(1);
    await set(app, { tool: "eraser" });
    await app.click(5, 5);
    expect(await tileAt(app, 5, 5)).toBe(0);
    expect(await tileAt(app, 9, 5)).toBe(1);
    expect(await app.pick(4, 4)).toBe(NONE);
    await app.drag([8, 6], [14, 6]);
    expect(await tileAt(app, 9, 5)).toBe(0);
    expect(await tileAt(app, 13, 5)).toBe(0);
    expect(await tileAt(app, 1, 5)).toBe(1);
    expect(await app.pick(8, 4)).toBe(NONE);
    // Marca la celda con una cruz: en el centro de la diagonal hay tinta.
    await hover(app, 1, 1);
    expect(warm(await seen(app, 2, 2))).toBe(true);
  });

  test("F67-H7 el bote rellena celdas contiguas del mismo tile", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app, 4, 4);
    await app.click(0, 0);
    await tilesMode(app, "pencil", 1);
    // Una fila de tiles que parte la capa en dos.
    await app.drag([1, 9], [14, 9]);
    await set(app, { tool: "bucket" });
    await app.click(13, 1);
    for (const [x, y] of [[1, 1], [13, 1], [13, 5], [5, 5]]) expect(await tileAt(app, x, y)).toBe(1);
    expect(await tileAt(app, 1, 13)).toBe(0); // la parte de abajo, no
    expect(await app.pick(12, 4)).toBe(FG);
    expect(await app.pick(1, 12)).toBe(NONE);
    await app.key("Meta+z");
    expect(await tileAt(app, 13, 1)).toBe(0);
    expect(await tileAt(app, 1, 9)).toBe(1);
  });

  test("F67-H8 el cuentagotas elige el tile y resalta la celda", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app, 4, 4);
    await app.click(0, 0);
    await tilesMode(app, "pencil", 0x8000_0001);
    await app.click(9, 9);
    await set(app, { tool: "pipette", tile: 1 });
    await hover(app, 10, 10);
    // Resalta con un marco (sin relleno): arriba a la izquierda de la celda (2, 2), pegado al borde.
    const frame = await seen(app, 8.03, 10);
    const inner = await seen(app, 10, 10);
    expect(Math.abs(frame[0] - inner[0]) + Math.abs(frame[1] - inner[1])).toBeGreaterThan(40);
    await app.click(10, 10);
    expect(await app.state<number>("s => s.tile")).toBe(0x8000_0001);
  });

  test("F67-N1 las herramientas que en modo tiles no sirven avisan y no cambian nada", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app, 4, 4);
    await app.click(0, 0);
    await tilesMode(app, "pencil", 1);
    const rev = await revision(app);
    for (const [tool, label] of [["line", "línea"], ["marquee", "selección"], ["rectangle", "rectángulo"], ["gradient", "degradado"], ["move", "mover"]]) {
      await set(app, { tool, status: null });
      await hover(app, 5, 5);
      expect(await app.page.getByRole("img", { name: /lienzo/i }).evaluate((e) => (e as HTMLElement).style.cursor), label).toBe("not-allowed");
      await app.drag([3, 3], [10, 10]);
      await expect(status(app).getByRole("status"), label).toContainText("En modo tiles solo sirven el lápiz");
    }
    expect(await revision(app)).toBe(rev);
    // La mano y el zoom siguen valiendo, y el lápiz tiene su cursor de siempre.
    await set(app, { tool: "pencil" });
    await hover(app, 5, 5);
    expect(await app.page.getByRole("img", { name: /lienzo/i }).evaluate((e) => (e as HTMLElement).style.cursor)).not.toBe("not-allowed");
  });

  test("F67-E1 en una capa normal el modo tiles no cambia nada: sin cuadrícula, sin aviso", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tilesMode(app, "line", 1);
    await app.drag([2, 2], [12, 2]);
    expect(await app.pick(7, 2)).toBe(FG);
    await expect(status(app).getByRole("status")).not.toContainText("modo tiles");
    expect(warm(await seen(app, 4, 6.5))).toBe(false);
    await hover(app, 6, 6);
    expect(warm(await seen(app, 6.5, 5.5))).toBe(false);
  });

  test("F67-E2 con la subdivisión 2×2 los tiles se pintan y se resaltan por celda entera", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente", sub: "2×2" });
    await tileLayer(app, 4, 4);
    await app.click(0, 0);
    await tilesMode(app, "pencil", 1);
    await hover(app, 6, 6);
    expect(warm(await seen(app, 4.2, 4.2))).toBe(true);
    expect(warm(await seen(app, 7.8, 7.8))).toBe(true);
    expect(warm(await seen(app, 9, 9))).toBe(false);
    await app.click(6, 6);
    expect(await tileAt(app, 8, 8)).toBe(1); // en píxeles finos: el (4, 4) son 8 finos
    expect(await tileAt(app, 18, 8)).toBe(0);
  });

  test("F67-H9 la barra de estado dice la celda y el tile bajo el puntero", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    // Capa normal: nada de celdas.
    await hover(app, 6, 6);
    await expect(status(app)).not.toContainText("Celda");
    await tileLayer(app, 4, 4);
    await hover(app, 6, 6);
    await expect(status(app)).toContainText("Celda 1, 1 · tile vacío");
    await app.click(0, 0);
    await hover(app, 2, 2);
    await expect(status(app)).toContainText("Celda 0, 0 · tile 1");
    // Volteado, y con otro número de partida.
    await tilesMode(app, "pencil", 0x8000_0001 | 0x4000_0000);
    await app.click(9, 9);
    await hover(app, 10, 10);
    await expect(status(app)).toContainText("Celda 2, 2 · tile 1 (volteado H + V)");
    const ts = await app.state<number>("s => s.docs.find(d => d.id === s.activeId).meta.tilesets[0].id");
    await tilesApi(app, "setTileset", ts, { base_index: 5 });
    await hover(app, 10.5, 10.5);
    await expect(status(app)).toContainText("tile 5 (volteado H + V)");
    // Fuera del lienzo, sin celda.
    await app.page.mouse.move(5, 500);
    await expect(status(app)).not.toContainText("Celda");
  });

  test("F67-H10 en modo píxeles manual se repintan todas las celdas que usan el mismo tile", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Transparente" });
    await tileLayer(app, 4, 4);
    await app.click(0, 0);
    await tilesMode(app, "pencil", 1);
    await app.click(9, 9); // el tile 1 también en la celda (2, 2)
    await set(app, { tileMode: "pixels", tilePixelMode: "manual", tool: "pencil" });
    await app.click(2, 1); // un píxel más, en la celda (0, 0)
    await app.page.waitForTimeout(80);
    const green = ([r, g]: number[]) => g - r > 40;
    expect(green(await seen(app, 2.5, 1.5))).toBe(true);
    expect(green(await seen(app, 10.5, 9.5))).toBe(true); // la otra celda, sin tocarla
    expect(await app.pick(10, 9)).toBe(FG);
    expect(green(await seen(app, 6.5, 1.5))).toBe(false); // y una que no lo usa, no
  });
});
