import type { Page } from "@playwright/test";
import { test, expect, type App } from "./fixtures";
import { HOME, menu, native, set, writes } from "./native";
import { png } from "./png";

const DOCS = `${HOME}/Documents`;
const PICTURE = [...png(4, 4, () => [255, 0, 0, 255])];
/** Documentos, con de todo: lo que se abre y lo que no. */
const INSIDE = ["Juego 10/", "Juego 2/", "a.png", "b.png", "c.png", "colores.hex", "héroe.png", "notas.txt", "sin extensión"];
const NAMES = ["a.png", "b.png", "c.png", "héroe.png", "sin extensión"];

const dialog = (page: Page) => page.getByRole("dialog", { name: /^(Abrir|Elegir)/ });
const list = (page: Page, folder: string) => dialog(page).getByRole("group", { name: `Contenido de ${folder}` });
const rows = (page: Page) => dialog(page).getByRole("group", { name: /^Contenido/ }).getByRole("button").allTextContents();
const file = (page: Page, name: string) => dialog(page).getByRole("button", { name: `Archivo ${name}`, exact: true });
const openButton = (page: Page) => dialog(page).getByRole("button", { name: "Abrir", exact: true });
const search = (page: Page) => dialog(page).getByLabel("Buscar en esta carpeta");
const docs = (app: App) => app.state<string[]>("s => s.docs.map(d => d.name)");
const picked = (page: Page) => dialog(page).getByRole("button", { pressed: true }).allTextContents();

