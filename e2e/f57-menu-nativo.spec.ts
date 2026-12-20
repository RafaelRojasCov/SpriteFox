import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { menu, native } from "./native";

/** Apunta cada `contextmenu` que llega a la ventana; al preguntar ya se sabe si alguien lo anuló. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const seen = ((window as any).__menus = [] as Event[]);
    window.addEventListener("contextmenu", (e) => seen.push(e), true);
  });
const take = (page: Page): Promise<boolean[]> =>
  page.evaluate(() => (window as any).__menus.splice(0).map((e: Event) => e.defaultPrevented));

/** Clic derecho de verdad en el centro de `on` (o en `at`, desde su esquina): un solo evento, y anulado. */
async function noNative(page: Page, what: string, on: Locator, at?: { x: number; y: number }) {
  await expect(on, what).toBeVisible();
  const b = (await on.boundingBox())!;
  await page.mouse.click(b.x + (at?.x ?? b.width / 2), b.y + (at?.y ?? b.height / 2), { button: "right" });
  expect(await take(page), what).toEqual([true]);
}

const ownMenu = (page: Page) => page.getByRole("menu");
const status = (page: Page) => page.getByText(/^Frame 1 de/).first();

async function withOwnMenu(page: Page, on: Locator, item: string) {
  await on.click({ button: "right" });
  await expect(ownMenu(page).getByRole("menuitem", { name: item })).toBeVisible();
  expect(await take(page)).toEqual([true]);
  await page.keyboard.press("Escape");
  await expect(ownMenu(page)).toHaveCount(0);
}

