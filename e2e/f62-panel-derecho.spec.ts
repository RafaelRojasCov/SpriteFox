import { test, expect, type App } from "./fixtures";

/** F62: el panel derecho se ensancha y se estrecha por su borde izquierdo. */

const border = (app: App) => app.page.getByRole("separator", { name: "Ancho del panel derecho" });
const panel = (app: App) => app.page.locator("#side-panel");
const colors = (app: App) => app.page.getByRole("complementary", { name: "Color" });
const canvas = (app: App) => app.page.getByRole("img", { name: /lienzo/i });
const preview = (app: App) => app.page.getByRole("region", { name: "Vista previa" });
const width = async (app: App) => Math.round((await panel(app).boundingBox())!.width);
const saved = (app: App) => app.page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).panelWidth as number);
const bordered = async (app: App) => Promise.all(["valuemin", "valuenow", "valuemax"].map(async (a) => Number(await border(app).getAttribute(`aria-${a}`))));
const set = (app: App, w: number) => app.page.evaluate((panelWidth) => (window as any).__spritefox.useApp.setState({ panelWidth }), w);
/** Revisión del dibujo y rectángulo seleccionado. */
const drawn = (app: App) => app.page.evaluate(() => {
  const s = (window as any).__spritefox.useApp.getState();
  const d = s.docs.find((x: any) => x.id === s.activeId);
  return JSON.stringify([d.meta.revision, [...d.engine.selection_rect()], d.meta.floating ?? null]);
});

/** Agarra el borde y lo lleva a `dx`, sin soltar. */
async function grab(app: App, dx: number, dy = 0) {
  const b = (await border(app).boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + 60];
  await app.page.mouse.move(x, y);
  await app.page.mouse.down();
  await app.page.mouse.move(x + dx, y + dy, { steps: 6 });
}
async function pull(app: App, dx: number, dy = 0) {
  await grab(app, dx, dy);
  await app.page.mouse.up();
  await app.page.waitForTimeout(50);
}

/** Varias paletas: la del sprite, con `own` colores, y tres más. */
const palettes = (app: App, own = 0) => app.page.evaluate((own) => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => "#" + ((i * 2654435) % 0xffffff).toString(16).padStart(6, "0")).join("\n");
  const { useApp } = (window as any).__spritefox;
  const s = useApp.getState();
  const d = s.docs.find((x: any) => x.id === s.activeId);
  if (own) d.engine.palette_load(many(own), JSON.stringify([["Un grupo con un nombre muy largo", 0], ["Ropa", own / 2]]));
  for (const [name, n] of [["Cuatro", 4], ["Una paleta con un nombre larguísimo", 40], ["Grande", 100]] as const) d.engine.palettes_add(name, many(n));
  useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
}, own);
/** Cuántos colores hay en la primera fila de una paleta. */
const perRow = (app: App, n: number) => app.page.evaluate((n) => {
  const tops = [...document.querySelectorAll(`[data-palette="${n}"] [data-color]`)].map((e) => e.getBoundingClientRect().top);
  return tops.filter((t) => t === tops[0]).length;
}, n);

