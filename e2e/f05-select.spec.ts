/**
 * F05 Seleccionar y transformar (M4): marco rectangular con sus modos, mover,
 * copiar, escalar y girar lo seleccionado, portapapeles, y comandos de selección.
 * Coordenadas en píxeles del sprite; los sprites son de 16×16 sin subdivisión
 * salvo donde se dice.
 */
import { expect, FG, test, type App } from "./fixtures";

const NONE = "#00000000";

type Sel = { x: number; y: number; w: number; h: number } | null;
type Float = { x: number; y: number; w: number; h: number; angle: number } | null;
const sel = (app: App) => app.state<Sel>("s => s.docs.find(d => d.id === s.activeId).meta.selection");
const floating = (app: App) => app.state<Float>("s => s.docs.find(d => d.id === s.activeId).meta.floating");
/** ¿Está el sub-píxel (x, y) dentro de la selección? */
const inSel = (app: App, x: number, y: number) =>
  app.page.evaluate(([x, y]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const e = s.docs.find((d: any) => d.id === s.activeId).engine;
    const r = e.selection_rect();
    if (!r.length) return false;
    const [rx, ry, w, h] = r;
    if (x < rx || y < ry || x >= rx + w || y >= ry + h) return false;
    return e.selection_mask()[(y - ry) * w + (x - rx)] > 0;
  }, [x, y] as const);

/** Punto de pantalla de la esquina superior izquierda del píxel (x, y). */
async function edge(app: App, x: number, y: number) {
  const p = await app.screen(x, y);
  const zoom = (await app.doc()).zoom;
  return { x: p.x - zoom / 2, y: p.y - zoom / 2 };
}

async function dragScreen(app: App, a: { x: number; y: number }, b: { x: number; y: number }, mods: string[] = []) {
  for (const m of mods) await app.page.keyboard.down(m);
  await app.page.mouse.move(a.x, a.y);
  await app.page.mouse.down();
  await app.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await app.page.mouse.move(b.x, b.y, { steps: 4 });
  await app.page.mouse.up();
  for (const m of mods) await app.page.keyboard.up(m);
  await app.page.waitForTimeout(60);
}

/** Sprite de 16×16 con dos píxeles: verde en (3,3) y (4,3). */
async function setup(app: App) {
  await app.newSprite(16, 16);
  await app.click(3, 3);
  await app.click(4, 3);
  await app.key("m");
}

