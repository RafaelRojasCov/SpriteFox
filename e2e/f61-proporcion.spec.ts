import { test, expect, type App } from "./fixtures";

/** F61: enlazar ancho y alto en «Nuevo sprite» (S02). */

const dialog = (app: App) => app.page.getByRole("dialog", { name: "Nuevo sprite" });
const link = (app: App) => dialog(app).getByRole("button", { name: "Mantener la proporción" });
const field = (app: App, name: "Ancho" | "Alto") => dialog(app).getByRole("spinbutton", { name });
const create = (app: App) => dialog(app).getByRole("button", { name: "Crear" });

async function open(app: App) {
  await app.key("Meta+n");
  await expect(dialog(app)).toBeVisible();
}
/** Escribe y sale del campo, como con el tabulador. */
async function type(app: App, name: "Ancho" | "Alto", value: string | number) {
  await field(app, name).fill(String(value));
  await field(app, name).press("Tab");
}
async function size(app: App, w: string | number, h: string | number) {
  await expect(field(app, "Ancho")).toHaveValue(String(w));
  await expect(field(app, "Alto")).toHaveValue(String(h));
}
/** Abre el diálogo con ese tamaño y lo enlaza. */
async function linked(app: App, w: number, h: number) {
  await open(app);
  await type(app, "Ancho", w);
  await type(app, "Alto", h);
  await link(app).click();
  await expect(link(app)).toHaveAttribute("aria-pressed", "true");
}

