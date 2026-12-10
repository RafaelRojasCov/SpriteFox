/**
 * F53 Selección mágica (un marco que se ciñe a los objetos de dentro) e
 * invertir los colores de lo seleccionado. Coordenadas en píxeles del sprite.
 */
import { expect, FG, test, type App } from "./fixtures";

const NONE = "#00000000";
const WHITE = "#ffffffff";
/** El contrario del verde con el que se dibuja (#6fcf6a). */
const NOT_FG = "#903095ff";
const EMPTY = "Ahí no hay ningún objeto";

type Sel = { x: number; y: number; w: number; h: number } | null;
const sel = (app: App) => app.state<Sel>("s => s.docs.find(d => d.id === s.activeId).meta.selection");
const floating = (app: App) => app.state<object | null>("s => s.docs.find(d => d.id === s.activeId).meta.floating");
const status = (app: App) => app.state<string | null>("s => s.status");
const undoLabel = async (app: App) => (await app.meta()).undo_label;

/** Lo seleccionado, en píxeles finos, como «x,y x,y…». */
const chosen = (app: App) =>
  app.page.evaluate(() => {
    const s = (window as any).__spritefox.useApp.getState();
    const e = s.docs.find((d: any) => d.id === s.activeId).engine;
    const [x, y, w] = e.selection_rect();
    return [...e.selection_mask()].flatMap((v: number, i: number) => (v ? [`${x + (i % w)},${y + Math.floor(i / w)}`] : [])).join(" ");
  });

const magic = (app: App) => app.page.getByRole("button", { name: /^Selección mágica/ });
const invert = (app: App) => app.page.getByRole("button", { name: /^Invertir colores/ });
const around = (app: App, from: [number, number], to: [number, number]) => app.drag(from, to, ["Meta", "Shift"]);

async function dots(app: App, ...at: [number, number][]) {
  await app.key("b");
  for (const [x, y] of at) await app.click(x, y);
}

/** 16×16 sin nada más que dos figuras: una en L, en (3,3), y un punto en (10,10). Con el marco puesto. */
async function setup(app: App) {
  await app.newSprite(16, 16);
  await dots(app, [3, 3], [3, 4], [4, 4], [10, 10]);
  await app.key("m");
}
const SHAPE = "3,3 3,4 4,4";

