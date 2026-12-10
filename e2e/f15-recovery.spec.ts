import { test, expect, FG, type App } from "./fixtures";

/** Fuerza la copia sin esperar el turno. */
const backup = (app: App) => app.page.evaluate(() => (window as any).__spritefox.backup());
const reopen = async (app: App) => {
  await app.page.reload();
  await app.page.waitForFunction(() => "__spritefox" in window);
};

test.describe("F15 Recuperar el trabajo tras un cierre (S30)", () => {
  test("F15-H1 lo no guardado se ofrece al volver y se abre tal cual", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(3, 3);
    await backup(app);
    await reopen(app);
    const dlg = page.getByRole("dialog", { name: "Hay un sprite sin guardar" });
    await expect(dlg).toContainText("Sin título 1");
    expect(await app.axe("S30")).toEqual([]);
    await dlg.getByRole("button", { name: "Recuperar", exact: true }).click();
    await expect(dlg).toBeHidden();
    expect(await app.pick(3, 3)).toBe(FG);
    expect((await app.meta()).dirty).toBe(true);
    // Y si vuelve a cerrarse sin guardar, sigue a salvo.
    await reopen(app);
    await expect(dlg).toBeVisible();
  });

  test("F15-H2 la copia se guarda sola, sin soltar lo que flota", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("m");
    await app.key("Meta+a");
    await app.key("ArrowRight");
    expect(await app.state("s => !!s.docs[0].meta.floating")).toBe(true);
    await page.waitForTimeout(4600);
    expect(await app.state("s => !!s.docs[0].meta.floating")).toBe(true);
    await reopen(app);
    await page.getByRole("dialog").getByRole("button", { name: "Recuperar", exact: true }).click();
    // Se abre un momento después del clic: antes no hay sprite que leer.
    await expect(page.getByRole("img", { name: /lienzo/i })).toBeVisible();
    await expect.poll(() => app.pick(2, 1)).toBe(FG);
  });

  test("F15-E1 guardado o descartado a propósito: no se ofrece nada", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await backup(app);
    const dl = page.waitForEvent("download");
    await app.key("Meta+s");
    await dl;
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await backup(app);
    await app.key("Meta+w");
    await page.getByRole("alertdialog").getByRole("button", { name: /No guardar/ }).click();
    await backup(app);
    await reopen(app);
    await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.getByRole("dialog")).toBeHidden();
    await app.key("Meta+k");
    await page.getByRole("combobox").fill("recuperar");
    await app.key("Enter");
    await expect(page.getByRole("dialog")).toContainText("No hay nada que recuperar");
  });

  test("F15-E2 «Ahora no» las conserva; Borrar las quita", async ({ app, page }) => {
    for (const n of [1, 2]) {
      await app.newSprite(8, 8);
      await app.click(n, n);
    }
    await backup(app);
    await reopen(app);
    const dlg = page.getByRole("dialog");
    await expect(dlg).toContainText("Hay 2 sprites sin guardar");
    await dlg.getByRole("button", { name: "Ahora no" }).click();
    await page.getByRole("button", { name: "Recuperar…" }).click();
    await dlg.getByRole("button", { name: "Borrar la copia de Sin título 1" }).click();
    await expect(dlg).toContainText("Hay un sprite sin guardar");
    await dlg.getByRole("button", { name: "Borrar la copia de Sin título 2" }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByRole("button", { name: "Recuperar…" })).toBeHidden();
  });

  test("F15-E3 lo de otra ventana abierta no se ofrece", async ({ app, page, context }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await backup(app);
    const other = await context.newPage();
    await other.goto("/");
    await expect(other.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
    await other.waitForTimeout(300);
    await expect(other.getByRole("dialog")).toBeHidden();
    await page.close();
    await other.reload();
    await expect(other.getByRole("dialog")).toContainText("Hay un sprite sin guardar");
  });
});
