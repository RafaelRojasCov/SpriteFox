import { test, expect, type App } from "./fixtures";

/** F28: cancelar una exportación en curso. */

/** Un sprite de muchos frames: a escala 32 tarda varios segundos. */
async function long(app: App, frames = 80) {
  await app.newSprite(64, 64);
  await app.click(3, 3);
  await app.page.evaluate((n) => {
    const w = window as any;
    const s = w.__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    for (let i = 1; i < n; i++) d.engine.frame_add(0, true);
    w.__spritefox.useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
  }, frames);
  expect((await app.meta()).frames).toHaveLength(frames);
}

function downloads(app: App) {
  const names: string[] = [];
  app.page.on("download", (d) => names.push(d.suggestedFilename()));
  return names;
}

test.describe("F28 Cancelar una exportación", () => {
  test("F28-H1 un GIF: se ve cómo va, y Cancelar lo para sin guardar nada", async ({ app, page }) => {
    await long(app);
    const names = downloads(app);
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await dlg.getByLabel("Escala").fill("32");
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    const bar = dlg.getByRole("progressbar", { name: "Exportando los frames" });
    await expect(bar).toBeVisible();
    await expect(dlg.getByText(/^Frame \d+ de 80$/)).toBeVisible();
    expect(await app.axe("S24 exportando")).toEqual([]);
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByText("Exportación cancelada. No se ha guardado nada.", { exact: true })).toBeVisible();
    await expect(bar).toBeHidden();
    await expect(dlg).toBeVisible();
    await page.waitForTimeout(500);
    expect(names).toEqual([]);
    // El diálogo sigue ahí con lo elegido: se puede volver a exportar.
    await expect(dlg.getByLabel("Escala")).toHaveValue("32");
    await dlg.getByLabel("Escala").fill("1");
    const dl = page.waitForEvent("download");
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    expect((await dl).suggestedFilename()).toMatch(/\.gif$/);
    await expect(dlg).toBeHidden();
  });

  test("F28-E1 Esc también; pulsar fuera, no", async ({ app, page }) => {
    await long(app);
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await dlg.getByLabel("Escala").fill("32");
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    const bar = dlg.getByRole("progressbar");
    await expect(bar).toBeVisible();
    await page.mouse.click(5, 450);
    await page.waitForTimeout(200);
    await expect(bar).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Exportación cancelada. No se ha guardado nada.", { exact: true })).toBeVisible();
    await expect(dlg).toBeVisible();
    // Sin nada en curso, cierra.
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await expect(dlg).toBeHidden();
  });

  test("F28-E2 una secuencia PNG: dice cuántos se han guardado", async ({ app, page }) => {
    await long(app, 12);
    const names = downloads(app);
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await dlg.getByRole("radio", { name: "Secuencia PNG" }).click();
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    await expect(dlg.getByRole("progressbar")).toBeVisible();
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    const toast = page.getByText(/^Exportación cancelada\. Se (ha|han) guardado \d+ de 12 PNG\.$/);
    await expect(toast).toBeVisible();
    const n = Number((await toast.textContent())!.match(/guardado (\d+)/)![1]);
    await page.waitForTimeout(800);
    expect(names).toHaveLength(n);
    expect(n).toBeLessThan(12);
  });

  test("F28-E3 un sprite sheet", async ({ app, page }) => {
    await long(app, 60);
    const names = downloads(app);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ dialog: { kind: "sheet" } }));
    const dlg = page.getByRole("dialog", { name: "Exportar sprite sheet" });
    await dlg.getByRole("radio", { name: "Matriz" }).click();
    await dlg.getByLabel("Escala").fill("15");
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByText("Exportación cancelada. No se ha guardado nada.", { exact: true })).toBeVisible();
    await page.waitForTimeout(500);
    expect(names).toEqual([]);
  });

  test("F28-N1 una hoja que no cabe en memoria avisa", async ({ app, page }) => {
    await long(app);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ dialog: { kind: "sheet" } }));
    const dlg = page.getByRole("dialog", { name: "Exportar sprite sheet" });
    await dlg.getByLabel("Escala").fill("64");
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    await expect(page.getByText(/^No se pudo exportar\. La hoja es demasiado grande/)).toBeVisible();
    await expect(dlg).toBeVisible();
  });
});
