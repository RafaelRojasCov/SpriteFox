import { test, expect } from "./fixtures";

test.describe("F13 Personalizar", () => {
  test("F13-H1 tema claro desde Ajustes y persiste al recargar", async ({ app, page }) => {
    await app.key("Meta+,");
    const dlg = page.getByRole("dialog", { name: "Ajustes" });
    expect(await app.axe("S27")).toEqual([]);
    await dlg.getByRole("radio", { name: "Clara" }).click();
    await dlg.getByRole("button", { name: "Hecho" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const prefs = await page.evaluate(() => localStorage.getItem("spritefox.prefs"));
    expect(prefs).toContain("light");
  });

  test("F13-E1 lista de atajos con búsqueda (S28)", async ({ app, page }) => {
    await app.key("Alt+Shift+Meta+k");
    const dlg = page.getByRole("dialog");
    await expect(dlg).toBeVisible();
    expect(await app.axe("S28")).toEqual([]);
    await dlg.getByRole("searchbox").or(dlg.getByRole("textbox")).first().fill("cebolla");
    await expect(dlg.getByText("Papel cebolla", { exact: true })).toBeVisible();
    await expect(dlg.getByText("Lápiz", { exact: true })).toBeHidden();
  });

  test("F13-H3 cambiar un atajo: funciona, se enseña y se recuerda", async ({ app, page }) => {
    await app.openSample();
    await app.key("Alt+Shift+Meta+k");
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("textbox", { name: "Buscar" }).fill("lápiz");
    await dlg.getByRole("button", { name: "Lápiz: B. Cambiar" }).click();
    await expect(dlg.getByText("Pulsa las teclas…")).toBeVisible();
    await page.keyboard.press("Shift+Meta+p");
    await expect(dlg.getByRole("button", { name: "Lápiz: ⇧⌘P. Cambiar" })).toBeFocused();
    expect(await app.axe("S28")).toEqual([]);
    await dlg.getByRole("button", { name: "Hecho" }).click();
    await app.key("e");
    await app.key("b");
    expect(await app.state("s => s.tool")).toBe("eraser");
    await app.key("Shift+Meta+p");
    expect(await app.state("s => s.tool")).toBe("pencil");
    await expect(page.getByRole("button", { name: "Lápiz (⇧⌘P)" })).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).keymap)).toEqual({ "tool.pencil": "shift+mod+p" });
  });

  test("F13-E10 un atajo ocupado: avisa, y se puede quitar al otro", async ({ app, page }) => {
    await app.openSample();
    await app.key("Alt+Shift+Meta+k");
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("textbox", { name: "Buscar" }).fill("frame");
    const empty = () => dlg.getByRole("button", { name: /^Copiar frame .*Cambiar$/ });
    await empty().click();
    await page.keyboard.press("Alt+n");
    await expect(dlg.getByRole("alert")).toContainText("⌥N ya es de «Nuevo frame»");
    expect(await app.axe("S28 ocupado")).toEqual([]);
    await dlg.getByRole("alert").getByRole("button", { name: "Cancelar" }).click();
    await expect(empty()).toHaveText("Sin atajo");
    await empty().click();
    await page.keyboard.press("Alt+n");
    await page.keyboard.press("Enter"); // «Usarlo aquí» tiene el foco
    await expect(empty()).toHaveText("⌥N");
    await expect(dlg.getByRole("button", { name: /^Nuevo frame: sin atajo/ })).toBeVisible();
    await dlg.getByRole("button", { name: "Hecho" }).click();
    const n = (await app.meta()).frames.length;
    await app.key("Alt+n");
    expect((await app.meta()).frames.length).toBe(n);
    expect(await app.state<string>("s => s.status")).toContain("Copiado");
  });

  test("F13-E11 quitar, recuperar y restablecer atajos", async ({ app, page }) => {
    await app.openSample();
    await app.key("Alt+Shift+Meta+k");
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("textbox", { name: "Buscar" }).fill("cebolla");
    await dlg.getByRole("button", { name: "Quitar el atajo de Papel cebolla" }).click();
    await expect(dlg.getByRole("button", { name: "Papel cebolla: sin atajo. Cambiar" })).toBeVisible();
    await dlg.getByRole("button", { name: "Volver a F3 en Papel cebolla" }).click();
    expect(await app.state("s => s.keymap")).toEqual({});
    await dlg.getByRole("button", { name: "Papel cebolla: F3. Cambiar" }).click();
    await page.keyboard.press("F9");
    await dlg.getByRole("button", { name: "Restablecer todos" }).click();
    expect(await app.state("s => s.keymap")).toEqual({});
    await dlg.getByRole("button", { name: "Deshacer" }).click();
    expect(await app.state("s => s.keymap")).toEqual({ "view.onion": "f9" });
    // Se encuentra por el atajo.
    await dlg.getByRole("textbox", { name: "Buscar" }).fill("f9");
    await expect(dlg.getByRole("listitem")).toHaveCount(1);
  });

  test("F13-N1 atajos que no se pueden usar, y Esc cancela sin cerrar", async ({ app, page }) => {
    await app.openSample();
    await app.key("Alt+Shift+Meta+k");
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("textbox", { name: "Buscar" }).fill("lápiz");
    const key = dlg.getByRole("button", { name: /^Lápiz: B/ });
    await key.click();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeVisible();
    await expect(key).toHaveText("B");
    for (const k of ["Meta+c", "Space", "ArrowLeft"]) {
      await key.click();
      await page.keyboard.press(k);
      await expect(dlg.getByRole("alert")).toContainText("no se puede usar");
    }
    // Solo modificadores: sigue esperando.
    await key.click();
    await page.keyboard.press("Shift");
    await expect(dlg.getByText("Pulsa las teclas…")).toBeVisible();
    expect(await app.state("s => s.keymap")).toEqual({});
    await dlg.getByRole("textbox", { name: "Buscar" }).fill("copiar");
    await expect(dlg.getByRole("button", { name: /^Copiar: / })).toHaveCount(0);
  });

  test("F13-E2 paleta de comandos ejecuta con Intro (S32)", async ({ app, page }) => {
    await app.openSample();
    await app.key("Meta+k");
    await page.keyboard.type("girar 180");
    expect(await app.axe("S32")).toEqual([]);
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await app.meta()).undo_label).toBe("girar 180°");
  });

  test("F13-E3 paleta de comandos sin resultados", async ({ app, page }) => {
    await app.openSample();
    await app.key("Meta+k");
    await page.keyboard.type("zzzz");
    await expect(page.getByText(/Ningún comando|Sin resultados/i)).toBeVisible();
  });

  test("F13-E4 damero configurable: tamaño y colores, y se recuerda", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const before = await app.screenPixel(1, 1);
    expect(before[0]).toBeLessThan(120); // tema oscuro: damero oscuro
    await app.key("Meta+,");
    const dlg = page.getByRole("dialog", { name: "Ajustes" });
    await dlg.getByRole("radio", { name: "Grande" }).click();
    await dlg.getByRole("combobox", { name: "Colores" }).click();
    await page.getByRole("option", { name: "Grises claros" }).click();
    expect(await app.axe("S27")).toEqual([]);
    await dlg.getByRole("button", { name: "Hecho" }).click();
    await page.waitForTimeout(100);
    const after = await app.screenPixel(1, 1);
    expect(after[0]).toBeGreaterThan(190);
    const prefs = JSON.parse((await page.evaluate(() => localStorage.getItem("spritefox.prefs")))!);
    expect(prefs.checker).toMatchObject({ size: "large", colors: "light" });
  });

  test("F13-E5 tamaño de la interfaz se guarda en Ajustes", async ({ app, page }) => {
    await app.key("Meta+,");
    const dlg = page.getByRole("dialog", { name: "Ajustes" });
    await dlg.getByRole("radio", { name: "125 %" }).click();
    await expect(dlg.getByText(/usa su propio zoom/)).toBeVisible();
    const prefs = JSON.parse((await page.evaluate(() => localStorage.getItem("spritefox.prefs")))!);
    expect(prefs.uiScale).toBe(1.25);
    await dlg.getByRole("radio", { name: "100 %" }).click();
  });

  test("F13-E9 en la ventana más pequeña, todas las herramientas se ven", async ({ app, page }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await app.newSprite(16, 16);
    const nav = page.getByRole("navigation", { name: "Herramientas" });
    const box = (await nav.boundingBox())!;
    for (const b of await nav.getByRole("button").all()) {
      const r = (await b.boundingBox())!;
      expect(r.y + r.height).toBeLessThanOrEqual(box.y + box.height);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(async () => (await nav.boundingBox())!.width).toBeLessThan(box.width);
  });
});