test.describe("F57 Sin el menú emergente del sistema", () => {
  test.beforeEach(async ({ app: _, page }) => watch(page));

  test("F57-H1 en Inicio", async ({ page }) => {
    await noNative(page, "título", page.getByRole("heading", { name: "SpriteFox" }));
    await noNative(page, "botón", page.getByRole("button", { name: "Nuevo sprite" }));
    await noNative(page, "fondo", page.getByRole("tabpanel"), { x: 20, y: 300 });
    await noNative(page, "pestaña", page.getByRole("tab", { name: "Inicio" }));
    await noNative(page, "barra de título", page.locator("[data-tauri-drag-region]"), { x: 700, y: 10 });
  });

  test("F57-H2 en el editor, con sus campos de texto", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await noNative(page, "pestaña", page.getByRole("tab", { name: /Sin título 1/ }));
    await noNative(page, "barra de título", page.locator("[data-tauri-drag-region]"), { x: 700, y: 10 });
    await noNative(page, "herramienta", page.getByRole("button", { name: /^Bote de pintura/ }));
    await noNative(page, "campo Tamaño", page.getByRole("spinbutton", { name: "Tamaño" }));
    await noNative(page, "campo hex", page.getByRole("textbox", { name: "Hex" }));
    await noNative(page, "deslizador", page.getByRole("slider").first());
    await noNative(page, "lienzo", page.getByRole("img", { name: /lienzo/i }));
    await noNative(page, "añadir paleta", page.getByRole("button", { name: "Añadir paleta" }));
    await noNative(page, "lista de capas", page.getByText("Capas", { exact: true }));
    await noNative(page, "barra de estado", status(page));
    await expect(ownMenu(page)).toHaveCount(0);
  });

  test("F57-H3 en diálogos, ventanitas y avisos", async ({ app, page }) => {
    await page.keyboard.press("Meta+n");
    const dlg = page.getByRole("dialog", { name: "Nuevo sprite" });
    await noNative(page, "título del diálogo", dlg.getByRole("heading"));
    await noNative(page, "campo del diálogo", dlg.getByLabel("Ancho"));
    await noNative(page, "botón del diálogo", dlg.getByRole("button", { name: "Crear" }));
    // Fuera, donde todo está parado por el diálogo.
    await page.mouse.click(20, 700, { button: "right" });
    expect(await take(page), "fuera del diálogo").toEqual([true]);
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();

    await page.keyboard.press("Meta+k");
    await noNative(page, "búsqueda", page.getByRole("combobox"));
    await page.keyboard.press("Escape");

    await app.newSprite(8, 8);
    await page.getByRole("button", { name: /^Duración del frame/ }).click();
    await noNative(page, "campo de los ajustes", page.getByRole("dialog").getByRole("spinbutton").first());
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ toast: { id: 1, kind: "error", title: "Un aviso" } }));
    await noNative(page, "aviso", page.getByText("Un aviso", { exact: true }).first());
  });

  test("F57-E1 sobre lo apagado", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const off = page.locator(":disabled, [aria-disabled=true], [data-disabled]").filter({ visible: true });
    const n = await off.count();
    expect(n, "hay algo apagado que probar").toBeGreaterThan(0);
    for (let i = 0; i < n; i++) await noNative(page, `apagado ${await off.nth(i).evaluate((e) => e.outerHTML.slice(0, 160))}`, off.nth(i));
  });

  test("F57-E2 con un menú propio abierto: encima y fuera", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.getByRole("button", { name: /^Frame 1\b/ }).click({ button: "right" });
    await expect(ownMenu(page)).toBeVisible();
    await take(page);
    await noNative(page, "sobre el menú", ownMenu(page), { x: 2, y: 2 });
    // En máquinas muy lentas este menú no siempre se cierra: si pasa, el fallo dice en qué estado quedó.
    await page.evaluate(() => {
      const seen = ((window as any).__trail = [] as string[]);
      for (const type of ["pointerdown", "pointerup", "contextmenu", "focusin"]) {
        window.addEventListener(type, (e) => seen.push(`${Math.round(performance.now())} ${type} ${(e.target as Element).tagName} ${(e.target as Element).getAttribute?.("role")}`), true);
      }
    });
    await page.mouse.click(400, 300, { button: "right" });
    expect(await take(page), "fuera del menú").toEqual([true]);
    const closed = await expect.poll(() => ownMenu(page).count(), { timeout: 5000 }).toBe(0).then(() => true, () => false);
    const state = closed ? "" : await page.evaluate(() => JSON.stringify({
      now: Math.round(performance.now()), trail: (window as any).__trail, focus: document.hasFocus(),
      active: document.activeElement?.outerHTML.slice(0, 120), body: document.body.style.cssText,
      menus: [...document.querySelectorAll("[role=menu]")].map((m) => `${m.getAttribute("data-state")} ${getComputedStyle(m).animationName} ${(m as HTMLElement).innerText.slice(0, 60)}`),
    }));
    expect(closed, `el menú sigue abierto: ${state}`).toBe(true);
  });

  test("F57-E3 con el teclado: ⇧F10 y la tecla de menú", async ({ app, page }) => {
    await app.newSprite(8, 8);
    for (const on of [page.getByRole("spinbutton", { name: "Tamaño" }), page.getByRole("button", { name: "Añadir paleta" })]) {
      await on.focus();
      for (const k of ["Shift+F10", "ContextMenu"]) {
        await page.keyboard.press(k);
        expect((await take(page)).filter((prevented) => !prevented), k).toEqual([]);
      }
    }
    await expect(ownMenu(page)).toHaveCount(0);
  });

  test("F57-K1 los menús propios siguen abriéndose", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await withOwnMenu(page, page.getByRole("button", { name: /^Frame 1\b/ }), "Duplicar el cel en el frame siguiente");
    await withOwnMenu(page, page.getByRole("listitem").filter({ hasText: "Capa 1" }), "Duplicar capa");
    await withOwnMenu(page, page.getByRole("gridcell", { name: /^Capa 1, frame 1/ }), "Duplicar el cel en el frame siguiente");

    await page.getByRole("button", { name: /^Frame 1\b/ }).focus();
    await page.keyboard.press("Shift+F10");
    await expect(ownMenu(page)).toBeVisible();
    await page.keyboard.press("Escape");
    expect((await take(page)).filter((prevented) => !prevented)).toEqual([]);
  });

  test("F57-K2 el botón derecho sigue pintando y eligiendo el color de fondo", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ bg: "#ff0000ff" }));
    await app.click(2, 2, "right");
    expect(await app.pick(2, 2)).toBe("#ff0000ff");
    const { palette } = await app.meta();
    await page.getByRole("button", { name: /^Color 3,/ }).click({ button: "right" });
    expect((await app.state<string>("s => s.bg")).slice(0, 7)).toBe(palette[3].slice(0, 7));
    expect(await take(page)).toEqual([true, true]);
  });
});

test.describe("F57 Sin el menú emergente, en la app", () => {
  test.beforeEach(async ({ page }) => native(page));

  test("F57-H4 en los diálogos de guardar y abrir", async ({ app, page }) => {
    await watch(page);
    await menu(app, "file.open");
    const open = page.getByRole("dialog", { name: "Abrir" });
    await noNative(page, "buscar", open.getByRole("textbox").first());
    await noNative(page, "archivo", open.getByRole("button", { name: /héroe\.png/ }).or(open.getByRole("option", { name: /héroe\.png/ })).first());
    await noNative(page, "título", open.getByRole("heading"));
    await page.keyboard.press("Escape");
    await expect(open).toBeHidden();
    await page.getByRole("button", { name: "Abrir el ejemplo" }).click();
    await menu(app, "file.saveAs");
    const save = page.getByRole("dialog", { name: /^Guardar/ });
    await noNative(page, "nombre", save.getByLabel("Nombre", { exact: true }));
    await noNative(page, "carpeta", save.getByRole("button", { name: /^Carpeta Juego 2/ }));
  });
});
