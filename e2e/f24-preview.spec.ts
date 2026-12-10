import { test, expect, type App } from "./fixtures";

/** F24: la ventana de vista previa (S31). */

const panel = (app: App) => app.page.getByRole("region", { name: "Vista previa" });
const shown = (app: App) => panel(app).getByRole("img").getAttribute("aria-label").then((s) => Number(s!.match(/frame (\d+)/)![1]));
const pixel = (app: App, x: number, y: number) => panel(app).getByRole("img").evaluate((c, [x, y]) =>
  Array.from((c as HTMLCanvasElement).getContext("2d")!.getImageData(x, y, 1, 1).data), [x, y] as const);

/** Tres frames con un píxel cada uno, en (0,0), (1,0) y (2,0). */
async function three(app: App, ms = 80) {
  await app.newSprite(8, 8);
  await app.click(0, 0);
  for (const x of [1, 2]) {
    await app.key("Alt+Shift+n");
    await app.click(x, 0);
  }
  await app.setDurations(ms);
}

test.describe("F24 Vista previa", () => {
  test("F24-H1 F7 la abre en marcha, sin mover el frame en el que se dibuja", async ({ app, page }) => {
    await three(app);
    await app.key("F7");
    await expect(panel(app)).toBeVisible();
    const seen = new Set<number>();
    await expect.poll(async () => { seen.add(await shown(app)); return seen.size; }, { intervals: [40] }).toBe(3);
    expect((await app.doc()).frame).toBe(2);
    expect(await app.state("s => s.playing")).toBe(false);
    await app.key("F7");
    await expect(panel(app)).toBeHidden();
    await expect(page.getByRole("img", { name: /lienzo/i })).toBeVisible();
  });

  test("F24-H2 en pausa enseña el frame actual, y lo que se dibuja", async ({ app }) => {
    await three(app);
    await app.key("F7");
    await app.key("Shift+Enter");
    await expect(panel(app).getByRole("button", { name: "Reproducir la vista previa" })).toBeVisible();
    await app.key(",");
    expect(await shown(app)).toBe(2);
    expect((await pixel(app, 1, 0))[3]).toBe(255);
    expect((await pixel(app, 5, 5))[3]).toBe(0);
    await app.click(5, 5);
    await expect.poll(async () => (await pixel(app, 5, 5))[3]).toBe(255);
    await panel(app).getByRole("button", { name: "Reproducir la vista previa" }).click();
    await expect.poll(() => shown(app)).not.toBe(2);
  });

  test("F24-H3 se arrastra, se agranda y se acuerda", async ({ app, page }) => {
    await three(app);
    await app.key("F7");
    const a = (await panel(app).boundingBox())!;
    const grip = (await panel(app).getByRole("button", { name: "Mover la vista previa" }).boundingBox())!;
    await page.mouse.move(grip.x + 10, grip.y + 10);
    await page.mouse.down();
    await page.mouse.move(grip.x - 90, grip.y - 50, { steps: 5 });
    await page.mouse.up();
    const b = (await panel(app).boundingBox())!;
    expect([Math.round(b.x - a.x), Math.round(b.y - a.y)]).toEqual([-100, -60]);
    await panel(app).getByRole("combobox").click();
    await page.getByRole("option", { name: "4×" }).click();
    const cv = (await panel(app).getByRole("img").boundingBox())!;
    expect([cv.width, cv.height]).toEqual([32, 32]);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).preview)).toMatchObject({ open: true, x: 116, y: 76, scale: 4 });
  });

  test("F24-E1 con una etiqueta, solo reproduce la etiqueta", async ({ app, page }) => {
    await three(app);
    await page.evaluate(() => {
      const { useApp } = (window as any).__spritefox;
      const s = useApp.getState();
      const d = s.docs[0];
      d.engine.tag_add(1, 2, "dos");
      useApp.setState({ docs: [{ ...d, meta: JSON.parse(d.engine.meta()) }] });
    });
    await app.key("F7");
    const seen = new Set<number>();
    for (let i = 0; i < 20; i++) {
      seen.add(await shown(app));
      await page.waitForTimeout(30);
    }
    expect([...seen].sort()).toEqual([2, 3]);
  });

  test("F24-E2 no se sale del lienzo, ni con un sprite enorme ni con las flechas", async ({ app, page }) => {
    await app.newSprite(640, 400);
    await app.key("F7");
    await panel(app).getByRole("combobox").click();
    await page.getByRole("option", { name: "8×" }).click();
    const grip = panel(app).getByRole("button", { name: "Mover la vista previa" });
    await grip.focus();
    for (let i = 0; i < 80; i++) await page.keyboard.press("ArrowLeft");
    for (let i = 0; i < 80; i++) await page.keyboard.press("ArrowUp");
    const area = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    const p = (await panel(app).boundingBox())!;
    expect([Math.abs(p.x - area.x) < 2, Math.abs(p.y - area.y) < 2]).toEqual([true, true]);
    expect(p.width).toBeLessThan(360);
    await page.setViewportSize({ width: 960, height: 600 });
    await expect.poll(async () => {
      const area = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
      const p = (await panel(app).boundingBox())!;
      return p.x >= area.x - 2 && p.y >= area.y - 2;
    }).toBe(true);
  });

  test("F24-E3 un solo frame, borrar frames y cambiar de sprite", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("F7");
    await expect(panel(app).getByRole("button", { name: /Pausar la vista previa|Reproducir la vista previa/ })).toBeDisabled();
    await app.key("F7");
    await three(app, 30);
    await app.key("Shift+Enter"); // cerrada: la abre y la pone en marcha
    await expect(panel(app)).toBeVisible();
    await app.key("Alt+Backspace");
    await app.key("Alt+Backspace");
    await expect.poll(() => shown(app)).toBe(1);
    await page.getByRole("tab").nth(1).click();
    await expect(panel(app)).toBeVisible();
  });

  for (const theme of ["dark", "light"] as const) {
    test(`F24-A1-${theme} accesible`, async ({ app, page }) => {
      await page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
      await three(app);
      await app.key("F7");
      expect(await app.axe("S31")).toEqual([]);
    });
  }
});