test.describe("F61 Enlazar ancho y alto", () => {
  test("F61-H1 apagado al principio: cada medida va por su lado", async ({ app }) => {
    await open(app);
    await expect(link(app)).toHaveAttribute("aria-pressed", "false");
    await type(app, "Ancho", 48);
    await size(app, 48, 32);
    await field(app, "Alto").press("ArrowUp");
    await size(app, 48, 33);
  });

  test("F61-H2 enlazado, cambiar una medida cambia la otra con la proporción que había", async ({ app }) => {
    await linked(app, 48, 32);
    await size(app, 48, 32);
    await type(app, "Ancho", 96);
    await size(app, 96, 64);
    await type(app, "Alto", 16);
    await size(app, 24, 16);
    await field(app, "Alto").press("ArrowUp");
    await size(app, 26, 17);
    await field(app, "Alto").press("Shift+ArrowUp");
    await size(app, 41, 27);
    // Intro crea con lo recién escrito, en los dos lados.
    await field(app, "Ancho").fill("30");
    await field(app, "Ancho").press("Enter");
    await expect(dialog(app)).toBeHidden();
    const { width, height } = await app.meta();
    expect([width, height]).toEqual([30, 20]);
  });

  test("F61-H3 los redondeos no deforman la proporción", async ({ app }) => {
    await linked(app, 100, 33);
    await type(app, "Alto", 1);
    await size(app, 3, 1);
    for (let i = 0; i < 4; i++) await field(app, "Ancho").press("ArrowDown");
    await size(app, 1, 1);
    for (const v of [7, 13, 5, 50]) await type(app, "Ancho", v);
    await type(app, "Ancho", 100);
    await size(app, 100, 33);
  });

  test("F61-H4 se recuerda: al volver a abrirlo y al recargar", async ({ app, page }) => {
    await linked(app, 32, 16);
    await app.key("Escape");
    await expect(dialog(app)).toBeHidden();
    await open(app);
    await expect(link(app)).toHaveAttribute("aria-pressed", "true");
    // Empieza en 32×32: esa es ahora la proporción.
    await type(app, "Ancho", 64);
    await size(app, 64, 64);
    const prefs = (await page.evaluate(() => localStorage.getItem("spritefox.prefs")))!;
    await page.addInitScript((p) => localStorage.setItem("spritefox.prefs", p), prefs);
    await page.reload();
    await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
    await open(app);
    await expect(link(app)).toHaveAttribute("aria-pressed", "true");
    await link(app).click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).linkSize)).toBe(false);
  });

  test("F61-H5 con el teclado: entre los dos campos, y no envía el formulario", async ({ app, page, browserName }) => {
    // En macOS, sin «Navegación con teclado», ⌥Tab es el que pasa por los botones.
    const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
    await open(app);
    await field(app, "Ancho").fill("64");
    await field(app, "Ancho").press(tab);
    await expect(link(app)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(link(app)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Enter");
    await expect(link(app)).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Enter");
    await expect(dialog(app)).toBeVisible();
    await page.keyboard.press(tab);
    await expect(field(app, "Alto")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await size(app, 66, 33);
  });

  test("F61-H6 arrastrando la etiqueta también", async ({ app, page }) => {
    await linked(app, 32, 64);
    const box = (await dialog(app).getByText("Ancho", { exact: true }).boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(box.x + 37, box.y + 5, { steps: 4 });
    await page.mouse.up();
    await size(app, 40, 80);
  });

  test("F61-E1 ninguna medida pasa de 4096 ni baja de 1", async ({ app }) => {
    await linked(app, 16, 64);
    await type(app, "Ancho", 2000);
    await size(app, 1024, 4096);
    await field(app, "Ancho").press("ArrowUp");
    await size(app, 1024, 4096);
    await field(app, "Alto").press("ArrowUp");
    await size(app, 1024, 4096);
    await type(app, "Alto", 1);
    await size(app, 1, 1);
    await type(app, "Alto", 64);
    await size(app, 16, 64);
    await expect(create(app)).toBeEnabled();
  });

  test("F61-E2 apagarlo suelta las medidas; encenderlo toma la proporción nueva", async ({ app }) => {
    await linked(app, 48, 32);
    await link(app).click();
    await type(app, "Alto", 12);
    await size(app, 48, 12);
    await link(app).click();
    await type(app, "Ancho", 16);
    await size(app, 16, 4);
  });

  test("F61-N1 una medida no válida no toca la otra, y se arregla al cambiar la otra", async ({ app }) => {
    await linked(app, 48, 32);
    for (const bad of ["0", "99999", "hola", ""]) {
      await type(app, "Ancho", bad);
      await size(app, bad, 32);
      await expect(dialog(app).getByRole("alert")).toBeVisible();
      await expect(create(app)).toBeDisabled();
    }
    await type(app, "Alto", 64);
    await size(app, 96, 64);
    await expect(dialog(app).getByRole("alert")).toHaveCount(0);
    await expect(create(app)).toBeEnabled();
    // A medio escribir, la otra espera.
    await field(app, "Ancho").fill("9");
    await expect(field(app, "Alto")).toHaveValue("64");
  });

  for (const theme of ["dark", "light"] as const) {
    test(`F61-A1-${theme} accesible y alineado con los campos`, async ({ app, page }) => {
      await page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
      await open(app);
      const middle = async (l: ReturnType<typeof link>) => { const b = (await l.boundingBox())!; return b.y + b.height / 2; };
      for (const on of [false, true]) {
        if (on) await link(app).click();
        await expect(link(app)).toHaveAttribute("aria-pressed", String(on));
        expect(await app.axe(`S02 ${on ? "enlazado" : "sin enlazar"}`)).toEqual([]);
        expect(Math.abs(await middle(link(app)) - await middle(field(app, "Ancho")))).toBeLessThanOrEqual(1);
      }
      // Un aviso debajo de un campo no lo mueve.
      await type(app, "Ancho", "0");
      expect(Math.abs(await middle(link(app)) - await middle(field(app, "Ancho")))).toBeLessThanOrEqual(1);
      const [a, l, b] = [(await field(app, "Ancho").boundingBox())!, (await link(app).boundingBox())!, (await field(app, "Alto").boundingBox())!];
      expect(a.x + a.width).toBeLessThanOrEqual(l.x);
      expect(l.x + l.width).toBeLessThanOrEqual(b.x);
    });
  }
});