test.describe("F53 Selección mágica", () => {
  test("F53-H1 ⌘⇧ y arrastrar se ciñe a los objetos de dentro, y se deshace de una vez", async ({ app }) => {
    await setup(app);
    await around(app, [1, 1], [7, 7]);
    expect(await chosen(app)).toBe(SHAPE);
    expect(await sel(app)).toEqual({ x: 3, y: 3, w: 2, h: 2 });
    expect(await undoLabel(app)).toBe("selección mágica");
    await app.key("Meta+z");
    expect(await sel(app)).toBeNull();
    // Dos objetos de una vez, y nunca lo de fuera del marco.
    await around(app, [2, 2], [12, 12]);
    expect(await chosen(app)).toBe(`${SHAPE} 10,10`);
    await around(app, [0, 4], [7, 7]);
    expect(await chosen(app)).toBe("3,4 4,4");
    // Lo elegido se mueve como siempre.
    await around(app, [1, 1], [7, 7]);
    await app.drag([4, 4], [6, 4]);
    expect(await floating(app)).toMatchObject({ x: 5, y: 3 });
    await app.key("Enter");
    expect([await app.pick(3, 3), await app.pick(5, 3), await app.pick(6, 3)]).toEqual([NONE, FG, NONE]);
  });

  test("F53-H2 con ⌘⇧ empieza otra aunque se pulse dentro de lo seleccionado o en una manija", async ({ app }) => {
    await setup(app);
    await app.drag([1, 1], [12, 12]);
    await around(app, [2, 2], [6, 6]);
    expect(await floating(app)).toBeNull();
    expect(await chosen(app)).toBe(SHAPE);
    // La manija de la esquina de abajo a la derecha.
    await app.drag([2, 2], [8, 8]);
    const p = await app.screen(9, 9);
    const z = (await app.doc()).zoom;
    const b = await app.screen(12, 12);
    await app.page.keyboard.down("Meta");
    await app.page.keyboard.down("Shift");
    await app.page.mouse.move(p.x - z / 2 + 1, p.y - z / 2 + 1);
    await app.page.mouse.down();
    await app.page.mouse.move(b.x, b.y, { steps: 5 });
    await app.page.mouse.up();
    await app.page.keyboard.up("Shift");
    await app.page.keyboard.up("Meta");
    expect(await floating(app)).toBeNull();
    expect(await chosen(app)).toBe("10,10");
  });

  test("F53-H3 el botón de la barra la deja puesta: ⇧ suma, ⌥ resta y dentro se mueve", async ({ app }) => {
    await setup(app);
    await expect(magic(app)).toHaveAttribute("aria-pressed", "false");
    await expect(magic(app)).toHaveAttribute("aria-description", /⌘⇧/);
    await magic(app).click();
    await expect(magic(app)).toHaveAttribute("aria-pressed", "true");
    await app.drag([1, 1], [7, 7]);
    expect(await chosen(app)).toBe(SHAPE);
    await app.drag([8, 8], [12, 12], ["Shift"]);
    expect(await chosen(app)).toBe(`${SHAPE} 10,10`);
    await app.drag([0, 4], [6, 6], ["Alt"]);
    expect(await chosen(app)).toBe("3,3 10,10");
    await app.drag([10, 10], [11, 10]);
    expect(await floating(app)).not.toBeNull();
    await app.key("Escape");
    expect(await app.axe("F53 selección mágica")).toEqual([]);
    // Un clic deselecciona, como siempre, sin quejarse.
    await app.page.evaluate(() => (window as any).__spritefox.useApp.setState({ status: null }));
    await app.click(14, 2);
    expect([await sel(app), await status(app)]).toEqual([null, null]);
    await magic(app).click();
    await app.drag([1, 1], [7, 7]);
    expect(await sel(app)).toEqual({ x: 1, y: 1, w: 7, h: 7 });
  });

  test("F53-H4 desde la búsqueda, y con el teclado", async ({ app, page }) => {
    await setup(app);
    await app.key("b");
    await app.command("selección mágica");
    expect(await app.state("s => [s.tool, s.magicSelect]")).toEqual(["marquee", true]);
    await app.command("object selection");
    expect(await app.state("s => s.magicSelect")).toBe(false);
    await magic(app).focus();
    await page.keyboard.press("Space");
    await expect(magic(app)).toHaveAttribute("aria-pressed", "true");
    // No se guarda para la próxima vez.
    expect(await page.evaluate(() => localStorage.getItem("spritefox.prefs"))).not.toContain("magicSelect");
    // Sale en la ventana de atajos.
    await app.command("atajos de teclado");
    await page.getByLabel("Buscar").fill("selección mágica");
    await expect(page.getByRole("button", { name: /^Selección mágica.*sin atajo/ })).toBeVisible();
  });

  test("F53-E1 con ⌘⇧ manda el modo de la barra, no ⇧", async ({ app, page }) => {
    await setup(app);
    await around(app, [1, 1], [7, 7]);
    await around(app, [8, 8], [12, 12]);
    expect(await chosen(app), "reemplaza").toBe("10,10");
    await page.getByRole("radio", { name: "Añadir (⇧)" }).click();
    await around(app, [1, 1], [7, 7]);
    expect(await chosen(app)).toBe(`${SHAPE} 10,10`);
    await page.getByRole("radio", { name: "Restar (⌥)" }).click();
    await around(app, [0, 4], [7, 7]);
    expect(await chosen(app)).toBe("3,3 10,10");
    await page.getByRole("radio", { name: "Intersecar (⇧⌥)" }).click();
    await around(app, [8, 8], [12, 12]);
    expect(await chosen(app)).toBe("10,10");
  });

  test("F53-E2 sobre un fondo pintado, y con lo que se ve de todas las capas", async ({ app }) => {
    await app.newSprite(16, 16, { bg: "Blanco" });
    await app.key("Shift+n");
    await dots(app, [5, 5], [6, 5], [7, 5], [5, 6], [7, 6], [5, 7], [6, 7], [7, 7]);
    await app.key("m");
    await around(app, [3, 3], [10, 10]);
    // El blanco de dentro, encerrado, es del objeto.
    expect(await chosen(app)).toBe("5,5 6,5 7,5 5,6 6,6 7,6 5,7 6,7 7,7");
    // Desde la capa de fondo se ve lo mismo.
    await app.page.evaluate(() => {
      const { useApp } = (window as any).__spritefox;
      useApp.setState((s: any) => ({ docs: s.docs.map((d: any) => ({ ...d, layer: d.meta.layers[0].id, layers: [d.meta.layers[0].id] })) }));
    });
    await around(app, [4, 4], [8, 8]);
    expect((await chosen(app)).split(" ")).toHaveLength(9);
  });

  test("F53-E3 lo que flota se suelta antes", async ({ app }) => {
    await setup(app);
    await around(app, [1, 1], [7, 7]);
    await app.drag([3, 4], [8, 4]);
    expect(await floating(app)).not.toBeNull();
    await around(app, [7, 2], [10, 5]);
    expect(await floating(app)).toBeNull();
    expect(await chosen(app)).toBe("8,3 8,4 9,4");
    expect([await app.pick(3, 3), await app.pick(8, 3)]).toEqual([NONE, FG]);
    // Sin nada que elegir, tampoco deja la caja de lo que flotaba.
    await app.drag([8, 4], [9, 4]);
    await around(app, [1, 8], [5, 13]);
    expect([await floating(app), await sel(app), await status(app)]).toEqual([null, null, EMPTY]);
  });

  test("F53-E4 con sub-píxeles, al detalle", async ({ app }) => {
    await app.newSprite(8, 8, { sub: "2×2" });
    await app.key("b");
    await app.key("s"); // sub-píxel
    const c = await app.screen(3, 3);
    const z = (await app.doc()).zoom;
    await app.page.mouse.click(c.x - z / 4, c.y - z / 4);
    await app.page.mouse.click(c.x + z / 4, c.y + z / 4);
    await app.key("m");
    await around(app, [1, 1], [6, 6]);
    expect(await chosen(app)).toBe("6,6 7,7");
  });

  test("F53-E5 ⌘⇧ y un clic, sin arrastrar, no cambian nada; Ctrl⇧ vale como ⌘⇧", async ({ app }) => {
    await setup(app);
    await app.drag([1, 1], [7, 7]);
    const was = await sel(app);
    await app.click(13, 13, "left", ["Meta", "Shift"]);
    await app.click(4, 5, "left", ["Meta", "Shift"]);
    expect([await sel(app), await floating(app)]).toEqual([was, null]);
    await app.drag([1, 1], [7, 7], ["Control", "Shift"] as never);
    expect(await chosen(app)).toBe(SHAPE);
  });

  test("F53-E6 mientras se arrastra, el marco se distingue del normal", async ({ app, page }) => {
    await setup(app);
    // Cuánto del borde de arriba se ve blanco: las hormigas, a trozos; este, entero.
    const white = async (mods: string[]) => {
      const [a, b] = [await app.screen(1, 1), await app.screen(8, 8)];
      for (const m of mods) await page.keyboard.down(m);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 4 });
      await page.waitForTimeout(80);
      const z = (await app.doc()).zoom;
      const box = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
      const part = await page.evaluate(([x, y, w]) => {
        const { data } = (document.querySelector("canvas[role=img]") as HTMLCanvasElement).getContext("2d")!.getImageData(x, y - 2, w, 5);
        let n = 0;
        for (let i = 0; i < w; i++) if ([0, 1, 2, 3, 4].some((r) => data[(r * w + i) * 4] > 240)) n++;
        return n / w;
      }, [Math.round(a.x - z / 2 - box.x), Math.round(a.y - z / 2 - box.y), z * 8]);
      await page.mouse.up();
      for (const m of mods) await page.keyboard.up(m);
      await app.key("Meta+d");
      return part;
    };
    expect(await white([])).toBeLessThan(0.7);
    expect(await white(["Meta", "Shift"])).toBeGreaterThan(0.98);
  });

  test("F53-N1 si no hay nada, lo dice; al reemplazar, deselecciona, y al sumar, no", async ({ app, page }) => {
    await setup(app);
    await around(app, [1, 1], [7, 7]);
    await page.getByRole("radio", { name: "Añadir (⇧)" }).click();
    await around(app, [12, 1], [14, 4]);
    expect([await chosen(app), await status(app)]).toEqual([SHAPE, EMPTY]);
    await page.getByRole("radio", { name: "Nueva selección" }).click();
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ status: null }));
    await around(app, [12, 1], [14, 4]);
    expect([await sel(app), await status(app)]).toEqual([null, EMPTY]);
    // Todo de un color: un sprite blanco.
    await app.newSprite(16, 16, { bg: "Blanco" });
    await app.key("m");
    await around(app, [2, 2], [9, 9]);
    expect([await sel(app), await status(app)]).toEqual([null, EMPTY]);
  });

  test("F53-N2 las demás herramientas siguen igual con ⌘⇧", async ({ app }) => {
    await setup(app);
    await magic(app).click();
    await app.key("b");
    await expect(magic(app)).toBeHidden();
    await around(app, [3, 3], [5, 3]);
    expect([await sel(app), await undoLabel(app)], "⌘ con el lápiz mueve").toEqual([null, "mover cel"]);
    await app.key("q");
    await app.drag([8, 8], [12, 12]);
    expect(await undoLabel(app)).toBe("lazo");
  });
});