test.describe("F05 Seleccionar y transformar", () => {
  test("F05-H1 M, arrastrar, mover el contenido, aplicar y deshacer", async ({ app }) => {
    await setup(app);
    await app.drag([2, 2], [5, 4]);
    expect(await sel(app)).toEqual({ x: 2, y: 2, w: 4, h: 3 });
    await app.drag([3, 3], [8, 9]);
    expect(await floating(app)).toMatchObject({ x: 7, y: 8, w: 4, h: 3, angle: 0 });
    // Vista previa en vivo, sin entrar aún en el historial.
    expect(await app.pick(8, 9)).toBe(FG);
    expect((await app.meta()).undo_label).toBe("seleccionar");
    await expect(app.page.getByRole("button", { name: /Aplicar/ })).toBeVisible();
    await app.key("Enter");
    expect(await floating(app)).toBeNull();
    expect(await app.state("s => s.playing")).toBe(false);
    expect([await app.pick(8, 9), await app.pick(9, 9), await app.pick(3, 3)]).toEqual([FG, FG, NONE]);
    expect((await app.meta()).undo_label).toBe("mover selección");
    expect(await sel(app)).toEqual({ x: 7, y: 8, w: 4, h: 3 });
    await app.key("Meta+z");
    expect([await app.pick(3, 3), await app.pick(8, 9)]).toEqual([FG, NONE]);
    expect(await sel(app)).toEqual({ x: 2, y: 2, w: 4, h: 3 });
  });

  test("F05-E1 modos: ⇧ añade, ⌥ resta, ⇧⌥ interseca, y el selector de la barra", async ({ app }) => {
    await setup(app);
    await app.drag([0, 0], [3, 3]);
    await app.drag([2, 2], [5, 5], ["Shift"]);
    expect(await sel(app)).toEqual({ x: 0, y: 0, w: 6, h: 6 });
    expect([await inSel(app, 5, 0), await inSel(app, 5, 5)]).toEqual([false, true]);
    await app.drag([0, 0], [1, 1], ["Alt"]);
    expect([await inSel(app, 0, 0), await inSel(app, 2, 0)]).toEqual([false, true]);
    await app.page.keyboard.down("Shift");
    await app.drag([4, 4], [9, 9], ["Alt"]);
    await app.page.keyboard.up("Shift");
    expect(await sel(app)).toEqual({ x: 4, y: 4, w: 2, h: 2 });
    // Con el selector en «Añadir», sin teclas.
    await app.page.getByRole("radio", { name: "Añadir (⇧)" }).click();
    await app.drag([10, 10], [11, 11]);
    expect(await sel(app)).toEqual({ x: 4, y: 4, w: 8, h: 8 });
    await app.page.getByRole("radio", { name: "Nueva selección" }).click();
    // Un clic sin arrastrar fuera de la selección deselecciona.
    await app.click(14, 1);
    expect(await sel(app)).toBeNull();
  });

  test("F05-E2 ⌘ al empezar a mover copia; Esc cancela", async ({ app }) => {
    await setup(app);
    await app.drag([3, 3], [4, 3]);
    const a = await app.screen(3, 3);
    const b = await app.screen(3, 10);
    await dragScreen(app, a, b, ["Meta"]);
    await app.key("Enter");
    expect([await app.pick(3, 3), await app.pick(3, 10), await app.pick(4, 10)]).toEqual([FG, FG, FG]);
    expect((await app.meta()).undo_label).toBe("copiar selección");
    // Mover y cancelar con Esc: todo queda como estaba.
    await app.drag([3, 10], [12, 12]);
    expect(await app.pick(12, 12)).toBe(FG);
    await app.key("Escape");
    expect([await app.pick(3, 10), await app.pick(12, 12)]).toEqual([FG, NONE]);
    expect(await floating(app)).toBeNull();
  });

  test("F05-H2 escalar con una manija y girar junto a una esquina", async ({ app }) => {
    await setup(app);
    await app.drag([3, 3], [4, 3]); // selección de 2×1 en (3,3)
    // Manija inferior derecha (5,4) → (7,5): el doble de ancho y de alto.
    await dragScreen(app, await edge(app, 5, 4), await edge(app, 7, 5));
    expect(await floating(app)).toMatchObject({ x: 3, y: 3, w: 4, h: 2 });
    expect([await app.pick(6, 4), await app.pick(7, 4)]).toEqual([FG, NONE]);
    await app.key("Enter");
    expect((await app.meta()).undo_label).toBe("mover selección");
    // Girar: arrastrar desde fuera de la esquina superior derecha, con ⇧ (pasos de 15°).
    const zoom = (await app.doc()).zoom;
    const ne = await edge(app, 7, 3);
    const from = { x: ne.x + zoom * 0.3, y: ne.y - zoom * 0.3 };
    const c = await edge(app, 5, 4); // centro de la caja (3..7, 3..5)
    const to = { x: c.x + (from.y - c.y) * -1, y: c.y + (from.x - c.x) }; // 90° a la derecha
    await dragScreen(app, from, to, ["Shift"]);
    expect((await floating(app))?.angle).toBe(90);
    await app.key("Enter");
    const m = await sel(app);
    expect(m && [m.w, m.h]).toEqual([2, 4]);
  });

  test("F05-H3 copiar, pegar, mover con flechas, cortar y borrar", async ({ app }) => {
    await setup(app);
    await app.drag([3, 3], [4, 3]);
    await app.key("Meta+c");
    await expect(app.page.getByRole("status")).toContainText("Copiado: 2×1 px");
    await app.key("Meta+v");
    expect(await floating(app)).toMatchObject({ x: 3, y: 3, w: 2, h: 1 });
    for (let i = 0; i < 3; i++) await app.key("ArrowDown");
    await app.key("ArrowRight");
    await app.key("Enter");
    expect([await app.pick(4, 6), await app.pick(5, 6), await app.pick(3, 3)]).toEqual([FG, FG, FG]);
    expect((await app.meta()).undo_label).toBe("pegar");
    // Cortar: lo seleccionado (ahora en 4..5, 6) desaparece y se puede pegar en otro sprite.
    await app.key("Meta+x");
    expect(await app.pick(4, 6)).toBe(NONE);
    expect((await app.meta()).undo_label).toBe("cortar");
    await app.newSprite(8, 8);
    await app.key("Meta+v");
    await app.key("Enter");
    expect([await app.pick(4, 6), await app.pick(5, 6)]).toEqual([FG, FG]);
    // Borrar (⌫) vacía lo seleccionado.
    await app.key("Backspace");
    expect(await app.pick(4, 6)).toBe(NONE);
    expect((await app.meta()).undo_label).toBe("borrar");
  });

  test("F05-H4 seleccionar todo, deseleccionar, volver a seleccionar, invertir", async ({ app }) => {
    await setup(app);
    await app.key("Meta+a");
    expect(await sel(app)).toEqual({ x: 0, y: 0, w: 16, h: 16 });
    await app.key("Meta+d");
    expect(await sel(app)).toBeNull();
    await app.key("Shift+Meta+d");
    expect(await sel(app)).toEqual({ x: 0, y: 0, w: 16, h: 16 });
    // Arrastrar dentro de una selección la movería: primero se deselecciona.
    await app.key("Meta+d");
    await app.drag([0, 0], [7, 15]);
    await app.key("Shift+Meta+i");
    expect(await sel(app)).toEqual({ x: 8, y: 0, w: 8, h: 16 });
    // Con un campo enfocado, ⌘A es del campo.
    await app.page.keyboard.press("Meta+k");
    const box = app.page.getByRole("combobox");
    await box.fill("deseleccionar");
    await app.page.keyboard.press("Meta+a");
    expect(await sel(app)).toEqual({ x: 8, y: 0, w: 8, h: 16 });
    await app.page.keyboard.press("Enter");
    // El comando se ejecuta cuando la paleta ya se ha cerrado.
    await expect.poll(() => sel(app)).toBeNull();
  });

  test("F05-E3 pintar y rellenar solo dentro de la selección", async ({ app }) => {
    await app.newSprite(16, 16);
    await app.key("m");
    await app.drag([4, 0], [6, 15]);
    await app.key("l");
    await app.drag([0, 8], [15, 8]);
    expect([await app.pick(3, 8), await app.pick(4, 8), await app.pick(6, 8), await app.pick(7, 8)]).toEqual([NONE, FG, FG, NONE]);
    await app.key("g");
    await app.click(5, 0);
    expect([await app.pick(5, 0), await app.pick(0, 0)]).toEqual([FG, NONE]);
  });

  test("F05-E4 ⌘ + clic en una capa selecciona sus píxeles; ⇧H voltea solo lo seleccionado", async ({ app }) => {
    await app.newSprite(16, 16);
    await app.click(2, 2);
    await app.click(3, 2);
    await app.click(9, 2);
    await app.page.getByRole("listitem").getByRole("button", { name: "Capa 1", exact: true }).click({ modifiers: ["Meta"] });
    expect(await sel(app)).toEqual({ x: 2, y: 2, w: 8, h: 1 });
    await app.key("m");
    await app.key("Meta+d");
    await app.drag([2, 2], [4, 2]);
    expect(await sel(app)).toEqual({ x: 2, y: 2, w: 3, h: 1 });
    await app.page.locator("canvas").focus();
    await app.key("Shift+h");
    expect([await app.pick(2, 2), await app.pick(3, 2), await app.pick(4, 2), await app.pick(9, 2)]).toEqual([NONE, FG, FG, FG]);
    expect((await app.meta()).undo_label).toBe("voltear selección en horizontal");
  });

  test("F05-E5 sub-píxeles: el paso de la selección y del movimiento es el sub-píxel", async ({ app }) => {
    await app.newSprite(8, 8, { sub: "2×2" });
    await app.click(1, 1); // un píxel entero = 2×2 sub-píxeles en (2,2)
    await app.key("m");
    await app.page.getByRole("radio", { name: "Sub-píxel" }).click();
    await app.drag([1, 1], [1, 1]);
    // Arrastrar dentro del mismo píxel no basta para seleccionar: un clic deselecciona.
    await app.key("Meta+a");
    await app.key("Meta+d");
    await app.page.locator("canvas").focus();
    await app.key("Meta+a");
    await app.key("ArrowRight");
    await app.key("Enter");
    expect([await app.pick(2, 2), await app.pick(3, 2), await app.pick(4, 2)]).toEqual([NONE, FG, FG]);
  });

  test("F05-A1 accesibilidad con algo flotando", async ({ app }) => {
    await setup(app);
    await app.drag([3, 3], [4, 3]);
    await app.drag([3, 3], [6, 6]);
    expect(await app.axe("F05 flotando")).toEqual([]);
    await app.page.getByRole("button", { name: /Cancelar/ }).click();
    expect(await app.pick(3, 3)).toBe(FG);
  });

  /** Dibuja el lazo por los centros de esos píxeles, sin soltar entre medias. */
  const lasso = async (app: App, pts: [number, number][], mods: string[] = []) => {
    for (const m of mods) await app.page.keyboard.down(m);
    for (const [i, p] of pts.entries()) {
      const q = await app.screen(...p);
      await app.page.mouse.move(q.x, q.y, { steps: i ? 4 : 1 });
      if (!i) await app.page.mouse.down();
    }
    await app.page.mouse.up();
    for (const m of mods) await app.page.keyboard.up(m);
    await app.page.waitForTimeout(60);
  };

  test("F05-H5 lazo: Q, rodear a mano y mover lo rodeado", async ({ app, page }) => {
    await setup(app);
    await app.key("q");
    await expect(page.getByRole("button", { name: "Lazo" })).toHaveAttribute("aria-current", "true");
    await lasso(app, [[2, 2], [8, 2], [2, 8]]); // triángulo; se cierra solo
    expect(await sel(app)).toEqual({ x: 2, y: 2, w: 7, h: 7 });
    expect([await inSel(app, 3, 3), await inSel(app, 8, 2), await inSel(app, 8, 8), await inSel(app, 6, 6)]).toEqual([true, true, false, false]);
    await app.drag([3, 3], [3, 6]);
    await app.key("Enter");
    expect([await app.pick(3, 3), await app.pick(3, 6), await app.pick(4, 6)]).toEqual([NONE, FG, FG]);
    expect(await app.axe("S05 lazo")).toEqual([]);
  });

  test("F05-E6 lazo: ⇧ añade, ⌥ quita, fuera de la forma empieza otro y un clic deselecciona", async ({ app }) => {
    await app.newSprite(16, 16);
    await app.key("q");
    await lasso(app, [[2, 2], [8, 2], [2, 8]]);
    await lasso(app, [[12, 12], [14, 12], [14, 14], [12, 14]], ["Shift"]);
    expect([await inSel(app, 3, 3), await inSel(app, 13, 13), await inSel(app, 10, 10)]).toEqual([true, true, false]);
    await lasso(app, [[2, 2], [3, 2], [3, 3], [2, 3]], ["Alt"]);
    expect([await inSel(app, 2, 2), await inSel(app, 2, 5)]).toEqual([false, true]);
    // (10, 10) está en la caja pero no en la forma: no mueve, empieza otro.
    await lasso(app, [[10, 10], [11, 10], [11, 11], [10, 11]]);
    expect(await sel(app)).toEqual({ x: 10, y: 10, w: 2, h: 2 });
    expect(await floating(app)).toBeNull();
    await app.click(1, 14);
    expect(await sel(app)).toBeNull();
    await app.key("Meta+z");
    expect(await sel(app)).toEqual({ x: 10, y: 10, w: 2, h: 2 });
  });

  test("F05-H6 varita: W y clic elige el mismo color", async ({ app, page }) => {
    await setup(app);
    await app.click(9, 9);
    await app.key("b");
    await app.click(9, 9);
    await app.key("w");
    await app.click(3, 3);
    expect(await sel(app)).toEqual({ x: 3, y: 3, w: 2, h: 1 });
    await page.getByRole("checkbox", { name: "Contiguo" }).click();
    await app.click(9, 9); // ahora, todos los de ese color
    expect([await inSel(app, 3, 3), await inSel(app, 9, 9), await inSel(app, 5, 5)]).toEqual([true, true, false]);
    await app.click(3, 3, "left", ["Alt"]);
    expect(await sel(app)).toBeNull();
    await page.getByRole("button", { name: "Opciones de la varita" }).click();
    expect(await app.axe("S06 varita")).toEqual([]);
  });

  test("F05-E7 varita: dentro de lo elegido, un clic vuelve a elegir y arrastrar mueve", async ({ app }) => {
    await setup(app);
    await app.key("w");
    await app.key("Meta+a");
    await app.click(3, 3); // dentro de la selección, sin mover
    expect(await sel(app)).toEqual({ x: 3, y: 3, w: 2, h: 1 });
    expect(await floating(app)).toBeNull();
    await app.drag([3, 3], [6, 8]);
    expect(await floating(app)).toMatchObject({ x: 6, y: 8, w: 2, h: 1 });
    await app.key("Enter");
    expect([await app.pick(3, 3), await app.pick(6, 8), await app.pick(7, 8)]).toEqual([NONE, FG, FG]);
    await app.click(0, 0);
    await app.click(6, 8, "left", ["Shift"]);
    expect(await sel(app)).toEqual({ x: 0, y: 0, w: 16, h: 16 });
    await app.click(-2, 2);
    expect(await sel(app)).toBeNull();
    // El botón derecho no hace nada (ni se queja).
    await app.click(6, 8, "right");
    expect(await sel(app)).toBeNull();
  });
});
