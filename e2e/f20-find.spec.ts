import { test, expect, type App } from "./fixtures";
import { readFileSync } from "node:fs";
import { MENU, KEYWORDS } from "../src/commands/search";

const find = async (app: App, q: string) => {
  if (!(await app.page.getByRole("combobox").isVisible())) await app.key("Meta+k");
  await app.page.getByRole("combobox").fill(q);
  return app.page.getByRole("option").allInnerTexts();
};

test.describe("F20 Encontrar sin tutoriales", () => {
  test("F20-H1 sinónimos en español e inglés, sin acentos", async ({ app, page }) => {
    await app.newSprite(8, 8);
    for (const [q, label] of [
      ["merge", "Combinar capas"], ["flatten", "Combinar capas"], ["clipping mask", "Recortar a la capa de abajo"], ["mascara", "Recortar a la capa de abajo"],
      ["onion", "Papel cebolla"], ["fps", "Duración del frame…"], ["eyedropper", "Cuentagotas"], ["bloquear alfa", "Tinta"], ["cambiar el tamaño", "Tamaño del sprite…"],
      ["spritesheet", "Exportar sprite sheet…"], ["cuadricula", "Mostrar u ocultar las rejillas"], ["UNDO", "Deshacer"], ["oscuro", "Ajustes…"], ["lápiz", "Lápiz"], ["lapiz", "Lápiz"],
    ]) {
      expect((await find(app, q)).join("\n"), q).toContain(label);
    }
    // Lo que empieza igual va primero.
    expect((await find(app, "girar 180"))[0]).toContain("Girar 180°");
    await find(app, "xyzzy");
    await expect(page.getByText(/Ningún comando responde a «xyzzy»/)).toBeVisible();
  });

  test("F20-H2 dice dónde está y lleva hasta allí", async ({ app, page }) => {
    await app.newSprite(8, 8);
    expect((await find(app, "clipping"))[0]).toContain("Clic derecho en la capa");
    expect((await find(app, "lápiz"))[0]).toContain("Barra de herramientas, a la izquierda");
    expect(await app.axe("S32")).toEqual([]);
    await app.key("Escape");
    await app.key("v"); // la tinta no está con Mover: cambia al lápiz
    for (const [q, title] of [["alpha lock", "Tinta"], ["simetria", "Simetría"], ["subgrid", "Rejillas"], ["nuevo grupo", "Nuevo grupo de colores"], ["ajustes papel", "Papel cebolla"]]) {
      await find(app, q);
      await page.keyboard.press("Enter");
      const pop = page.getByRole("dialog", { name: title });
      await expect(pop, q).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(pop).toBeHidden();
    }
  });

  test("F20-H3 la guía sale la primera vez, no estorba y no vuelve", async ({ app, page }) => {
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ guideSeen: false }));
    await app.newSprite(8, 8);
    const guide = page.getByRole("region", { name: "Primeros pasos" });
    await expect(guide).toContainText("Dibuja");
    // Se puede dibujar y usar los atajos con la guía a la vista.
    await app.key("b");
    await app.click(4, 4);
    expect((await app.meta()).undo_label).not.toBeNull();
    expect(await app.axe("F20")).toEqual([]);
    await guide.getByRole("button", { name: "Siguiente" }).click();
    await expect(guide).toContainText("Anima");
    await guide.getByRole("button", { name: "Siguiente" }).click();
    await expect(guide).toContainText("Paso 3 de 3");
    await guide.getByRole("button", { name: "Probar la búsqueda" }).click();
    await expect(page.getByRole("combobox")).toBeFocused();
    await expect(guide).toBeHidden();
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).guideSeen)).toBe(true);
    // Otro sprite: ya no sale. Pero se puede pedir.
    await app.newSprite(8, 8);
    await expect(guide).toBeHidden();
    await find(app, "tutorial");
    await page.keyboard.press("Enter");
    await expect(guide).toContainText("Dibuja");
    await guide.getByRole("button", { name: "Cerrar la guía" }).click();
    await expect(guide).toBeHidden();
  });

  test("F20-E1 el menú de macOS y la búsqueda nombran los mismos comandos", async ({ app }) => {
    const ids: string[] = await app.page.evaluate(() => (window as any).__spritefox.commands.map((c: { id: string }) => c.id));
    const menu = [...readFileSync("src-tauri/src/lib.rs", "utf8").matchAll(/item\(app, "([^"]+)"/g)].map((m) => m[1]);
    expect(menu.length).toBeGreaterThan(30);
    // Cortar, copiar y pegar los pone el sistema.
    expect(Object.keys(MENU).filter((id) => !/^edit\.(cut|copy|paste)$/.test(id)).sort()).toEqual([...menu].sort());
    expect([...menu, ...Object.keys(KEYWORDS)].filter((id) => !ids.includes(id))).toEqual([]);
  });
});
