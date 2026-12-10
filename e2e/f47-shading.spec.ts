import { test, expect, type App } from "./fixtures";

/** F47: tinta de sombreado. */

const A = "#14143c", B = "#3c468c", C = "#7896dc", OTHER = "#c81e1e";
const swatch = (app: App, i: number) => app.page.getByRole("complementary", { name: "Color" }).getByRole("button", { name: new RegExp(`^Color ${i},`) });
/** Los `n` primeros píxeles de la fila `y`: la letra de su color, «.» si está vacío. */
const row = (app: App, n = 5, y = 0) =>
  app.page.evaluate(([n, y, names]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    return Array.from({ length: n }, (_, x) => (names as Record<string, string>)[d.engine.pick(d.frame, x, y)] ?? "?").join("");
  }, [n, y, { [`${A}ff`]: "A", [`${B}ff`]: "B", [`${C}ff`]: "C", [`${OTHER}ff`]: "x", "#00000000": "." }] as const);

/** Un sprite con A B C x . en la primera fila, y esos cuatro colores (o los que se digan) de paleta. */
async function start(app: App, opts: Parameters<App["newSprite"]>[2] = {}, palette = [A, B, C, OTHER], groups: [string, number][] = [], pixels = [A, B, C, OTHER]) {
  await app.newSprite(8, 8, opts);
  await app.page.evaluate(([palette, groups, pixels]) => {
    const { useApp } = (window as any).__spritefox;
    const s = useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    d.engine.palette_load(palette.map((c) => `${c}ff`).join("\n"), JSON.stringify(groups));
    pixels.forEach((color, x) => {
      const n = d.meta.subdivision;
      d.engine.stroke_begin(d.layer, 0, JSON.stringify({ tool: "pencil", color: `${color}ff`, size: 1, shape: "square", unit: "pixel", pixel_perfect: false }), x * n, 0);
      d.engine.stroke_end();
    });
    useApp.setState({ fg: palette[palette.length - 1], docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
  }, [palette, groups, pixels] as const);
}
const shade = (app: App) => app.command("tinta de sombreado");
const choose = async (app: App, from: number, to: number) => {
  await swatch(app, from).click({ modifiers: ["Meta"] });
  await swatch(app, to).click({ modifiers: ["Shift"] });
};
const chip = (app: App) => app.page.getByRole("button", { name: /^Rampa de sombreado/ });

test.describe("F47 Tinta de sombreado", () => {
  test("F47-H1 un paso por trazo; con el derecho, al revés; y se deshace", async ({ app, page }) => {
    await start(app);
    expect(await row(app)).toBe("ABCx.");
    await choose(app, 0, 2);
    await page.getByRole("button", { name: "Tinta: componer" }).click();
    await page.getByRole("radio", { name: "Sombrear" }).click();
    const pop = page.getByRole("dialog", { name: "Tinta" });
    await expect(pop).toContainText("3 colores elegidos");
    expect(await app.axe("F47 menú")).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(chip(app)).toHaveAccessibleName("Rampa de sombreado: 3 colores elegidos");
    await expect(page.getByLabel("Opacidad").first()).toBeDisabled();
    expect(await app.axe("F47")).toEqual([]);
    // Ida y vuelta en el mismo trazo.
    const [a, b] = [await app.screen(0, 0), await app.screen(4, 0)];
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (const p of [b, a, b]) await page.mouse.move(p.x, p.y, { steps: 6 });
    await page.mouse.up();
    expect(await row(app)).toBe("BCCx.");
    await app.drag([0, 0], [4, 0]);
    expect(await row(app)).toBe("CCCx.");
    await app.drag([0, 0], [4, 0], [], "right");
    expect(await row(app)).toBe("BBBx.");
    await app.key("Meta+z");
    expect(await row(app)).toBe("CCCx.");
    await app.key("Meta+z");
    await app.key("Meta+z");
    expect(await row(app)).toBe("ABCx.");
    // Sin la tinta, se pinta como siempre.
    await shade(app);
    await expect(chip(app)).toBeHidden();
    await app.click(4, 0);
    expect(await row(app)).toBe("ABCxx");
  });

  test("F47-H2 sin colores elegidos vale el grupo del color frontal", async ({ app, page }) => {
    await start(app, {}, [OTHER, A, B, C], [["Azules", 1]]);
    await shade(app);
    // Al empezar el frontal es C, del grupo.
    await expect(chip(app)).toHaveAccessibleName("Rampa de sombreado: Grupo Azules");
    await expect(swatch(app, 2)).toHaveAccessibleName(/en la rampa/);
    await expect(swatch(app, 0)).not.toHaveAccessibleName(/en la rampa/);
    await app.drag([0, 0], [4, 0]);
    expect(await row(app)).toBe("BCCx.");
    await app.key("Meta+z");
    // Con un color de fuera del grupo, ya no hay rampa.
    await swatch(app, 0).click();
    await expect(chip(app)).toHaveAccessibleName("Rampa de sombreado: falta elegirla");
    // Desde el propio grupo.
    await shade(app);
    await page.getByRole("button", { name: "Opciones del grupo Azules" }).click();
    await page.getByRole("button", { name: "Sombrear con sus colores" }).click();
    await page.keyboard.press("Escape");
    await expect(chip(app)).toHaveAccessibleName("Rampa de sombreado: 3 colores elegidos");
    await app.drag([0, 0], [4, 0]);
    expect(await row(app)).toBe("BCCx.");
  });

  test("F47-H3 formas, simetría y polígono con el derecho", async ({ app, page }) => {
    await start(app);
    await choose(app, 0, 2);
    await shade(app);
    await app.key("l");
    await app.drag([0, 0], [4, 0]);
    expect(await row(app)).toBe("BCCx.");
    await app.key("Meta+z");
    // Los reflejos también avanzan: el eje, entre el tercer y el cuarto píxel de ocho.
    await app.key("b");
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ symmetry: { h: true, v: false, down: false, up: false, x: 2, y: null } }));
    await app.click(0, 0);
    expect(await row(app)).toBe("BCCx.");
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ symmetry: { h: false, v: false, down: false, up: false, x: null, y: null }, tool: "polygon" }));
    await app.click(0, 0, "right");
    await app.click(4, 0, "right");
    await app.key("Enter");
    expect(await row(app)).toBe("ABBx.");
  });

  test("F47-H4 por sub-píxel, con selección y en mosaico", async ({ app, page }) => {
    await start(app, { sub: "2×2" });
    await choose(app, 0, 2);
    await shade(app);
    await page.getByRole("radio", { name: "Sub-píxel" }).click();
    await app.click(0, 0);
    const fine = (await row(app, 2)) + (await row(app, 2, 1));
    expect([...fine].sort().join("")).toBe("AAAB");
    await app.key("Meta+z");
    await page.getByRole("radio", { name: "Píxel", exact: true }).click();
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ tiled: "x" }));
    // De la copia de la derecha entra por la izquierda.
    await app.drag([6, 0], [9, 0]);
    expect(await row(app, 8)).toBe("BBCCCCxx");
    await app.key("Meta+z");
    await app.key("m");
    await app.drag([1, 0], [1, 1]);
    await app.key("b");
    await app.drag([0, 0], [4, 0]);
    expect(await row(app, 8)).toBe("AACCCCxx");
  });

  for (const mode of ["Escala de grises", "Indexado"] as const) {
    test(`F47-H5 en ${mode.toLowerCase()}`, async ({ app }) => {
      const colors = mode === "Indexado" ? [A, B, C, OTHER] : ["#202020", "#606060", "#a0a0a0", "#f0f0f0"];
      await start(app, { mode }, colors, [], colors);
      await choose(app, 0, 2);
      await shade(app);
      await app.drag([0, 0], [4, 0]);
      expect(await Promise.all([0, 1, 2, 3, 4].map((x) => app.pick(x, 0)))).toEqual([colors[1], colors[2], colors[2], colors[3]].map((c) => `${c}ff`).concat("#00000000"));
    });
  }

  test("F47-E1 elegir colores: sueltos, por tramos, todos y ninguno", async ({ app, page }) => {
    await start(app);
    const fg = await app.state("s => s.fg");
    await swatch(app, 2).click({ modifiers: ["Meta"] });
    await swatch(app, 0).click({ modifiers: ["Meta"] });
    await expect(page.getByRole("complementary", { name: "Color" }).getByText("2 colores elegidos")).toBeVisible();
    expect(await app.state("s => s.fg")).toBe(fg);
    await page.getByRole("button", { name: "Sombrear", exact: true }).click();
    // En el orden de la paleta, y saltándose el de en medio.
    await app.drag([0, 0], [4, 0]);
    expect(await row(app)).toBe("CBCx.");
    await app.key("Meta+z");
    await swatch(app, 2).click({ modifiers: ["Meta"] });
    await expect(chip(app)).toHaveAccessibleName("Rampa de sombreado: falta elegirla");
    await chip(app).click();
    await expect(page.getByRole("dialog", { name: "Rampa de sombreado" })).toContainText("Con un color no basta");
    await page.getByRole("button", { name: "Toda la paleta" }).click();
    await expect(chip(app)).toHaveAccessibleName("Rampa de sombreado: 4 colores elegidos");
    await page.keyboard.press("Escape");
    // Un clic normal sigue eligiendo color, sin perder los elegidos.
    await swatch(app, 1).click();
    expect(await app.state("s => s.fg")).toBe(B);
    await expect(chip(app)).toHaveAccessibleName("Rampa de sombreado: 4 colores elegidos");
    await page.getByRole("button", { name: "Quitar los colores elegidos" }).click();
    await expect(swatch(app, 0)).not.toHaveAccessibleName(/en la rampa/);
  });

  test("F47-E2 el borrador y el bote no sombrean", async ({ app, page }) => {
    await start(app);
    await choose(app, 0, 2);
    await shade(app);
    await app.key("e");
    await expect(chip(app)).toBeHidden();
    await app.click(0, 0);
    expect(await row(app)).toBe(".BCx.");
    // Desde el borrador, la orden lleva al lápiz en vez de quitar la tinta.
    await shade(app);
    expect(await app.state("s => [s.tool, s.ink]")).toEqual(["pencil", "shade"]);
    await app.key("g");
    await app.click(0, 0);
    expect(await row(app)).toBe("xBCxx"); // rellena todo lo vacío
    await expect(page.getByText(/Para sombrear, elige/)).toHaveCount(0);
  });

  test("F47-N1 sin rampa no pinta y dice cómo elegirla", async ({ app, page }) => {
    await start(app);
    const { undo_label } = await app.meta();
    await shade(app);
    await expect(chip(app)).toHaveAccessibleName("Rampa de sombreado: falta elegirla");
    await expect(page.getByText(/^Para sombrear, elige en la paleta/)).toBeVisible();
    await expect(page.getByText(/Para sombrear, elige la rampa/)).toBeVisible();
    expect(await app.axe("F47 sin rampa")).toEqual([]);
    await app.drag([0, 0], [4, 0]);
    expect(await row(app)).toBe("ABCx.");
    expect((await app.meta()).undo_label).toBe(undo_label);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ tool: "polygon" }));
    await app.click(0, 0);
    await app.click(3, 0);
    await app.key("Enter");
    expect(await row(app)).toBe("ABCx.");
  });
});
