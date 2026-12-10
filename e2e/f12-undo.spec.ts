import { test, expect, FG } from "./fixtures";

test.describe("F12 Deshacer y rehacer", () => {
  test("F12-H1 ⌘Z y ⇧⌘Z con el nombre de la acción", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Meta+z");
    expect(await app.pick(1, 1)).toBe("#00000000");
    await expect(page.getByText("Deshecho: trazo de lápiz")).toBeVisible();
    await app.key("Shift+Meta+z");
    expect(await app.pick(1, 1)).toBe(FG);
  });

  test("F12-E1 historial largo (300 trazos) se deshace entero", async ({ app }) => {
    await app.newSprite(16, 16);
    await app.page.evaluate(() => {
      const s = (window as any).__spritefox.useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      const st = JSON.stringify({ tool: "pencil", color: "#ff0000ff", size: 1, shape: "square", unit: "pixel", pixel_perfect: false });
      // Cada trazo cambia algo: un trazo que no cambia ningún píxel no entra en el historial.
      for (let i = 0; i < 300; i++) { d.engine.stroke_begin(d.layer, 0, i < 256 ? st : st.replace("ff0000", "00ff00"), i % 16, (i >> 4) % 16); d.engine.stroke_end(); }
    });
    let n = 0;
    while (await app.page.evaluate(() => { const s = (window as any).__spritefox.useApp.getState(); return !!s.docs.find((x: any) => x.id === s.activeId).engine.undo(); })) n++;
    expect(n).toBe(300);
  });

  test("F12-E2 un trazo nuevo vacía el rehacer", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Meta+z");
    await app.click(2, 2);
    expect((await app.meta()).redo_label).toBeNull();
  });

  test("F12-E3 deshacer sin historial no hace nada", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.key("Meta+z");
    expect((await app.meta()).dirty).toBe(false);
  });

  test("F12-E4 deshacer sin documento abierto no rompe", async ({ app }) => {
    await app.key("Meta+z");
    expect(await app.state<string | null>("s => s.activeId")).toBeNull();
  });

  test("F12-E5 historial: volver a un paso y rehacer desde la lista", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.click(2, 2);
    await app.click(3, 3);
    await app.key("Alt+Meta+z");
    const dlg = page.getByRole("dialog", { name: "Historial" });
    expect(await app.axe("Historial")).toEqual([]);
    await expect(dlg.locator("[aria-current=step]")).toContainText("3");
    await dlg.getByRole("button", { name: /^1\s/ }).click();
    expect(await app.pick(2, 2)).toBe("#00000000");
    expect(await app.pick(1, 1)).toBe(FG);
    await dlg.getByRole("button", { name: /^3\s/ }).click();
    expect(await app.pick(3, 3)).toBe(FG);
    await dlg.getByRole("button", { name: /^0\s/ }).click();
    expect(await app.pick(1, 1)).toBe("#00000000");
  });
});