test.describe("F62 Panel derecho ajustable", () => {
  test("F62-H1 se arrastra su borde, el lienzo cede y se recuerda", async ({ app, page }) => {
    await app.newSprite(32, 32);
    expect(await width(app)).toBe(240);
    const before = (await canvas(app).boundingBox())!;
    await pull(app, -120);
    expect(await width(app)).toBe(360);
    const after = (await canvas(app).boundingBox())!;
    expect([Math.round(before.width - after.width), Math.round(after.x - before.x)]).toEqual([120, 0]);
    expect(await saved(app)).toBe(360);
    await pull(app, 60);
    expect(await width(app)).toBe(300);

    const kept = await page.evaluate(() => localStorage.getItem("spritefox.prefs")!);
    await page.addInitScript((p) => localStorage.setItem("spritefox.prefs", p), kept);
    await page.reload();
    await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
    await app.newSprite(16, 16);
    expect(await width(app)).toBe(300);
  });

  test("F62-H2 con el teclado: flechas, Inicio y Fin", async ({ app, page }) => {
    await app.newSprite(32, 32);
    expect(await bordered(app)).toEqual([240, 240, 560]);
    await expect(border(app)).toHaveAttribute("aria-orientation", "vertical");
    await border(app).focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    expect([await width(app), (await bordered(app))[1]]).toEqual([272, 272]);
    await page.keyboard.press("ArrowRight");
    expect(await width(app)).toBe(256);
    await page.keyboard.press("End");
    expect([await width(app), (await bordered(app))[1]]).toEqual([560, 560]);
    await page.keyboard.press("ArrowLeft");
    expect(await width(app)).toBe(560);
    await page.keyboard.press("Home");
    expect([await width(app), (await bordered(app))[1]]).toEqual([240, 240]);
    expect(await saved(app)).toBe(240);
  });

  test("F62-H3 doble clic vuelve al ancho de siempre", async ({ app }) => {
    await app.newSprite(32, 32);
    await pull(app, -200);
    expect(await width(app)).toBe(440);
    await border(app).dblclick();
    expect([await width(app), await saved(app)]).toEqual([240, 240]);
  });

  test("F62-H4 el contenido aprovecha el ancho: más colores por fila y barras más largas", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await palettes(app);
    const ids = (await app.state<number[]>("s => s.docs.find(d => d.id === s.activeId).meta.palettes.map((p) => p.id)"));
    const rows = () => Promise.all([0, ...ids].map((id) => perRow(app, id)));
    const bar = async () => (await colors(app).getByRole("slider", { name: "Tono" }).locator("xpath=ancestor::*[@data-orientation][last()]").boundingBox())!.width;
    expect(await rows()).toEqual([8, 4, 8, 12]);
    const short = await bar();
    await set(app, 320);
    expect(await rows()).toEqual([8, 4, 8, 16]);
    await set(app, 560);
    expect(await rows()).toEqual([16, 4, 16, 24]);
    expect(Math.round((await bar()) - short)).toBe(320);
    // Las flechas saltan de fila con las columnas de ahora.
    const swatch = (i: number) => colors(app).locator(`[data-palette="0"] [data-color="${i}"]`);
    await swatch(3).click();
    await page.keyboard.press("ArrowDown");
    await expect(swatch(19)).toBeFocused();
  });

  test("F62-H5 durante el arrastre y después, se pinta donde se ve", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await app.click(8, 8);
    for (const dx of [-150, -170, 80]) {
      await grab(app, dx);
      // Sin soltar aún: el lienzo no se ve estirado y el píxel sigue en su sitio.
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const [cw, bw] = await canvas(app).evaluate((c) => [(c as HTMLCanvasElement).width, c.getBoundingClientRect().width]);
      expect(Math.abs(cw - bw)).toBeLessThanOrEqual(1);
      expect(await app.screenPixel(8, 8)).toEqual([111, 207, 106, 255]);
      await page.mouse.up();
    }
    expect(await width(app)).toBe(480);
    await app.click(2, 13);
    expect([await app.pick(2, 13), await app.pick(8, 8)]).toEqual(["#6fcf6aff", "#6fcf6aff"]);
  });

  test("F62-H6 la vista previa, flotando o anclada, sigue en su sitio", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await page.getByRole("button", { name: /^Vista previa \(/ }).click();
    await page.evaluate(() => { const { useApp } = (window as any).__spritefox; useApp.setState({ preview: { ...useApp.getState().preview, w: 400, x: 4000 } }); });
    await pull(app, -320);
    await expect.poll(async () => {
      const [p, c] = [(await preview(app).boundingBox())!, (await canvas(app).boundingBox())!];
      return p.x >= c.x - 1 && p.x + p.width <= c.x + c.width + 1;
    }).toBe(true);
    await preview(app).getByRole("button", { name: "Anclar la vista previa" }).click();
    const [p, side] = [(await preview(app).boundingBox())!, (await panel(app).boundingBox())!];
    expect([p.x, p.width]).toEqual([side.x, side.width]);
  });

  test("F62-E1 al encoger la ventana, cede; al agrandarla, recupera el ancho elegido", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await pull(app, -320);
    expect(await width(app)).toBe(560);
    await page.setViewportSize({ width: 960, height: 640 });
    await expect.poll(() => width(app)).toBe(356);
    await expect.poll(() => bordered(app)).toEqual([240, 356, 356]);
    expect((await canvas(app).boundingBox())!.width).toBeGreaterThan(500);
    expect(await saved(app)).toBe(560);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(() => width(app)).toBe(560);
    // Con la ventana pequeña, se parte del ancho que se ve.
    await page.setViewportSize({ width: 960, height: 640 });
    await expect.poll(() => width(app)).toBe(356);
    await pull(app, 40);
    expect([await width(app), await saved(app)]).toEqual([316, 316]);
  });

  test("F62-E2 arrastrar el borde no dibuja ni suelta la selección", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await app.drag([3, 3], [9, 3]);
    await app.key("Meta+a");
    const was = await drawn(app);
    await pull(app, -300, 200);
    expect(await drawn(app)).toBe(was);
    await border(app).focus();
    for (const k of ["ArrowLeft", "ArrowUp", "ArrowDown", "ArrowRight", "Home", "End"]) await page.keyboard.press(k);
    expect(await drawn(app)).toBe(was);
    // Tras arrastrarlo con el ratón, las flechas siguen siendo del dibujo.
    await border(app).blur();
    await pull(app, 100);
    await expect(border(app)).not.toBeFocused();
    const w = await width(app);
    await app.key("ArrowRight");
    expect(await width(app)).toBe(w);
    expect(await drawn(app)).not.toBe(was);
  });

  for (const [w, view] of [[240, 1440], [300, 1440], [343, 1440], [344, 1440], [560, 1440], [560, 960]] as const) {
    test(`F62-E3-${w}-${view} nada se corta ni se sale`, async ({ app, page }) => {
      await app.newSprite(32, 32);
      await palettes(app, 256);
      await page.getByRole("button", { name: /^Vista previa \(/ }).click();
      await preview(app).getByRole("button", { name: "Anclar la vista previa" }).click();
      await page.setViewportSize({ width: view, height: view === 960 ? 640 : 900 });
      await set(app, w);
      await page.waitForTimeout(100);
      const out = await page.evaluate(() => {
        const root = document.getElementById("side-panel")!;
        const box = root.getBoundingClientRect();
        return [...root.querySelectorAll<HTMLElement>("button, input, canvas, h2, [role=group], [role=slider]")].flatMap((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 1 && (r.left < box.left || r.right > box.right + 0.5) ? [el.ariaLabel ?? el.textContent] : [];
        });
      });
      expect(out).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      // El nombre de la paleta, entero.
      const title = colors(app).getByText("Paleta · 256");
      expect(await title.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    });
  }

  test("F62-N1 no se pasa de los extremos, y solo con el botón principal", async ({ app, page }) => {
    await app.newSprite(32, 32);
    await pull(app, 150);
    expect(await width(app)).toBe(240);
    await pull(app, -1000);
    expect(await width(app)).toBe(560);
    const b = (await border(app).boundingBox())!;
    await page.mouse.move(b.x + 4, b.y + 60);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(b.x + 104, b.y + 60, { steps: 4 });
    await page.mouse.up({ button: "right" });
    expect(await width(app)).toBe(560);
  });

  for (const theme of ["dark", "light"] as const) {
    test(`F62-A1-${theme} accesible, estrecho y ancho`, async ({ app, page }) => {
      await page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
      await app.newSprite(32, 32);
      await palettes(app);
      expect(await app.axe("panel estrecho")).toEqual([]);
      await set(app, 560);
      await border(app).focus();
      expect(await app.axe("panel ancho")).toEqual([]);
    });
  }
});
