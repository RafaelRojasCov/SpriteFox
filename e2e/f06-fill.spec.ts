import { test, expect, FG, type App } from "./fixtures";

test.describe("F06 Rellenar", () => {
  test("F06-H1 G y clic rellena el área contigua", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.key("u");
    await app.drag([1, 1], [5, 5]);
    await app.key("x"); // pintar con el negro de fondo
    await app.key("g");
    await app.click(3, 3);
    expect(await app.pick(3, 3)).toBe("#000000ff");
    expect(await app.pick(0, 0)).toBe("#00000000");
    expect(await app.pick(1, 1)).toBe(FG);
  });

  test("F06-E1 relleno global cambia todos los del mismo color", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(0, 0);
    await app.click(7, 7);
    await app.key("x");
    await app.key("g");
    await page.getByRole("checkbox", { name: "Contiguo" }).click();
    await app.click(0, 0);
    expect(await app.pick(7, 7)).toBe("#000000ff");
  });

  test("F06-E2 clic fuera del lienzo no hace nada", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.key("g");
    await app.click(-3, -3);
    expect((await app.meta()).undo_label).toBeNull();
  });

  test("F06-E3 formas: rectángulo relleno y elipse con ⇧", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await app.key("u");
    await page.getByRole("checkbox", { name: "Relleno" }).click();
    await app.drag([1, 1], [4, 4]);
    expect(await app.pick(2, 2)).toBe(FG);
    await app.key("Shift+u");
    await app.drag([6, 6], [14, 10], ["Shift"]);
    expect(await app.pick(10, 10)).toBe(FG); // con ⇧ es un círculo de 8×8: llega a y=14
  });

  test("F06-E4 tolerancia: entra un color parecido, no uno distinto", async ({ app, page }) => {
    await app.newSprite(8, 1);
    const paint = async (x: number, fg: string) => {
      await page.evaluate((c) => (window as any).__spritefox.useApp.setState({ fg: c }), fg);
      await app.click(x, 0);
    };
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ tool: "pencil" }));
    for (let x = 0; x < 8; x++) await paint(x, "#646464");
    await paint(1, "#6e645f"); // a 10 del gris
    await paint(2, "#8c6464"); // a 40
    await app.key("x");
    await app.key("g");
    await app.click(0, 0);
    expect(await app.pick(1, 0)).toBe("#6e645fff"); // tolerancia 0: solo el mismo color
    await app.key("ControlOrMeta+z");
    const tol = page.getByRole("spinbutton", { name: "Tolerancia" });
    await tol.fill("16");
    await tol.press("Enter");
    await app.click(0, 0);
    expect(await app.pick(1, 0)).toBe("#000000ff");
    expect(await app.pick(2, 0)).toBe("#8c6464ff"); // demasiado distinto: corta el relleno
    expect(await app.pick(3, 0)).toBe("#646464ff"); // contiguo: no se alcanza
  });

  test("F06-E5 bote en diagonal (8 vecinos) desde las opciones del relleno", async ({ app, page }) => {
    await app.newSprite(4, 4);
    await app.key("l");
    await app.drag([0, 3], [3, 0]);
    await app.key("g");
    await app.click(0, 0);
    expect(await app.pick(3, 3)).toBe("#00000000"); // la diagonal corta el relleno
    await app.key("Meta+z");
    const bar = page.getByRole("toolbar", { name: /Opciones de/ });
    await bar.getByRole("button", { name: /^Opciones del relleno/ }).click();
    await page.getByRole("switch", { name: "También en diagonal" }).click();
    expect(await app.axe("S06 relleno")).toEqual([]);
    await page.keyboard.press("Escape");
    await app.click(0, 0);
    expect(await app.pick(3, 3)).toBe(FG);
  });

  const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/;
  const red = async (app: App, x: number, y: number) => parseInt(HEX.exec(await app.pick(x, y))![1], 16);

  test("F06-H2 degradado: ⇧G y arrastrar, del color frontal al de fondo", async ({ app, page }) => {
    await app.newSprite(16, 8);
    await app.key("Shift+g");
    await app.drag([0, 4], [15, 4]);
    expect([await app.pick(0, 0), await app.pick(15, 7)]).toEqual([FG, "#000000ff"]);
    const row = await Promise.all([0, 5, 10, 15].map((x) => red(app, x, 2)));
    expect([...row].sort((a, b) => b - a)).toEqual(row);
    expect(new Set(row).size).toBe(4);
    expect((await app.meta()).undo_label).toBe("degradado");
    expect(await app.axe("S06 degradado")).toEqual([]);
    await app.key("Meta+z");
    expect(await app.pick(8, 4)).toBe("#00000000");
    // Con el botón derecho, al revés.
    await app.drag([0, 4], [15, 4], [], "right");
    expect([await app.pick(0, 0), await app.pick(15, 7)]).toEqual(["#000000ff", FG]);
    await expect(page.getByRole("button", { name: "Degradado" })).toHaveAttribute("aria-current", "true");
  });

  test("F06-E6 degradado radial con tramado: solo los dos colores", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await app.key("Shift+g");
    const bar = page.getByRole("toolbar", { name: "Opciones de degradado" });
    await bar.getByRole("radio", { name: "Radial" }).click();
    await bar.getByRole("button", { name: /^Tramado/ }).click();
    await page.getByRole("radio", { name: "4×4" }).click();
    expect(await app.axe("S06 tramado")).toEqual([]);
    await page.keyboard.press("Escape");
    await app.drag([8, 8], [15, 8]);
    const all = new Set<string>();
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) all.add(await app.pick(x, y));
    expect(all).toEqual(new Set([FG, "#000000ff"]));
    expect([await app.pick(8, 8), await app.pick(0, 0)]).toEqual([FG, "#000000ff"]);
  });

  test("F06-E7 degradado hasta transparente, dentro de la selección y con ⇧ recto", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await app.key("m");
    await app.drag([0, 0], [15, 7]);
    await app.key("Shift+g");
    await page.getByRole("checkbox", { name: "Hasta transparente" }).click();
    await app.drag([0, 4], [15, 5], ["Shift"]); // ⇧: horizontal del todo
    expect([await app.pick(0, 0), await app.pick(0, 7)]).toEqual([FG, FG]);
    expect((await app.pick(8, 3)).slice(0, 7)).toBe(FG.slice(0, 7));
    expect(await app.pick(8, 0)).toBe(await app.pick(8, 7));
    expect(await app.pick(15, 4)).toBe("#00000000");
    expect(await app.pick(0, 8)).toBe("#00000000");
  });

  test("F06-N1 degradado: un clic no pinta, y en una capa bloqueada avisa", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+g");
    await app.click(3, 3);
    expect((await app.meta()).undo_label).toBeNull();
    await expect(page.getByText("Arrastra para pintar el degradado")).toBeVisible();
    await page.evaluate(() => {
      const s = (window as any).__spritefox.useApp.getState();
      const d = s.docs[0];
      d.engine.layer_set(d.layer, JSON.stringify({ locked: true }));
    });
    await app.drag([0, 0], [7, 7]);
    await expect(page.getByText(/bloquead/i).first()).toBeVisible();
    expect(await app.pick(3, 3)).toBe("#00000000");
  });
});
