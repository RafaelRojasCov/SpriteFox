import { test, expect, FG } from "./fixtures";

test.describe("F03 Organizar capas", () => {
  test("F03-H1 ⇧N nueva capa, renombrar, subir", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+n");
    let m = await app.meta();
    expect(m.layers.map((l) => l.name)).toEqual(["Capa 1", "Capa 2"]);
    await page.getByText("Capa 2", { exact: true }).dblclick();
    const dlg = page.getByRole("dialog", { name: "Propiedades de capa" });
    await dlg.getByLabel("Nombre").fill("Tinta");
    await dlg.getByRole("button", { name: "Aplicar" }).click();
    await page.getByText("Capa 1", { exact: true }).click();
    await page.getByRole("button", { name: "Subir capa" }).click();
    m = await app.meta();
    expect(m.layers.map((l) => l.name)).toEqual(["Tinta", "Capa 1"]);
    expect(await app.axe("S08")).toEqual([]);
  });

  test("F03-E1 nombre vacío no se acepta", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.getByText("Capa 1", { exact: true }).dblclick();
    const dlg = page.getByRole("dialog", { name: "Propiedades de capa" });
    await dlg.getByLabel("Nombre").fill("");
    await expect(dlg.getByText("Escribe un nombre.")).toBeVisible();
    expect(await app.axe("S14")).toEqual([]);
  });

  test("F03-E2 opacidad de capa se aplica al componer", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await page.getByText("Capa 1", { exact: true }).dblclick();
    const dlg = page.getByRole("dialog", { name: "Propiedades de capa" });
    await dlg.getByRole("spinbutton", { name: "Opacidad" }).or(dlg.getByRole("textbox", { name: "Opacidad" })).last().fill("128");
    await dlg.getByRole("button", { name: "Aplicar" }).click();
    expect((await app.pick(1, 1)).slice(7)).toBe("80");
  });

  test("F03-E3 borrar la última capa no deja el sprite sin capas", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.getByRole("button", { name: "Borrar capa" }).click();
    expect((await app.meta()).layers.length).toBeGreaterThanOrEqual(1);
  });

  test("F03-E4 la capa activa recibe el trazo y ocultarla lo esconde", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+n");
    await app.click(2, 2);
    expect(await app.pick(2, 2)).toBe(FG);
    await page.getByRole("button", { name: "Ocultar Capa 2" }).click();
    expect(await app.pick(2, 2)).toBe("#00000000");
  });

  test("F03-E5 borrar capa se puede deshacer", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+n");
    await page.getByRole("button", { name: "Borrar capa" }).click();
    expect((await app.meta()).layers).toHaveLength(1);
    await app.key("Meta+z");
    expect((await app.meta()).layers).toHaveLength(2);
  });

  test("F03-E6 capa en solitario con ⌥ + clic en el ojo", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+n");
    await page.getByRole("button", { name: "Ocultar Capa 1" }).click({ modifiers: ["Alt"] });
    await expect(page.getByRole("button", { name: "Mostrar Capa 2" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Ocultar Capa 1" })).toBeVisible();
    await page.getByRole("button", { name: "Ocultar Capa 1" }).click({ modifiers: ["Alt"] });
    await expect(page.getByRole("button", { name: "Ocultar Capa 2" })).toBeVisible();
    expect((await app.meta()).undo_label).toBe("mostrar todas las capas");
  });

  test("F03-E7 convertir en fondo y de vuelta en capa", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await page.getByRole("listitem").filter({ hasText: "Capa 1" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Convertir en fondo" }).click();
    let m = await app.meta();
    expect(m.layers[0].is_background).toBe(true);
    expect(await app.pick(0, 0)).toBe("#000000ff"); // lo transparente se llena con el color de fondo
    expect(await app.pick(1, 1)).toBe(FG);
    await page.getByRole("listitem").filter({ hasText: "Capa 1" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Convertir en capa normal" }).click();
    m = await app.meta();
    expect(m.layers[0].is_background).toBe(false);
  });
});
