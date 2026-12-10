import { test, expect, FG } from "./fixtures";

const CLEAR = "#00000000";

/** Propiedades extra de las capas (las del motor que el tipo común no lista). */
async function layerFlags(app: { state: <T>(fn: string) => Promise<T> }) {
  return app.state<{ name: string; clip: boolean; onion_ignore: boolean; visible: boolean }[]>(
    "s => s.docs.find(d => d.id === s.activeId).meta.layers.map(l => ({ name: l.name, clip: l.clip, onion_ignore: l.onion_ignore, visible: l.visible }))",
  );
}

test.describe("F14 Combinar capas, recorte, papel cebolla por capa, selector de color y Claude", () => {
  test("F14-H1 ⇧+clic elige capas y ⇧⌘E las combina; la oculta queda aparte", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Shift+n");
    await app.click(2, 2);
    await app.key("Shift+n");
    await app.click(3, 3);
    await page.getByRole("button", { name: "Ocultar Capa 3" }).click();
    await page.getByText("Capa 2", { exact: true }).click();
    await page.getByText("Capa 1", { exact: true }).click({ modifiers: ["Shift"] });
    await expect(page.getByRole("button", { name: "Capa 1", exact: true })).toHaveAttribute("aria-selected", "true");
    await app.key("Meta+Shift+e");
    const m = await app.meta();
    expect(m.layers.map((l) => l.name)).toEqual(["Capa 1", "Capa 3"]);
    expect(await app.pick(1, 1)).toBe(FG);
    expect(await app.pick(2, 2)).toBe(FG);
    expect(await app.pick(3, 3)).toBe(CLEAR); // la oculta no entró
    expect(m.undo_label).toBe("combinar capas");
    await app.key("Meta+z");
    expect((await app.meta()).layers).toHaveLength(3);
  });

  test("F14-H2 sin elegir, ⇧⌘E combina la activa con la de abajo", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Shift+n");
    await app.click(2, 2);
    await app.key("Meta+Shift+e");
    const m = await app.meta();
    expect(m.layers.map((l) => l.name)).toEqual(["Capa 1"]);
    expect(await app.pick(2, 2)).toBe(FG);
  });

  test("F14-H3 recortar a la capa de abajo, desde sus propiedades", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Shift+n");
    await app.click(1, 1);
    await app.click(5, 5);
    expect(await app.pick(5, 5)).toBe(FG);
    await page.getByText("Capa 2", { exact: true }).dblclick();
    const dlg = page.getByRole("dialog", { name: "Propiedades de capa" });
    await dlg.getByRole("switch", { name: "Recortar a la capa de abajo" }).click();
    expect(await app.axe("S14")).toEqual([]);
    await dlg.getByRole("button", { name: "Aplicar" }).click();
    expect(await app.pick(1, 1)).toBe(FG);
    expect(await app.pick(5, 5)).toBe(CLEAR); // fuera de la base no se ve
    expect((await layerFlags(app)).map((l) => l.clip)).toEqual([false, true]);
    // La capa de abajo del todo no tiene a qué recortarse.
    await page.getByText("Capa 1", { exact: true }).dblclick();
    await expect(dlg.getByRole("switch", { name: "Recortar a la capa de abajo" })).toBeDisabled();
  });

  test("F14-H4 el menú de la capa marca «Ignorar en el papel cebolla» y «Recortar»", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+n");
    await page.getByText("Capa 2", { exact: true }).click({ button: "right" });
    await page.getByRole("menuitemcheckbox", { name: "Ignorar en el papel cebolla" }).click();
    expect((await layerFlags(app)).map((l) => l.onion_ignore)).toEqual([false, true]);
    await page.getByText("Capa 2", { exact: true }).click({ button: "right" });
    await expect(page.getByRole("menuitemcheckbox", { name: "Ignorar en el papel cebolla" })).toHaveAttribute("aria-checked", "true");
    await page.getByRole("menuitemcheckbox", { name: /Recortar a la capa de abajo/ }).click();
    expect((await layerFlags(app)).map((l) => l.clip)).toEqual([false, true]);
  });

  test("F14-H5 selector de color: HSL por defecto, RGB, opacidad en % y color de fondo", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const panel = page.getByRole("complementary", { name: "Color" });
    await expect(panel.getByRole("radio", { name: "HSL" })).toBeChecked();
    for (const [name, v] of [["Tono", "0"], ["Saturación", "100"], ["Luminosidad", "50"]] as const) {
      const f = panel.getByRole("spinbutton", { name });
      await f.fill(v);
      await f.press("Enter");
    }
    expect(await app.state<string>("s => s.fg")).toBe("#ff0000");
    const op = panel.getByRole("spinbutton", { name: "Opacidad" });
    await op.fill("50");
    await op.press("Enter");
    expect(await app.state<string>("s => s.fg")).toBe("#ff000080");
    await panel.getByRole("radio", { name: "RGB" }).click();
    await expect(panel.getByRole("spinbutton", { name: "Rojo" })).toHaveValue("255");
    await expect(panel.getByRole("spinbutton", { name: "Opacidad" })).toHaveValue("50");
    expect(await app.state<string>("s => s.pickerMode")).toBe("rgb");
    // Elegir el de fondo: el mismo selector pasa a editarlo.
    await panel.getByRole("button", { name: /^Color de fondo/ }).click();
    await expect(panel.getByText("Fondo", { exact: true })).toBeVisible();
    await panel.getByLabel("Hex").fill("0000ff");
    await panel.getByLabel("Hex").press("Enter");
    expect(await app.state<string>("s => s.bg")).toBe("#0000ff");
    expect(await app.state<string>("s => s.fg")).toBe("#ff000080");
    expect(await app.axe("S07")).toEqual([]);
  });

  test("F14-H6 Claude dibuja en la pestaña activa y ⌘Z lo deshace", async ({ app, page }) => {
    const r = await page.evaluate(async () => {
      const c = (window as any).__spritefox.claude;
      await c("new_sprite", { width: 8, height: 8 });
      await c("draw", { shape: "line", points: [[0, 0], [7, 0]], color: "#ff0000" });
      return (await c("read_pixels", { width: 8, height: 1 })).text as string;
    });
    expect(JSON.parse(r).rows).toEqual(["aaaaaaaa"]);
    expect(await app.pick(7, 0)).toBe("#ff0000ff");
    await expect(page.getByText("Claude: Dibujado.")).toBeVisible();
    await app.key("Meta+z");
    expect(await app.pick(0, 0)).toBe(CLEAR);
    // Apagado en Ajustes: rechaza las llamadas con un mensaje claro.
    const msg = await page.evaluate(async () => {
      const w = window as any;
      w.__spritefox.useApp.setState({ claudeLive: false });
      try { await w.__spritefox.claude("get_document", {}); return "aceptada"; } catch (e) { return (e as Error).message; }
    });
    expect(msg).toMatch(/desactivada en Ajustes/);
  });

  test("F14-H7 Ajustes enseña cómo conectar Claude en los dos modos", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Meta+,");
    const dlg = page.getByRole("dialog", { name: "Ajustes" });
    await expect(dlg.getByRole("radio", { name: "Con SpriteFox abierto" })).toBeChecked();
    await expect(dlg.getByText(/claude mcp add spritefox -- .+ mcp$/)).toBeVisible();
    await dlg.getByRole("radio", { name: "Con archivos" }).click();
    await expect(dlg.getByText(/claude mcp add spritefox-archivos -- .+ mcp --files$/)).toBeVisible();
    await expect(dlg.getByRole("switch", { name: "Permitir que Claude use esta ventana" })).toBeHidden();
    await expect(dlg.getByRole("button", { name: "Hecho" })).toBeInViewport();
    expect(await app.axe("S27")).toEqual([]);
  });
});
