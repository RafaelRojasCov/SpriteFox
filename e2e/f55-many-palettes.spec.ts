import { readFileSync } from "node:fs";
import type { Locator } from "@playwright/test";
import { test, expect, type App } from "./fixtures";
import { png } from "./png";

/** F55: varias paletas a la vez, y colores que se arrastran, se mueven y se quitan. */

type Extra = { id: number; name: string; colors: string[] };
const palettes = (app: App) => app.state<Extra[]>("s => s.docs.find(d => d.id === s.activeId).meta.palettes.map((p) => ({ ...p, colors: p.colors.map((c) => c.slice(0, 7)) }))");
const pal = async (app: App) => (await app.meta()).palette.map((c) => c.slice(0, 7));
const undoLabel = async (app: App) => (await app.meta()).undo_label;
/** El orden, con «*» en el sitio de la del sprite. */
const order = (app: App) => app.state<string>("s => { const m = s.docs.find(d => d.id === s.activeId).meta; const n = m.palettes.map((p) => p.name); n.splice(m.palette_at, 0, '*'); return n.join(' '); }");
const panel = (app: App) => app.page.getByRole("complementary", { name: "Color" });
const sprite = (app: App) => panel(app).locator('[data-palette="0"]');
const extra = (app: App, name: string) => panel(app).getByRole("region", { name: `Paleta ${name}`, exact: true });
const swatch = (palette: Locator, i: number) => palette.getByRole("button", { name: new RegExp(`^Color ${i},`) });
const addButton = (app: App) => panel(app).getByRole("button", { name: "Añadir paleta" });
const adder = (app: App) => app.page.getByRole("dialog", { name: "Añadir una paleta" });
const ghost = (app: App) => app.page.locator("[data-ghost]");
const undoToast = (app: App) => app.page.getByRole("button", { name: "Deshacer", exact: true });

/** Por el motor: la paleta del sprite y las de al lado. */
const setup = (app: App, own: string[], list: [string, string[]][] = [], groups: [string, number][] = []) =>
  app.page.evaluate(([own, list, groups]) => {
    const { useApp } = (window as any).__spritefox;
    const s = useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    if (own.length) d.engine.palette_load(own.join("\n"), JSON.stringify(groups));
    for (const [name, colors] of list) d.engine.palettes_add(name, colors.join("\n"));
    useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
  }, [own, list, groups] as const);

async function start(app: App, own: string[], list: [string, string[]][] = [], opts: { groups?: [string, number][]; sprite?: Parameters<App["newSprite"]>[2] } = {}) {
  await app.newSprite(8, 8, opts.sprite);
  await setup(app, own, list, opts.groups);
}

type Point = [number, number];
/** Dentro de algo, a una parte de su ancho y de su alto. */
const inside = async (l: Locator, fx = 0.5, fy = 0.5): Promise<Point> => {
  const b = (await l.boundingBox())!;
  return [b.x + b.width * fx, b.y + b.height * fy];
};
async function grab(app: App, from: Locator, to: Point) {
  const { mouse } = app.page;
  const a = await inside(from);
  await mouse.move(...a);
  await mouse.down();
  await mouse.move((a[0] + to[0]) / 2, (a[1] + to[1]) / 2, { steps: 4 });
  await mouse.move(...to, { steps: 4 });
}
async function drag(app: App, from: Locator, to: Point) {
  await grab(app, from, to);
  await app.page.mouse.up();
  await app.page.waitForTimeout(50);
}

const RED = "#ff0000", GREEN = "#00ff00", BLUE = "#0000ff", ONE = "#111111", TWO = "#222222", THREE = "#333333";

