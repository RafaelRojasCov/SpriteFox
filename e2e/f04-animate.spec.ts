import { test, expect, FG } from "./fixtures";

test.describe("F04 Animar", () => {
  test("F04-H1 ⌥N, dibujar, F3, P, ↩", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Alt+n");
    let m = await app.meta();
    expect(m.frames).toHaveLength(2);
    expect((await app.doc()).frame).toBe(1);
    expect(await app.pick(1, 1)).toBe(FG); // copia del frame anterior
    await app.click(5, 5);
    expect(await app.pick(5, 5, 0)).toBe("#00000000"); // el frame 1 no cambia
    await app.key("F3");
    expect(await app.state<boolean>("s => s.onion")).toBe(true);
    await app.key("p");
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Duración").fill("250");
    await dlg.getByLabel("Duración").press("Enter");
    m = await app.meta();
    expect(m.frames[1].duration_ms).toBe(250);
    await page.getByRole("img", { name: /lienzo/i }).focus();
    await app.key("Enter");
    expect(await app.state<boolean>("s => s.playing")).toBe(true);
    const seen = new Set<number>();
    for (let i = 0; i < 12; i++) { seen.add((await app.doc()).frame); await page.waitForTimeout(60); }
    expect(seen.size).toBe(2);
    await app.key("Enter");
    expect(await app.state<boolean>("s => s.playing")).toBe(false);
  });

  test("F04-E1 frame vacío (⌥⇧N) no copia", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Alt+Shift+n");
    expect(await app.pick(1, 1)).toBe("#00000000");
  });

  test("F04-E2 capas continuas vinculan el cel del frame nuevo", async ({ app }) => {
    await app.openSample();
    await app.key("End");
    await app.key("Alt+n");
    const linked = await app.state<boolean>("s => { const d = s.docs.find(d => d.id === s.activeId); return d.meta.cels.some(c => c.frame === 4 && c.linked); }");
    expect(linked).toBe(true);
  });

  test("F04-E3 etiqueta con rango (⇧F2), y reproducir solo la etiqueta", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Alt+n");
    await app.key("Alt+n");
    await app.key("Alt+n");
    await app.key("Shift+F2");
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Nombre").fill("Correr");
    await dlg.getByLabel("Desde el frame").fill("2");
    await dlg.getByLabel("Hasta el frame").fill("3");
    expect(await app.axe("S17")).toEqual([]);
    await dlg.getByRole("button", { name: /Crear|Aplicar/ }).click();
    expect((await app.meta()).tags[0]).toMatchObject({ name: "Correr", from: 1, to: 2 });
    await page.getByRole("button", { name: "Frame anterior" }).click(); // frame 3 (dentro)
    await page.getByRole("img", { name: /lienzo/i }).focus();
    await app.key("Enter");
    const seen = new Set<number>();
    for (let i = 0; i < 15; i++) { seen.add((await app.doc()).frame); await page.waitForTimeout(40); }
    await app.key("Enter");
    expect([...seen].sort()).toEqual([1, 2]);
  });

  test("F04-E4 navegación de frames con , . Inicio Fin y vuelta al final", async ({ app }) => {
    await app.openSample();
    await app.key("End");
    expect((await app.doc()).frame).toBe(3);
    await app.key(".");
    expect((await app.doc()).frame).toBe(0);
    await app.key(",");
    expect((await app.doc()).frame).toBe(3);
    await app.key("Home");
    expect((await app.doc()).frame).toBe(0);
  });

  test("F04-E5 borrar frame y deshacer", async ({ app }) => {
    await app.openSample();
    await app.key("Alt+Backspace");
    expect((await app.meta()).frames).toHaveLength(3);
    await app.key("Meta+z");
    expect((await app.meta()).frames).toHaveLength(4);
  });

  test("F04-E6 duración fuera de rango no se acepta", async ({ app, page }) => {
    await app.openSample();
    await app.key("p");
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Duración").fill("0");
    await dlg.getByLabel("Duración").press("Enter");
    await expect(dlg.getByText(/entre 1 y 65535/)).toBeVisible();
    expect((await app.meta()).frames[0].duration_ms).toBe(160);
  });

  /* ───────────── Timeline completa ───────────── */

  /** Sprite de 8×8 con 4 frames; en cada uno, un píxel en (f, 0). */
  async function fourFrames(app: import("./fixtures").App) {
    await app.newSprite(8, 8);
    await app.click(0, 0);
    for (let f = 1; f < 4; f++) {
      await app.key("Alt+Shift+n"); // frame vacío
      await app.click(f, 0);
    }
  }
  /** Frame donde está el píxel de cada frame original: [frame que tiene (0,0), (1,0), …]. */
  async function order(app: import("./fixtures").App) {
    const out: number[] = [];
    for (let f = 0; f < 4; f++) {
      for (let x = 0; x < 4; x++) if ((await app.pick(x, 0, f)) === FG) out.push(x);
    }
    return out;
  }
  const frameBtn = (page: import("@playwright/test").Page, n: number) => page.getByRole("toolbar", { name: "Frames" }).getByRole("button", { name: new RegExp(`^Frame ${n},`) });

  test("F04-E7 ⇧ + clic elige frames y arrastrarlos los mueve en un solo paso", async ({ app, page }) => {
    await fourFrames(app);
    expect(await order(app)).toEqual([0, 1, 2, 3]);
    await frameBtn(page, 2).click();
    await frameBtn(page, 3).click({ modifiers: ["Shift"] });
    expect((await app.doc()).range).toEqual([1, 2]);
    await expect(frameBtn(page, 2)).toHaveAttribute("aria-pressed", "true");
    // Arrastrar el frame 2 (y con él el 3) detrás del 4.
    const a = (await frameBtn(page, 2).boundingBox())!;
    const b = (await frameBtn(page, 4).boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, a.y + a.height / 2, { steps: 6 });
    await page.mouse.move(b.x + b.width + 2, a.y + a.height / 2, { steps: 4 });
    await page.mouse.up();
    expect(await order(app)).toEqual([0, 3, 1, 2]);
    const d = await app.doc();
    expect(d.range).toEqual([2, 3]);
    expect((await app.meta()).undo_label).toBe("mover frames");
    await app.key("ControlOrMeta+z");
    expect(await order(app)).toEqual([0, 1, 2, 3]);
  });

  test("F04-E8 duración para varios frames y borrar varios a la vez", async ({ app, page }) => {
    await fourFrames(app);
    await frameBtn(page, 2).click();
    await frameBtn(page, 4).click({ modifiers: ["Shift"] });
    await app.key("p");
    const dlg = page.getByRole("dialog", { name: "Frames 2 a 4" });
    await expect(dlg).toBeVisible();
    await dlg.getByLabel("Duración").fill("40");
    await dlg.getByLabel("Duración").press("Enter");
    expect((await app.meta()).frames.map((f) => f.duration_ms)).toEqual([100, 40, 40, 40]);
    // Menú contextual: mover y borrar los elegidos.
    await frameBtn(page, 3).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Borrar 3 frames" }).click();
    expect((await app.meta()).frames).toHaveLength(1);
    expect((await app.meta()).undo_label).toBe("borrar frames");
  });

  test("F04-E9 editar etiqueta: dirección, repeticiones, color y borrar", async ({ app, page }) => {
    await fourFrames(app);
    await frameBtn(page, 1).click();
    await frameBtn(page, 3).click({ modifiers: ["Shift"] });
    await app.key("Shift+F2");
    const nueva = page.getByRole("dialog", { name: "Nueva etiqueta" });
    await expect(nueva.getByLabel("Hasta el frame")).toHaveValue("3");
    await nueva.getByLabel("Nombre").fill("Saltar");
    await nueva.getByRole("button", { name: "Crear" }).click();
    await page.getByRole("button", { name: /^Etiqueta Saltar/ }).click();
    const dlg = page.getByRole("dialog", { name: "Propiedades de etiqueta" });
    await dlg.getByRole("combobox", { name: "Dirección" }).click();
    await page.getByRole("option", { name: "Ida y vuelta" }).click();
    await dlg.getByLabel("Repeticiones").fill("1");
    await dlg.getByRole("radio", { name: "Azul" }).click();
    expect(await app.axe("S17")).toEqual([]);
    await dlg.getByRole("button", { name: "Aplicar" }).click();
    const t = (await app.meta()).tags[0];
    expect([t.name, t.from, t.to, t.direction, t.repeat, t.color]).toEqual(["Saltar", 0, 2, "ping_pong", 1, "#71a1d0ff"]);
    // Una vuelta de ida y vuelta (1 2 3 2) y se para sola.
    await app.setDurations(30);
    await setFrameTo(page, 0);
    await page.getByRole("button", { name: "Reproducir" }).click();
    await expect.poll(() => app.state<boolean>("s => s.playing"), { timeout: 3000 }).toBe(false);
    // Borrar desde el menú contextual de la etiqueta.
    await page.getByRole("button", { name: /^Etiqueta Saltar/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Borrar etiqueta" }).click();
    expect((await app.meta()).tags).toHaveLength(0);
  });

  test("F04-E10 arrastrar una capa la reordena; deshacer en un paso", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+n");
    await app.key("Shift+n");
    const names = async () => (await app.meta()).layers.map((l) => l.name).reverse(); // arriba primero
    expect(await names()).toEqual(["Capa 3", "Capa 2", "Capa 1"]);
    const row = (n: string) => page.getByRole("listitem").filter({ has: page.getByText(n, { exact: true }) });
    const a = (await row("Capa 1").boundingBox())!;
    const b = (await row("Capa 3").boundingBox())!;
    await page.mouse.move(a.x + 120, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 120, b.y + 10, { steps: 6 });
    await page.mouse.move(a.x + 120, b.y + 2, { steps: 3 });
    await page.mouse.up();
    expect(await names()).toEqual(["Capa 1", "Capa 3", "Capa 2"]);
    expect((await app.meta()).undo_label).toBe("mover capa");
    await app.key("ControlOrMeta+z");
    expect(await names()).toEqual(["Capa 3", "Capa 2", "Capa 1"]);
  });

  test("F04-E11 ajustes del papel cebolla: más frames y tinte", async ({ app, page }) => {
    await fourFrames(app);
    await page.getByRole("button", { name: "Ajustes del papel cebolla" }).click();
    const pop = page.getByRole("dialog", { name: "Papel cebolla" });
    await pop.getByLabel("Frames antes").fill("3");
    await pop.getByLabel("Frames antes").press("Enter");
    await pop.getByRole("switch", { name: /Teñir/ }).click();
    expect(await app.axe("S18")).toEqual([]);
    await page.keyboard.press("Escape");
    expect(await app.state("s => [s.onion, s.onionPrev, s.onionTint]")).toEqual([true, 3, true]);
    // En el frame 4 se ve, teñido de rojo, el píxel del frame 1 en (0, 0).
    await setFrameTo(page, 3);
    await page.waitForTimeout(150);
    const rgba = await app.screenPixel(0, 0);
    expect(rgba[0], "más rojo que verde").toBeGreaterThan(rgba[1]);
    // Las preferencias se recuerdan.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).onionPrev)).toBe(3);
  });

  test("F04-K2 teclado: ⇧F10 en un frame y moverlo a la derecha", async ({ app, page }) => {
    await fourFrames(app);
    await frameBtn(page, 1).focus();
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menuitem", { name: "Mover a la derecha" }).click();
    expect(await order(app)).toEqual([1, 0, 2, 3]);
    expect((await app.doc()).frame).toBe(1);
  });

  test("F04-E12 duplicar, vincular y desvincular cels", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    const cmd = async (text: string) => {
      await app.key("Meta+k");
      await page.keyboard.type(text);
      await page.keyboard.press("Enter");
    };
    await cmd("duplicar el cel");
    let m = await app.meta();
    expect(m.frames).toHaveLength(2);
    expect(await app.pick(1, 1, 1)).toBe(FG);
    expect(m.cels.find((c: any) => c.frame === 1).linked).toBe(false);
    await frameBtn(page, 1).click();
    await frameBtn(page, 2).click({ modifiers: ["Shift"] });
    await cmd("vincular los cels");
    m = await app.meta();
    expect(m.cels.find((c: any) => c.frame === 1).linked).toBe(true);
    // Pintar en uno se ve en el otro.
    await app.click(3, 3);
    expect(await app.pick(3, 3, 1)).toBe(FG);
    await frameBtn(page, 2).click();
    await cmd("desvincular el cel");
    m = await app.meta();
    expect(m.cels.find((c: any) => c.frame === 1).linked).toBe(false);
  });
});

async function setFrameTo(page: import("@playwright/test").Page, f: number) {
  await page.evaluate((x) => {
    const w = window as any;
    const s = w.__spritefox.useApp.getState();
    w.__spritefox.useApp.setState({ docs: s.docs.map((d: any) => (d.id === s.activeId ? { ...d, frame: x, range: null } : d)) });
  }, f);
}