test.describe("F56 Abrir, en la app", () => {
  test.beforeEach(async ({ page }) => {
    await native(page);
    await page.addInitScript(({ dir, inside, names, picture }) => {
      const n = (window as any).__native;
      n.tree[dir] = inside;
      for (const x of names) n.bytes[`${dir}/${x}`] = picture;
      n.texts = { [`${dir}/colores.hex`]: "ff0000\n00ff00\n", [`${dir}/notas.txt`]: "hola" };
    }, { dir: DOCS, inside: INSIDE, names: NAMES, picture: PICTURE });
  });

  async function openIt(app: App) {
    await menu(app, "file.open");
    await expect(search(app.page)).toBeFocused();
    await expect(list(app.page, "Documentos")).toBeVisible();
  }

  test("F56-H1 elegir uno y abrirlo", async ({ app, page }) => {
    await openIt(app);
    const dlg = dialog(page);
    await expect(dlg).toHaveAccessibleName("Abrir");
    expect(await rows(page)).toEqual(["Juego 2", "Juego 10", "a.png", "b.png", "c.png", "héroe.png"]);
    await expect(dlg.getByRole("button", { name: "Nueva carpeta" })).toHaveCount(0);
    await expect(openButton(page)).toBeDisabled();
    expect(await app.axe("Abrir")).toEqual([]);
    await file(page, "héroe.png").click();
    expect(await picked(page)).toEqual(["héroe.png"]);
    expect(await app.axe("Abrir, con uno elegido")).toEqual([]);
    await openButton(page).click();
    await expect(dlg).toBeHidden();
    await expect.poll(() => docs(app)).toEqual(["héroe.png"]);
    expect(await app.pick(1, 1)).toBe("#ff0000ff");
    expect(await writes(app)).toEqual([]);
  });

  test("F56-H2 doble clic abre, y el de una carpeta no abre lo que sale debajo", async ({ app, page }) => {
    await page.evaluate(({ dir }) => ((window as any).__native.tree[dir] = ["x.png", "y.png"]), { dir: `${DOCS}/Juego 2` });
    await openIt(app);
    const dlg = dialog(page);
    await dlg.getByRole("button", { name: "Carpeta Juego 2" }).dblclick();
    await expect(list(page, "Juego 2")).toBeVisible();
    await page.waitForTimeout(150);
    await expect(dlg).toBeVisible();
    expect(await picked(page)).toEqual([]);
    await dlg.getByRole("button", { name: "Carpeta superior" }).click();
    await file(page, "b.png").dblclick();
    await expect(dlg).toBeHidden();
    await expect.poll(() => docs(app)).toEqual(["b.png"]);
  });

  test("F56-H3 varios: ⌘ + clic, ⇧ + clic y ⌘A", async ({ app, page }) => {
    await openIt(app);
    await file(page, "a.png").click();
    await file(page, "héroe.png").click({ modifiers: ["Meta"] });
    expect(await picked(page)).toEqual(["a.png", "héroe.png"]);
    await expect(dialog(page).getByText("2 archivos elegidos")).toBeVisible();
    await file(page, "a.png").click({ modifiers: ["Meta"] });
    expect(await picked(page)).toEqual(["héroe.png"]);
    await file(page, "a.png").click();
    await file(page, "c.png").click({ modifiers: ["Shift"] });
    expect(await picked(page)).toEqual(["a.png", "b.png", "c.png"]);
    await file(page, "c.png").press("Meta+a");
    expect(await picked(page)).toEqual(["a.png", "b.png", "c.png", "héroe.png"]);
    await openButton(page).click();
    await expect.poll(() => docs(app)).toEqual(["a.png", "b.png", "c.png", "héroe.png"]);
  });

  test("F56-H4 todo con el teclado", async ({ app, page }) => {
    await openIt(app);
    await page.keyboard.press("ArrowDown");
    await expect(dialog(page).getByRole("button", { name: "Carpeta Juego 2" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(list(page, "Juego 2")).toBeVisible();
    await page.keyboard.press("Backspace");
    await expect(dialog(page).getByRole("button", { name: "Carpeta Juego 2" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(file(page, "a.png")).toBeFocused();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Space");
    expect(await picked(page)).toEqual(["a.png", "b.png"]);
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeHidden();
    await expect.poll(() => docs(app)).toEqual(["a.png", "b.png"]);
  });

  test("F56-H5 buscar en la carpeta, sin acentos", async ({ app, page }) => {
    await openIt(app);
    await page.keyboard.type("HERO");
    expect(await rows(page)).toEqual(["héroe.png"]);
    await page.keyboard.press("Escape");
    await expect(search(page)).toHaveValue("");
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.type("zzz");
    await expect(list(page, "Documentos").getByText("Aquí no hay nada con ese nombre.")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeVisible();
    await search(page).fill("hero");
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeHidden();
    await expect.poll(() => docs(app)).toEqual(["héroe.png"]);
  });

  test("F56-H6 enseñar todos los archivos", async ({ app, page }) => {
    await openIt(app);
    await dialog(page).getByRole("combobox", { name: "Mostrar" }).click();
    await page.getByRole("option", { name: "Todos los archivos" }).click();
    expect(await rows(page)).toEqual(["Juego 2", "Juego 10", ...INSIDE.slice(2)]);
    // Lo que se abre lo decide el contenido.
    await file(page, "sin extensión").dblclick();
    await expect.poll(() => docs(app)).toEqual(["sin extensión"]);
  });

  test("F56-H7 una paleta: solo las paletas, y solo una", async ({ app, page }) => {
    await menu(app, "file.open");
    await file(page, "a.png").dblclick();
    await expect.poll(() => docs(app)).toEqual(["a.png"]);
    await page.evaluate(() => (window as any).__spritefox.execute("palette.load"));
    const dlg = page.getByRole("dialog", { name: "Elegir una paleta" });
    await expect(list(page, "Documentos")).toBeVisible();
    expect(await rows(page)).toEqual(["Juego 2", "Juego 10", "a.png", "b.png", "c.png", "colores.hex", "héroe.png"]);
    await file(page, "a.png").click();
    await file(page, "colores.hex").click({ modifiers: ["Meta"] });
    expect(await picked(page)).toEqual(["colores.hex"]);
    await openButton(page).click();
    await expect(dlg).toBeHidden();
    await expect.poll(async () => (await app.meta()).palette.length).toBe(2);
  });

  test("F56-H8 encima del gestor de paletas, que sigue ahí", async ({ app, page }) => {
    await menu(app, "file.open");
    await file(page, "a.png").dblclick();
    await expect.poll(() => docs(app)).toEqual(["a.png"]);
    await page.evaluate(() => (window as any).__spritefox.execute("palette.manage"));
    const manager = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Importar…" }) });
    await manager.getByRole("button", { name: "Importar…" }).click();
    await expect(page.getByRole("dialog", { name: "Elegir paletas" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(manager).toBeVisible();
    await manager.getByRole("button", { name: "Importar…" }).click();
    await file(page, "colores.hex").dblclick();
    await expect(dialog(page)).toBeHidden();
    await expect(manager.getByText("colores", { exact: true }).first()).toBeVisible();
  });

  test("F56-E1 cancelar no abre nada, y el menú no toca lo de debajo", async ({ app, page }) => {
    await openIt(app);
    await menu(app, "file.open");
    await menu(app, "file.new");
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await file(page, "a.png").click();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    expect(await docs(app)).toEqual([]);
    // Y se puede volver a abrir.
    await openIt(app);
    await expect(openButton(page)).toBeDisabled();
  });

  test("F56-E2 lo elegido es de su carpeta, y recuerda la última", async ({ app, page }) => {
    await page.evaluate(({ dir }) => ((window as any).__native.tree[dir] = ["a.png"]), { dir: `${DOCS}/Juego 10` });
    await set(app, { bytes: { [`${DOCS}/Juego 10/a.png`]: PICTURE } });
    await openIt(app);
    await file(page, "a.png").click();
    await dialog(page).getByRole("button", { name: "Carpeta Juego 10" }).click();
    await expect(list(page, "Juego 10")).toBeVisible();
    expect(await picked(page)).toEqual([]);
    await expect(openButton(page)).toBeDisabled();
    await file(page, "a.png").click();
    await openButton(page).click();
    await expect.poll(() => docs(app)).toEqual(["a.png"]);
    expect(await page.evaluate(() => (window as any).__native.reads)).toEqual([`${DOCS}/Juego 10/a.png`]);
    await menu(app, "file.open");
    await expect(list(page, "Juego 10")).toBeVisible();
  });

  test("F56-N1 carpeta sin permiso, sin archivos que sirvan, y un archivo que ya no está", async ({ app, page }) => {
    await page.evaluate(({ dir }) => ((window as any).__native.tree[dir] = ["notas.txt"]), { dir: `${DOCS}/Juego 10` });
    await openIt(app);
    await set(app, { denied: [`${HOME}/Desktop`] });
    await dialog(page).getByRole("navigation", { name: "Sitios" }).getByRole("button", { name: "Escritorio" }).click();
    await expect(dialog(page).getByRole("alert")).toHaveText("No hay permiso para usar la carpeta Desktop.");
    await expect(openButton(page)).toBeDisabled();
    await dialog(page).getByRole("navigation", { name: "Sitios" }).getByRole("button", { name: "Documentos" }).click();
    await dialog(page).getByRole("button", { name: "Carpeta Juego 10" }).click();
    await expect(list(page, "Juego 10").getByText("Aquí no hay archivos de este tipo.")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Carpeta superior" }).click();
    await set(app, { bytes: {} });
    await file(page, "a.png").dblclick();
    await expect(page.getByText("No se encuentra.").first()).toBeVisible();
    expect(await docs(app)).toEqual([]);
  });
});
