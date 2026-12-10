import { test, expect, FG } from "./fixtures";

test.describe("F02 Elegir y gestionar colores", () => {
  test("F02-H1 editar el color frontal con hex y añadirlo a la paleta", async ({ app, page }) => {
    await app.openSample();
    const before = (await app.meta()).palette.length;
    await page.getByRole("button", { name: /^Color frontal/ }).click();
    const hex = page.getByLabel("Hex");
    await hex.fill("ff00aa");
    await hex.press("Enter");
    await page.keyboard.press("Escape");
    expect(await app.state<string>("s => s.fg")).toBe("#ff00aa");
    await page.getByRole("button", { name: "Añadir el color frontal a la paleta" }).click();
    const m = await app.meta();
    expect(m.palette).toHaveLength(before + 1);
    expect(m.palette.at(-1)).toMatch(/^#ff00aa/);
    await app.click(0, 0);
    expect(await app.pick(0, 0)).toBe("#ff00aaff");
  });

  test("F02-E1 hex inválido muestra error y no cambia el color", async ({ app, page }) => {
    await app.openSample();
    await page.getByRole("button", { name: /^Color frontal/ }).click();
    await page.getByLabel("Hex").fill("zz");
    await page.getByLabel("Hex").press("Enter");
    await expect(page.getByText(/6 cifras hexadecimales/)).toBeVisible();
    expect(await app.state<string>("s => s.fg")).toBe(FG.slice(0, 7));
    expect(await app.axe("S10")).toEqual([]);
  });

  test("F02-E2 X intercambia frontal y fondo", async ({ app }) => {
    await app.openSample();
    await app.key("x");
    expect(await app.state<string>("s => s.fg")).toBe("#000000");
    expect(await app.state<string>("s => s.bg")).toBe(FG.slice(0, 7));
  });

  test("F02-E3 ⌥ + clic toma el color (FG) y ⌥ + clic derecho el de fondo", async ({ app }) => {
    await app.openSample();
    const potColor = await app.pick(16, 24); // maceta, en sub-píxeles
    await app.click(8, 12, "left", ["Alt"]);
    expect(await app.state<string>("s => s.fg + 'ff'")).toBe(potColor);
    await app.click(8, 12, "right", ["Alt"]);
    expect(await app.state<string>("s => s.bg + 'ff'")).toBe(potColor);
  });

  test("F02-E4 cuentagotas en zona transparente avisa", async ({ app, page }) => {
    await app.openSample();
    await app.key("i");
    await app.click(0, 15);
    await expect(page.getByText("Ahí no hay color: es transparente")).toBeVisible();
  });

  test("F02-E5 cambiar una entrada de la paleta (S11)", async ({ app, page }) => {
    await app.openSample();
    await app.key("F4");
    const dlg = page.getByRole("dialog");
    await expect(dlg).toBeVisible();
    expect(await app.axe("S11")).toEqual([]);
    await dlg.getByLabel("Hex").fill("123456");
    await dlg.getByLabel("Hex").blur();
    await dlg.getByRole("button", { name: /^Cambiar el color/ }).click();
    expect((await app.meta()).palette).toContain("#123456ff");
  });

  test("F02-E10 en Editar paleta, pasar a otro color guarda lo retocado y se puede deshacer", async ({ app, page }) => {
    await app.openSample();
    const old = (await app.meta()).palette;
    await app.key("F4");
    const dlg = page.getByRole("dialog");
    const swatch = (n: number) => dlg.getByRole("button", { name: new RegExp(`^Color ${n},`) });
    await swatch(3).click();
    await dlg.getByLabel("Hex").fill("123456");
    await swatch(5).click();
    await expect(dlg.getByText("Color 3 cambiado")).toBeVisible();
    expect((await app.meta()).palette[3]).toBe("#123456ff");
    await dlg.getByRole("button", { name: "Deshacer" }).click();
    expect((await app.meta()).palette).toEqual(old);
    await expect(dlg.getByRole("button", { name: "Cambiar el color 3" })).toBeDisabled();
    // Solo mirar otros colores no cambia nada.
    await swatch(7).click();
    await expect(dlg.getByText(/cambiado$/)).toHaveCount(0);
    expect((await app.meta()).palette).toEqual(old);
    // Mover el color también lo guarda antes.
    await dlg.getByLabel("Hex").fill("abcdef");
    await dlg.getByRole("button", { name: "Mover después" }).click();
    expect((await app.meta()).palette.slice(7, 9)).toEqual([old[8], "#abcdefff"]);
    // Cerrar sin cambiarlo lo descarta, y el botón lo dice.
    await dlg.getByLabel("Hex").fill("222222");
    await dlg.getByLabel("Hex").blur();
    await dlg.getByRole("button", { name: "Descartar" }).click();
    expect((await app.meta()).palette[8]).toBe("#abcdefff");
  });

  test("F02-E6 clic en la paleta fija el frontal y clic derecho el fondo", async ({ app, page }) => {
    await app.openSample();
    const m = await app.meta();
    await page.getByRole("button", { name: new RegExp(`^Color 5, ${m.palette[5].slice(0, 7)}`, "i") }).click();
    expect(await app.state<string>("s => s.fg")).toBe(m.palette[5].slice(0, 7));
    await page.getByRole("button", { name: new RegExp(`^Color 6, ${m.palette[6].slice(0, 7)}`, "i") }).click({ button: "right" });
    expect(await app.state<string>("s => s.bg")).toBe(m.palette[6].slice(0, 7));
  });

  test("F02-E7 opacidad en el selector: el color pintado se mezcla con lo de debajo", async ({ app, page }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    const pop = page.getByRole("complementary", { name: "Color" });
    await pop.getByLabel("Hex").fill("ff0000");
    await pop.getByLabel("Hex").press("Enter");
    // El slider y su campo comparten nombre: el campo numérico es el spinbutton.
    const alfa = pop.getByRole("spinbutton", { name: "Opacidad" });
    await alfa.fill("50");
    await alfa.press("Enter");
    expect(await app.state<string>("s => s.fg")).toBe("#ff000080");
    await expect(pop.getByLabel("Hex")).toHaveValue(/ff000080/i);
    expect(await app.axe("S10")).toEqual([]);
    await app.click(2, 2);
    // Rojo al 50 % sobre blanco: rosa opaco.
    const c = await app.pick(2, 2);
    expect(c.slice(7)).toBe("ff");
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    expect(r).toBe(255);
    expect(g).toBeGreaterThan(120);
    expect(g).toBeLessThan(135);
    expect(b).toBe(g);
    // Hex de 8 cifras: también acepta el alfa escrito.
    await pop.getByLabel("Hex").fill("00ff0040");
    await pop.getByLabel("Hex").press("Enter");
    expect(await app.state<string>("s => s.fg")).toBe("#00ff0040");
  });

  test("F02-E8 paleta (S11): mover y quitar entradas, con deshacer", async ({ app, page }) => {
    await app.openSample();
    const before = (await app.meta()).palette;
    await app.key("F4");
    const dlg = page.getByRole("dialog", { name: "Editar paleta" });
    await dlg.getByRole("button", { name: new RegExp(`^Color 2, ${before[2].slice(0, 7)}`, "i") }).click();
    await dlg.getByRole("button", { name: "Mover después" }).click();
    let m = (await app.meta()).palette;
    expect([m[2], m[3]]).toEqual([before[3], before[2]]);
    await expect(dlg.getByText("Color 3", { exact: true })).toBeVisible(); // la selección sigue al color
    await dlg.getByRole("button", { name: "Quitar el color 3 de la paleta" }).click();
    m = (await app.meta()).palette;
    expect(m).toHaveLength(before.length - 1);
    expect(m).not.toContain(before[2]);
    expect(await app.axe("S11")).toEqual([]);
    await page.keyboard.press("Escape");
    expect((await app.meta()).undo_label).toBe("quitar color de la paleta");
    await app.key("ControlOrMeta+z");
    await app.key("ControlOrMeta+z");
    expect((await app.meta()).palette).toEqual(before);
  });

  test("F02-E9 convertir el sprite a escala de grises y a indexado (S22)", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    const cmd = async () => {
      await app.key("Meta+k");
      await page.keyboard.type("modo de color");
      await page.keyboard.press("Enter");
    };
    await cmd();
    const dlg = page.getByRole("dialog", { name: "Modo de color" });
    expect(await app.axe("S22")).toEqual([]);
    await dlg.getByRole("radio", { name: "Escala de grises" }).click();
    await dlg.getByRole("button", { name: "Convertir" }).click();
    expect((await app.meta()).color_mode).toBe("grayscale");
    expect(await app.pick(1, 1)).toBe("#a7a7a7ff");
    await app.key("Meta+z");
    expect(await app.pick(1, 1)).toBe(FG);
    await cmd();
    await dlg.getByRole("radio", { name: "Indexado" }).click();
    await dlg.getByRole("switch", { name: "Tramado" }).click();
    await dlg.getByRole("button", { name: "Convertir" }).click();
    const m = await app.meta();
    expect(m.color_mode).toBe("indexed");
    expect(m.palette).toContain(await app.pick(1, 1));
  });
});