test.describe("F53 Invertir colores", () => {
  test("F53-H5 ⌘I invierte lo seleccionado, y sigue seleccionado", async ({ app }) => {
    await setup(app);
    await app.drag([1, 1], [7, 7]);
    const was = await sel(app);
    await app.key("Meta+i");
    expect([await app.pick(3, 3), await app.pick(4, 4), await app.pick(5, 5), await app.pick(10, 10)]).toEqual([NOT_FG, NOT_FG, NONE, FG]);
    expect([await sel(app), await undoLabel(app)]).toEqual([was, "invertir colores"]);
    // Con ⌘I no se invierte la selección ni se toma el cuentagotas.
    expect(await app.state("s => s.tool")).toBe("marquee");
    await app.key("Meta+z");
    expect(await app.pick(3, 3)).toBe(FG);
    await app.key("Meta+i");
    await app.key("Meta+i");
    expect(await app.pick(3, 3)).toBe(FG);
  });

  test("F53-H6 el botón de la barra sale con algo seleccionado o flotando, con cualquier herramienta", async ({ app }) => {
    await setup(app);
    await expect(invert(app)).toBeHidden();
    await app.drag([1, 1], [7, 7]);
    await expect(invert(app)).toBeVisible();
    await invert(app).click();
    expect(await app.pick(3, 3)).toBe(NOT_FG);
    expect(await app.axe("F53 invertir")).toEqual([]);
    for (const k of ["v", "w", "q", "b", "g", "u", "h"]) {
      await app.key(k);
      await expect(invert(app), k).toBeVisible();
    }
    // Flotando: se suelta donde está, y se invierte.
    await app.key("m");
    await app.drag([4, 5], [6, 5]);
    expect(await floating(app)).not.toBeNull();
    expect(await app.axe("F53 invertir flotando")).toEqual([]);
    await invert(app).click();
    expect([await floating(app), await app.pick(3, 3), await app.pick(5, 3), await app.pick(10, 10)]).toEqual([null, NONE, FG, FG]);
    await app.key("Meta+d");
    await expect(invert(app)).toBeHidden();
  });

  test("F53-E7 sin selección, el cel entero; y en todos los frames elegidos", async ({ app }) => {
    await setup(app);
    await app.key("Meta+i");
    expect([await app.pick(3, 3), await app.pick(10, 10), await app.pick(0, 0)]).toEqual([NOT_FG, NOT_FG, NONE]);
    await app.key("Meta+z");
    await app.key("Alt+n");
    await app.key("Alt+n");
    await app.page.evaluate(() => {
      const { useApp } = (window as any).__spritefox;
      useApp.setState((s: any) => ({ docs: s.docs.map((d: any) => ({ ...d, range: [1, 2] })) }));
    });
    await app.drag([1, 1], [7, 7]);
    await app.key("Meta+i");
    expect([await app.pick(3, 3, 0), await app.pick(3, 3, 1), await app.pick(3, 3, 2), await app.pick(10, 10, 1)]).toEqual([FG, NOT_FG, NOT_FG, FG]);
    expect(await status(app)).toBe("Colores invertidos en los frames 2–3");
    await app.key("Meta+z");
    expect([await app.pick(3, 3, 1), await app.pick(3, 3, 2)]).toEqual([FG, FG]);
  });

  test("F53-E8 en indexado, al color más parecido de la paleta", async ({ app }) => {
    await app.newSprite(8, 8, { bg: "Blanco", mode: "Indexado" });
    const was = await app.pick(0, 0);
    await app.key("Meta+i");
    const now = await app.pick(0, 0);
    expect(now).not.toBe(was);
    expect((await app.meta()).palette.map((c) => c.toLowerCase().padEnd(9, "f"))).toContain(now);
  });

  test("F53-N3 si no hay nada, lo dice y no cambia nada; con un campo enfocado, no es suyo", async ({ app, page }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    await app.key("Shift+n");
    const was = (await app.meta()).revision;
    await app.key("Meta+i");
    expect(await status(app)).toBe("No hay nada que invertir ahí");
    expect([(await app.meta()).revision, await app.pick(1, 1)]).toEqual([was, WHITE]);
    await app.click(1, 1);
    await page.getByLabel("Tamaño").first().focus();
    await page.keyboard.press("Meta+i");
    expect(await app.pick(1, 1)).toBe(FG);
  });
});
