import { test, expect, FG } from "./fixtures";

test.describe("F11 Tamaño del sprite y del lienzo", () => {
  test("F11-H1 S20 escalar al 200 % con vecino más próximo", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Meta+Alt+i");
    const dlg = page.getByRole("dialog");
    expect(await app.axe("S20")).toEqual([]);
    await dlg.getByLabel("Ancho").fill("16");
    await dlg.getByLabel("Ancho").blur();
    await expect(dlg.getByLabel("Alto")).toHaveValue("16");
    await dlg.getByRole("button", { name: "Escalar" }).click();
    const m = await app.meta();
    expect([m.width, m.height]).toEqual([16, 16]);
    for (const [x, y] of [[2, 2], [3, 3]]) expect(await app.pick(x, y)).toBe(FG);
    expect(await app.pick(4, 4)).toBe("#00000000");
  });

  test("F11-H2 S21 ampliar el lienzo anclado arriba a la izquierda", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(0, 0);
    await app.key("Meta+Alt+c");
    const dlg = page.getByRole("dialog");
    expect(await app.axe("S21")).toEqual([]);
    await dlg.getByLabel("Ancho").fill("12");
    await dlg.getByRole("radio", { name: "Contenido arriba a la izquierda" }).click();
    await dlg.getByRole("button", { name: "Aplicar" }).click();
    expect((await app.meta()).width).toBe(12);
    expect(await app.pick(0, 0)).toBe(FG);
  });

  test("F11-E1 recortar al contenido", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await app.drag([4, 4], [6, 4]);
    await app.page.evaluate(() => (window as any).__spritefox.execute("sprite.trim"));
    const m = await app.meta();
    expect([m.width, m.height]).toEqual([3, 1]);
    await expect(page.getByText("Lienzo recortado al contenido", { exact: true })).toBeVisible();
  });

  test("F11-E2 recortar un sprite vacío avisa", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.page.evaluate(() => (window as any).__spritefox.execute("sprite.trim"));
    await expect(page.getByText(/está vacío/)).toBeVisible();
  });

  test("F11-E3 subdivisión: reducir avisa de la pérdida y se deshace", async ({ app, page }) => {
    await app.openSample();
    await app.page.evaluate(() => (window as any).__spritefox.execute("sprite.resolution"));
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("radio", { name: "Ninguna" }).click();
    await expect(dlg.getByRole("alert")).toContainText(/detalle fino/);
    await dlg.getByRole("button", { name: "Reducir" }).click();
    expect((await app.meta()).subdivision).toBe(1);
    await app.key("Meta+z");
    expect((await app.meta()).subdivision).toBe(2);
  });

  test("F11-E4 girar 90° cambia ancho y alto", async ({ app }) => {
    await app.newSprite(8, 4);
    await app.page.evaluate(() => (window as any).__spritefox.execute("sprite.rotateCW"));
    const m = await app.meta();
    expect([m.width, m.height]).toEqual([4, 8]);
  });

  test("F11-E5 mover cel con V", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("v");
    await app.drag([1, 1], [3, 2]);
    expect(await app.pick(3, 2)).toBe(FG);
    expect(await app.pick(1, 1)).toBe("#00000000");
  });

  test("F11-E6 S20 escribir el porcentaje", async ({ app, page }) => {
    await app.newSprite(8, 6);
    await app.key("Meta+Alt+i");
    const dlg = page.getByRole("dialog");
    const pct = dlg.getByRole("spinbutton", { name: "Escala horizontal" });
    await pct.fill("50");
    await pct.press("Tab");
    await expect(dlg.getByLabel("Ancho")).toHaveValue("4");
    await expect(dlg.getByLabel("Alto")).toHaveValue("3");
    await expect(dlg.getByRole("spinbutton", { name: "Escala vertical" })).toHaveValue("50");
    expect(await app.axe("S20")).toEqual([]);
    await dlg.getByRole("button", { name: "Escalar" }).click();
    const m = await app.meta();
    expect([m.width, m.height]).toEqual([4, 3]);
  });
});
