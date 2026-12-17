/**
 * F68 Tileset automático: el asistente de tres pasos de «Capa > Crear tileset
 * automático…» deja el lienzo listo para dibujar un patrón repetido.
 */
import { expect, FG, test } from "./fixtures";

type Layer = { id: number; kind: string };

test.describe("F68 Tileset automático", () => {
  test("F68-H1 tres pasos: 4×2 espejado de izquierda a derecha, y lo dibujado sale en todas las celdas", async ({ app, page }) => {
    await app.newSprite(128, 128, { bg: "Transparente" });
    await app.command("Crear tileset automático");
    const dlg = page.getByRole("dialog", { name: "Crear tileset automático" });
    await expect(dlg).toBeVisible();

    // Paso 1: 2×2 es lo recomendado y va primero.
    await expect(dlg.getByText("Paso 1 de 3")).toBeVisible();
    const first = dlg.getByRole("radio").first();
    await expect(first).toBeChecked();
    await expect(first).toHaveAccessibleName(/2×2.*Recomendado/);
    expect(await app.axe("tileset automático, paso 1")).toEqual([]);
    await dlg.getByRole("radio", { name: /4×2/ }).check();
    await dlg.getByRole("button", { name: "Siguiente" }).click();

    // Paso 2: «Igual en todas» es lo recomendado.
    await expect(dlg.getByText("Paso 2 de 3")).toBeVisible();
    await expect(dlg.getByRole("radio", { name: /Igual en todas/ })).toBeChecked();
    await dlg.getByRole("radio", { name: "Espejado de izquierda a derecha" }).check();
    await dlg.getByRole("button", { name: "Siguiente" }).click();

    // Paso 3: resumen y crear.
    await expect(dlg.getByText("Paso 3 de 3")).toBeVisible();
    await expect(dlg.getByText(/8 celdas de 32×64/)).toBeVisible();
    await dlg.getByRole("button", { name: "Atrás" }).click();
    await expect(dlg.getByText("Paso 2 de 3")).toBeVisible();
    await dlg.getByRole("button", { name: "Siguiente" }).click();
    await dlg.getByRole("button", { name: "Crear y dibujar" }).click();
    await expect(dlg).toBeHidden();

    const m = (await app.meta()) as unknown as { layers: Layer[] };
    expect(m.layers.some((l) => l.kind === "tilemap")).toBe(true);

    // Un píxel en la primera celda sale en todas; las impares, espejadas en horizontal.
    await app.click(5, 5);
    for (const [x, y] of [[5, 5], [58, 5], [69, 5], [122, 5], [5, 69], [58, 69]]) expect(await app.pick(x, y)).toBe(FG);
    expect(await app.pick(6, 5)).not.toBe(FG);
    expect(await app.pick(57, 5)).not.toBe(FG);
  });

  test("F68-H3 lo dibujado se repite en vivo, sin soltar el lápiz", async ({ app, page }) => {
    await app.newSprite(128, 128, { bg: "Transparente" });
    await app.command("Crear tileset automático");
    const dlg = page.getByRole("dialog", { name: "Crear tileset automático" });
    // Lo recomendado: 2×2 e igual en todas.
    await dlg.getByRole("button", { name: "Siguiente" }).click();
    await dlg.getByRole("button", { name: "Siguiente" }).click();
    await dlg.getByRole("button", { name: "Crear y dibujar" }).click();
    await expect(dlg).toBeHidden();

    const a = await app.screen(5, 5);
    const b = await app.screen(12, 5);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 4 });
    // Con el lápiz todavía apoyado, el trazo ya está en las otras tres celdas, y en pantalla.
    for (const [x, y] of [[69, 5], [5, 69], [76, 69]]) expect(await app.pick(x, y)).toBe(FG);
    // Lejos del cursor, que dibuja su contorno encima del último píxel.
    const drawn = await app.screenPixel(8, 5);
    expect(await app.screenPixel(72, 69)).toEqual(drawn);
    expect(await app.screenPixel(30, 30)).not.toEqual(drawn);
    await page.mouse.up();
    expect(await app.pick(76, 5)).toBe(FG);
  });

  test("F68-H2 cancelar no crea nada", async ({ app, page }) => {
    await app.newSprite(64, 64, { bg: "Transparente" });
    await app.command("Crear tileset automático");
    const dlg = page.getByRole("dialog", { name: "Crear tileset automático" });
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await expect(dlg).toBeHidden();
    const m = (await app.meta()) as unknown as { layers: Layer[] };
    expect(m.layers.some((l) => l.kind === "tilemap")).toBe(false);
  });
});