test.describe("F55 Varias paletas", () => {
  test("F55-H1 el botón de debajo de la rejilla añade paletas, y se ven todas", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const before = await pal(app);
    // Justo debajo de los colores, y a lo ancho.
    const grid = (await sprite(app).getByRole("group").boundingBox())!;
    const b = (await addButton(app).boundingBox())!;
    expect(b.y).toBeGreaterThanOrEqual(grid.y + grid.height);
    expect(b.y - grid.y - grid.height).toBeLessThan(24);
    expect(Math.abs(b.width - grid.width)).toBeLessThan(2);
    // Con una sola, no hay nada que ordenar.
    await expect(panel(app).getByRole("button", { name: /^Mover/ })).toHaveCount(0);
    expect(await app.axe("una paleta")).toEqual([]);

    await addButton(app).click();
    await expect(adder(app)).toBeVisible();
    expect(await app.axe("añadir paleta")).toEqual([]);
    await adder(app).getByLabel("Buscar paleta").fill("game");
    await adder(app).getByRole("button", { name: /^Game Boy, 4 colores/ }).click();
    await expect(adder(app)).toBeHidden();
    await expect(swatch(extra(app, "Game Boy"), 3)).toBeInViewport({ ratio: 1 });
    await addButton(app).click();
    await adder(app).getByRole("button", { name: "Vacía" }).click();
    await expect(extra(app, "Paleta").getByText(/^Vacía\./)).toBeInViewport({ ratio: 1 });
    await addButton(app).click();
    await adder(app).getByRole("button", { name: "Copiar la del sprite" }).click();
    expect(await order(app)).toBe("* Game Boy Paleta Copia de la paleta");
    expect((await palettes(app))[2].colors).toEqual(before);
    // Otra igual: con otro nombre.
    await addButton(app).click();
    await adder(app).getByRole("button", { name: "Vacía" }).click();
    expect((await palettes(app))[3].name).toBe("Paleta 2");
    expect(await pal(app)).toEqual(before);
    expect(await app.axe("varias paletas")).toEqual([]);
    for (let i = 0; i < 4; i++) await app.key("Meta+z");
    expect(await order(app)).toBe("*");
    await expect(page.getByRole("region", { name: /^Paleta / })).toHaveCount(0);
  });

  test("F55-H2 desde un archivo, y desde la búsqueda de comandos", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.command("añadir otra paleta");
    await expect(adder(app)).toBeVisible();
    const chooser = page.waitForEvent("filechooser");
    await adder(app).getByRole("button", { name: "Desde un archivo…" }).click();
    await (await chooser).setFiles({ name: "fuego.png", mimeType: "image/png", buffer: png(2, 1, (x) => [x * 255, 7, 7, 255]) });
    await expect(swatch(extra(app, "fuego"), 1)).toBeInViewport({ ratio: 1 });
    expect((await palettes(app))[0].colors).toEqual(["#000707", "#ff0707"]);
  });

  test("F55-H3 + y − en cada una, y elegir colores de cualquiera", async ({ app, page }) => {
    await start(app, [RED, GREEN, BLUE], [["Piel", [ONE, TWO]]]);
    const piel = extra(app, "Piel");
    await swatch(piel, 1).click();
    expect(await app.state("s => s.fg")).toBe(TWO);
    await swatch(piel, 0).click({ button: "right" });
    expect(await app.state("s => s.bg")).toBe(ONE);
    await swatch(piel, 1).click({ modifiers: ["Alt"] });
    expect(await app.state("s => s.bg")).toBe(TWO);
    // ⇧ y ⌘ clic, para la rampa, son cosa de la del sprite.
    await swatch(piel, 0).click({ modifiers: ["Shift"] });
    expect(await app.state("s => s.docs[0].ramp ?? []")).toEqual([]);
    expect(await app.state("s => s.fg")).toBe(ONE);
    await app.click(2, 2);
    expect(await app.pick(2, 2)).toBe(`${ONE}ff`);

    // + y −
    const plus = (l: Locator) => l.getByRole("button", { name: /^Añadir el color frontal a/ });
    const minus = (l: Locator) => l.getByRole("button", { name: /^Quitar el color frontal de/ });
    await expect(plus(piel)).toBeDisabled();
    await expect(minus(sprite(app))).toBeDisabled();
    await plus(sprite(app)).click();
    expect(await pal(app)).toEqual([RED, GREEN, BLUE, ONE]);
    await minus(piel).click();
    expect((await palettes(app))[0].colors).toEqual([TWO]);
    await undoToast(app).click();
    expect((await palettes(app))[0].colors).toEqual([ONE, TWO]);
    await minus(sprite(app)).click();
    expect(await pal(app)).toEqual([RED, GREEN, BLUE]);
    await swatch(sprite(app), 0).click();
    await plus(piel).click();
    expect((await palettes(app))[0].colors).toEqual([ONE, TWO, RED]);
    // Quitarlo de la paleta no cambia lo dibujado.
    expect(await app.pick(2, 2)).toBe(`${ONE}ff`);
    await expect(page.getByRole("button", { name: "Actualizar el color de la paleta" })).toBeDisabled();
  });

  test("F55-H4 arrastrar un color a otra paleta lo mueve, sin elegirlo", async ({ app, page }) => {
    await start(app, [RED, GREEN, BLUE], [["Piel", [ONE, TWO]], ["Nada", []]], { groups: [["g", 2]] });
    const fg = await app.state("s => s.fg");
    // Delante del segundo.
    await grab(app, swatch(sprite(app), 0), await inside(swatch(extra(app, "Piel"), 1), 0.2));
    await expect(ghost(app)).toHaveAttribute("data-ghost", "move");
    await page.mouse.up();
    await expect(ghost(app)).toHaveCount(0);
    expect(await pal(app)).toEqual([GREEN, BLUE]);
    expect((await palettes(app))[0].colors).toEqual([ONE, RED, TWO]);
    await app.key("Meta+z");
    expect(await pal(app)).toEqual([RED, GREEN, BLUE]);
    expect((await palettes(app))[0].colors).toEqual([ONE, TWO]);
    // A un grupo de la del sprite.
    await drag(app, swatch(extra(app, "Piel"), 0), await inside(swatch(sprite(app), 2), 0.8));
    expect(await pal(app)).toEqual([RED, GREEN, BLUE, ONE]);
    expect(await app.state("s => s.docs[0].meta.palette_groups[0].start")).toBe(2);
    // A una vacía.
    await drag(app, swatch(sprite(app), 1), await inside(extra(app, "Nada").getByText(/^Vacía\./)));
    expect((await palettes(app))[1].colors).toEqual([GREEN]);
    // Y a una plegada.
    await extra(app, "Piel").getByRole("button", { name: /^Piel/ }).click();
    await expect(swatch(extra(app, "Piel"), 0)).toBeHidden();
    await drag(app, swatch(extra(app, "Nada"), 0), await inside(extra(app, "Piel").getByRole("button", { name: /^Piel/ })));
    expect((await palettes(app)).map((p) => p.colors)).toEqual([[TWO, GREEN], []]);
    await expect(extra(app, "Piel").getByRole("button", { name: /^Piel/ })).toHaveAttribute("aria-expanded", "false");
    expect(await app.state("s => s.fg")).toBe(fg);
    // Un clic normal sigue eligiendo.
    await swatch(sprite(app), 0).click();
    expect(await app.state("s => s.fg")).toBe(RED);
  });

  test("F55-H5 dentro de una paleta se ordena, y el que ya estaba no se repite", async ({ app }) => {
    await start(app, [RED, GREEN, BLUE], [["Piel", [ONE, TWO, RED]]]);
    await drag(app, swatch(extra(app, "Piel"), 0), await inside(swatch(extra(app, "Piel"), 1), 0.8));
    expect((await palettes(app))[0].colors).toEqual([TWO, ONE, RED]);
    await drag(app, swatch(sprite(app), 0), await inside(swatch(extra(app, "Piel"), 0), 0.2));
    expect((await palettes(app))[0].colors).toEqual([RED, TWO, ONE]);
    expect(await pal(app)).toEqual([GREEN, BLUE]);
  });

  test("F55-H6 fuera de las paletas se quita, con aviso y deshacer; en el hueco, no", async ({ app, page }) => {
    await start(app, [RED, GREEN, BLUE], [["Piel", [ONE, TWO]]]);
    const fg = await app.state("s => s.fg");
    const rev = (await app.meta()).revision;
    // En el lienzo.
    await grab(app, swatch(sprite(app), 1), await inside(page.getByRole("img", { name: /lienzo/i })));
    await expect(ghost(app)).toHaveAttribute("data-ghost", "remove");
    await expect(ghost(app)).toContainText("Quitar");
    await page.mouse.up();
    expect(await pal(app)).toEqual([RED, BLUE]);
    await expect(page.getByText(`Color ${GREEN} quitado de la paleta`, { exact: true })).toBeVisible();
    await undoToast(app).click();
    expect(await pal(app)).toEqual([RED, GREEN, BLUE]);
    expect(await app.pick(4, 4)).toBe("#00000000");
    // En la zona vacía del panel.
    const b = (await addButton(app).boundingBox())!;
    await drag(app, swatch(extra(app, "Piel"), 0), [b.x + 40, b.y + b.height + 40]);
    expect((await palettes(app))[0].colors).toEqual([TWO]);
    await expect(page.getByText(`Color ${ONE} quitado de Piel`, { exact: true })).toBeVisible();
    await app.key("Meta+z");
    expect((await palettes(app))[0].colors).toEqual([ONE, TWO]);
    // En el hueco entre dos, o rozando el borde, nada.
    const label = await undoLabel(app);
    const own = (await sprite(app).boundingBox())!;
    for (const to of [[own.x + 60, own.y + own.height + 6], [own.x - 6, own.y + 60]] as Point[]) {
      await grab(app, swatch(sprite(app), 1), to);
      await expect(ghost(app)).toHaveAttribute("data-ghost", "move");
      await page.mouse.up();
    }
    expect(await pal(app)).toEqual([RED, GREEN, BLUE]);
    expect(await undoLabel(app)).toBe(label);
    expect(await app.state("s => s.fg")).toBe(fg);
    expect((await app.meta()).revision).toBeGreaterThan(rev);
  });

  test("F55-H7 ordenar las paletas con el asa, con el teclado y desde su menú", async ({ app, page }) => {
    await start(app, [RED, GREEN], [["A", [ONE]], ["B", [TWO]]]);
    const handle = (name: string) => panel(app).getByRole("button", { name: `Mover ${name}`, exact: true });
    expect(await order(app)).toBe("* A B");
    await drag(app, handle("la paleta B"), await inside(sprite(app), 0.2, 0.2));
    expect(await order(app)).toBe("B * A");
    // Arrastrar no abre su ventanita.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await drag(app, handle("la paleta del sprite"), await inside(extra(app, "A"), 0.2, 0.9));
    expect(await order(app)).toBe("B A *");
    await app.key("Meta+z");
    expect(await order(app)).toBe("B * A");
    // Con el teclado: el foco va con ella.
    await handle("la paleta del sprite").focus();
    await page.keyboard.press("ArrowDown");
    expect(await order(app)).toBe("B A *");
    await expect(handle("la paleta del sprite")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    expect(await order(app)).toBe("* B A");
    // Subir y Bajar, también para la del sprite.
    await handle("la paleta del sprite").click();
    const pop = page.getByRole("dialog", { name: "Mover la paleta del sprite" });
    await expect(pop.getByRole("button", { name: "Subir" })).toBeDisabled();
    expect(await app.axe("mover paleta")).toEqual([]);
    await pop.getByRole("button", { name: "Bajar" }).click();
    expect(await order(app)).toBe("B * A");
    await page.keyboard.press("Escape");
    await extra(app, "A").getByRole("button", { name: "Opciones de la paleta A" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Subir" }).click();
    expect(await order(app)).toBe("B A *");
  });

  test("F55-H8 restablecer la paleta, desde el gestor y como comando", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const standard = await pal(app);
    await setup(app, [RED, GREEN, BLUE], [["Piel", [ONE]]], [["g", 1]]);
    await panel(app).getByRole("button", { name: /^Paletas\./ }).click();
    await page.getByRole("button", { name: "Restablecer la paleta por defecto" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await pal(app)).toEqual(standard);
    expect(await app.state("s => s.docs[0].meta.palette_groups.length")).toBe(0);
    expect((await palettes(app))[0].colors).toEqual([ONE]);
    await expect(page.getByText("Paleta por defecto, 32 colores", { exact: true })).toBeVisible();
    await undoToast(app).click();
    expect(await pal(app)).toEqual([RED, GREEN, BLUE]);
    expect(await app.state("s => s.docs[0].meta.palette_groups.length")).toBe(1);
    await app.command("restablecer la paleta");
    expect(await pal(app)).toEqual(standard);
    // Ya lo es: no hay nada que deshacer.
    const label = (await app.meta()).revision;
    await app.command("restablecer la paleta");
    await expect(page.getByText("La paleta ya es la de por defecto", { exact: true })).toBeVisible();
    expect((await app.meta()).revision).toBe(label);
  });

  test("F55-H9 se guardan con el sprite", async ({ app, page }) => {
    await start(app, [RED, GREEN], [["Piel", [ONE, TWO]], ["Nada", []]]);
    const bytes: number[] = await page.evaluate(() => {
      const { useApp } = (window as any).__spritefox;
      const d = useApp.getState().docs[0];
      d.engine.palettes_move(0, 1);
      return [...d.engine.save()];
    });
    await page.evaluate((bytes) => {
      const drop = new DataTransfer();
      drop.items.add(new File([new Uint8Array(bytes)], "copia.spritefox"));
      for (const type of ["dragenter", "dragover", "drop"]) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: drop, bubbles: true, cancelable: true }));
    }, bytes);
    await expect(page.getByRole("tab", { name: "copia.spritefox" })).toBeVisible();
    expect(await order(app)).toBe("Piel * Nada");
    expect((await palettes(app)).map((p) => p.colors)).toEqual([[ONE, TWO], []]);
    await expect(swatch(extra(app, "Piel"), 1)).toBeVisible();
    expect(await pal(app)).toEqual([RED, GREEN]);
  });

  test("F55-H10 el menú de una paleta: nombre, usarla, guardarla, exportarla y quitarla", async ({ app, page }) => {
    await start(app, [RED, GREEN], [["Piel", [ONE, TWO]]]);
    const menu = async (name: string) => {
      await extra(app, name).getByRole("button", { name: `Opciones de la paleta ${name}` }).click();
      const d = page.getByRole("dialog", { name: `Paleta ${name}`, exact: true });
      await expect(d).toBeVisible();
      return d;
    };
    let d = await menu("Piel");
    expect(await app.axe("menú de paleta")).toEqual([]);
    await d.getByLabel("Nombre").fill("Cara");
    await d.getByLabel("Nombre").press("Enter");
    await expect(extra(app, "Cara")).toBeVisible();
    d = await menu("Cara");
    await d.getByRole("button", { name: "Guardar en mis paletas" }).click();
    expect(await app.state("s => s.palettes.map((p) => [p.name, p.colors])")).toEqual([["Cara", [ONE, TWO]]]);
    d = await menu("Cara");
    const dl = page.waitForEvent("download");
    await d.getByRole("button", { name: "Exportar…" }).click();
    expect(readFileSync((await (await dl).path())!).toString()).toMatch(/^GIMP Palette\nName: Cara\n/);
    await expect(page.getByText(/^Paleta guardada en/).first()).toBeVisible();
    // Usarla: se cambian una por otra.
    d = await menu("Cara");
    await d.getByRole("button", { name: "Usarla en el sprite" }).click();
    expect(await pal(app)).toEqual([ONE, TWO]);
    expect(await palettes(app)).toMatchObject([{ name: "Paleta", colors: [RED, GREEN] }]);
    await undoToast(app).click();
    expect(await pal(app)).toEqual([RED, GREEN]);
    d = await menu("Cara");
    await d.getByRole("button", { name: "Quitar la paleta" }).click();
    await expect(extra(app, "Cara")).toHaveCount(0);
    await undoToast(app).click();
    await expect(extra(app, "Cara")).toBeVisible();
  });

  test("F55-E1 Suprimir quita el color con el foco, pasa al de al lado y no borra el dibujo", async ({ app, page }) => {
    await start(app, [RED, GREEN, BLUE], [["Piel", [ONE, TWO]]]);
    await app.click(3, 3);
    const drawn = await app.pick(3, 3);
    await app.key("Meta+a");
    const piel = extra(app, "Piel");
    await swatch(sprite(app), 1).focus();
    await page.keyboard.press("Delete");
    expect(await pal(app)).toEqual([RED, BLUE]);
    await expect(swatch(sprite(app), 1)).toBeFocused();
    await page.keyboard.press("Backspace");
    await expect(swatch(sprite(app), 0)).toBeFocused();
    await swatch(piel, 1).focus();
    await page.keyboard.press("Backspace");
    await expect(swatch(piel, 0)).toBeFocused();
    await page.keyboard.press("Backspace");
    expect((await palettes(app))[0].colors).toEqual([]);
    // Ya vacía, el foco sigue en la paleta: otra pulsación no toca nada.
    expect(await piel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Backspace");
    expect(await app.pick(3, 3)).toBe(drawn);
    expect(await pal(app)).toEqual([RED]);
    // En el lienzo, borra como siempre.
    await page.getByRole("img", { name: /lienzo/i }).focus();
    await page.keyboard.press("Backspace");
    expect(await app.pick(3, 3)).toBe("#00000000");
  });

  test("F55-E2 Esc cancela: ni quita, ni elige, ni suelta la selección", async ({ app, page }) => {
    await start(app, [RED, GREEN, BLUE], [["Piel", [ONE]]]);
    await app.key("Meta+a");
    const fg = await app.state("s => s.fg");
    const label = await undoLabel(app);
    await grab(app, swatch(sprite(app), 1), await inside(page.getByRole("img", { name: /lienzo/i })));
    await page.keyboard.press("Escape");
    await expect(ghost(app)).toHaveCount(0);
    // Y se vuelve a soltar encima del mismo color.
    await page.mouse.move(...(await inside(swatch(sprite(app), 1))));
    await page.mouse.up();
    await app.page.waitForTimeout(50);
    expect(await pal(app)).toEqual([RED, GREEN, BLUE]);
    expect(await app.state("s => s.fg")).toBe(fg);
    expect(await undoLabel(app)).toBe(label);
    expect(await app.state("s => !!s.docs[0].meta.selection")).toBe(true);
    // Lo siguiente funciona: con el ratón y con el teclado.
    await swatch(sprite(app), 2).focus();
    await page.keyboard.press("Enter");
    expect(await app.state("s => s.fg")).toBe(BLUE);
    // También al ordenar paletas.
    await grab(app, panel(app).getByRole("button", { name: "Mover la paleta Piel" }), await inside(sprite(app), 0.2, 0.1));
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await order(app)).toBe("* Piel");
  });

  test("F55-E3 en indexado, quitar arrastrando pasa los píxeles al más parecido, y se deshace en un paso", async ({ app }) => {
    await start(app, [RED, "#f00000", BLUE], [["Piel", [ONE]]], { sprite: { mode: "Indexado" } });
    await swatch(sprite(app), 0).click();
    await app.click(2, 2);
    expect(await app.pick(2, 2)).toBe(`${RED}ff`);
    await drag(app, swatch(sprite(app), 0), await inside(extra(app, "Piel").getByRole("group"), 0.9));
    expect((await palettes(app))[0].colors).toEqual([ONE, RED]);
    expect(await app.pick(2, 2)).toBe("#f00000ff");
    await app.key("Meta+z");
    expect(await app.pick(2, 2)).toBe(`${RED}ff`);
    await drag(app, swatch(sprite(app), 0), await app.screen(0, 0).then((p): Point => [p.x, p.y]));
    expect(await app.pick(2, 2)).toBe("#f00000ff");
    await undoToast(app).click();
    expect(await app.pick(2, 2)).toBe(`${RED}ff`);
    // Las de al lado no cambian lo que se puede pintar.
    await swatch(extra(app, "Piel"), 0).click();
    await app.click(5, 5);
    expect([RED, "#f00000", BLUE].map((c) => `${c}ff`)).toContain(await app.pick(5, 5));
  });

  test("F55-E4 plegada sigue plegada al cambiar de pestaña, y solo en su sprite", async ({ app, page }) => {
    await start(app, [RED], [["Piel", [ONE]]]);
    const head = extra(app, "Piel").getByRole("button", { name: /^Piel/ });
    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await start(app, [RED], [["Piel", [TWO]]]);
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("tab", { name: /Sin título 1/ }).click();
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await head.click();
    await expect(swatch(extra(app, "Piel"), 0)).toBeVisible();
  });

  test("F55-E5 con muchas, el panel se desplaza y arrastrar hasta el borde llega a las de abajo", async ({ app, page }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await start(app, [RED, GREEN], Array.from({ length: 15 }, (_, i): [string, string[]] => [`P${i}`, [THREE]]));
    await expect(extra(app, "P14")).not.toBeInViewport();
    const box = (await panel(app).boundingBox())!;
    await grab(app, swatch(sprite(app), 0), [box.x + 60, box.y + box.height - 12]);
    // Hasta el final: mientras se desplaza, lo de debajo del puntero cambia.
    await expect.poll(() => sprite(app).evaluate((el) => {
      let p: Element | null = el;
      while (p && p.scrollHeight <= p.clientHeight + 1) p = p.parentElement;
      return p ? p.scrollHeight - p.clientHeight - p.scrollTop : NaN;
    }), { timeout: 15_000 }).toBeLessThan(1);
    await expect(extra(app, "P14")).toBeInViewport();
    await page.mouse.move(...(await inside(extra(app, "P14").getByRole("group"), 0.8)), { steps: 3 });
    await page.mouse.up();
    expect((await palettes(app))[14].colors).toEqual([THREE, RED]);
    // La que hace 16 cabe y se ve; después, no caben más.
    await addButton(app).click();
    await adder(app).getByRole("button", { name: "Vacía" }).click();
    await expect(extra(app, "Paleta")).toBeInViewport();
    await expect(addButton(app)).toBeDisabled();
    expect(await app.axe("16 paletas")).toEqual([]);
  });

  test("F55-E6 deshacer desde el aviso no se lleva lo hecho después", async ({ app, page }) => {
    await start(app, [RED, GREEN], [["Piel", [ONE, TWO]]]);
    await swatch(sprite(app), 0).focus();
    await page.keyboard.press("Delete");
    await app.click(1, 1);
    const drawn = await app.pick(1, 1);
    await undoToast(app).click();
    expect(await app.pick(1, 1)).toBe(drawn);
    await expect(page.getByText("Después has cambiado algo más: deshazlo con ⌘Z.", { exact: true })).toBeVisible();
  });

  test("F55-E7 el color elegido en otra paleta no actualiza el último de la del sprite", async ({ app, page }) => {
    await start(app, [RED, GREEN], [["Piel", [ONE]]]);
    const update = panel(app).getByRole("button", { name: /^Actualizar el color/ });
    await swatch(sprite(app), 1).click();
    await swatch(extra(app, "Piel"), 0).click();
    await expect(update).toBeDisabled();
    await page.getByRole("button", { name: "Opciones de la paleta Piel" }).click();
    // Escribir en la ventanita no toca las paletas.
    await page.getByLabel("Nombre").fill("Pieles");
    await page.getByLabel("Nombre").press("Backspace");
    await expect(page.getByLabel("Nombre")).toHaveValue("Piele");
    expect((await palettes(app))[0].colors).toEqual([ONE]);
  });

  test("F55-N1 una llena no admite más, y un archivo que no es paleta no añade nada", async ({ app, page }) => {
    const full = Array.from({ length: 256 }, (_, i) => `#${i.toString(16).padStart(2, "0")}0102`);
    await start(app, [RED, GREEN], [["Llena", full]]);
    const label = await undoLabel(app);
    await drag(app, swatch(sprite(app), 0), await inside(extra(app, "Llena").getByRole("button", { name: /^Llena/ })));
    await expect(page.getByText("Esa paleta está llena: admite como mucho 256 colores.").first()).toBeVisible();
    expect(await pal(app)).toEqual([RED, GREEN]);
    expect(await undoLabel(app)).toBe(label);
    await expect(extra(app, "Llena").getByRole("button", { name: /^Añadir el color/ })).toBeDisabled();
    await addButton(app).click();
    const chooser = page.waitForEvent("filechooser");
    await adder(app).getByRole("button", { name: "Desde un archivo…" }).click();
    await (await chooser).setFiles({ name: "notas.hex", mimeType: "text/plain", buffer: Buffer.from("hola") });
    await expect(page.getByText(/^No se pudo cargar notas\.hex\./).first()).toBeVisible();
    expect(await palettes(app)).toHaveLength(1);
  });
});
