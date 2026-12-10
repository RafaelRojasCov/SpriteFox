import { test, expect, FG, type App } from "./fixtures";

/** F43: la silueta, lo dibujado en negro. */

const bar = (app: App) => app.page.getByRole("group", { name: "Silueta", exact: true });
const button = (app: App) => app.page.getByRole("button", { name: /^Silueta en negro/ });
const BLACK = [0, 0, 0, 255];
/** El papel: claro y opaco. */
const paper = (p: number[]) => p[3] === 255 && Math.min(p[0], p[1], p[2]) > 200;

test.describe("F43 Silueta", () => {
  test("F43-H1 el interruptor pone el dibujo en negro sobre claro, sin cambiarlo", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.drag([1, 1], [4, 1]);
    const before = await app.meta();
    await button(app).click();
    await expect(bar(app)).toBeVisible();
    await expect(button(app)).toHaveAttribute("aria-pressed", "true");
    await app.page.mouse.move(5, 300);
    await expect.poll(() => app.screenPixel(2, 1)).toEqual(BLACK);
    expect(paper(await app.screenPixel(6, 6))).toBe(true);
    expect(await app.pick(2, 1)).toBe(FG);
    expect((await app.meta()).revision).toBe(before.revision);
    await button(app).click();
    await expect(bar(app)).toBeHidden();
    await expect.poll(() => app.screenPixel(2, 1)).toEqual([111, 207, 106, 255]);
  });

  test("F43-H2 con N, y se sigue dibujando en color", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.key("n");
    await expect(bar(app)).toBeVisible();
    await app.drag([1, 5], [6, 5]);
    await app.page.mouse.move(5, 300);
    await expect.poll(() => app.screenPixel(3, 5)).toEqual(BLACK);
    expect(await app.pick(3, 5)).toBe(FG);
    await app.key("Meta+z");
    await expect.poll(async () => paper(await app.screenPixel(3, 5))).toBe(true);
    await bar(app).getByRole("button", { name: /Quitar la silueta/ }).click();
    expect(await app.state("s => s.silhouette")).toBe(false);
  });

  test("F43-H3 solo la capa activa, y cambia con ella", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.command("Nueva capa");
    await app.click(6, 6);
    await app.page.mouse.move(5, 300);
    await app.key("n");
    await bar(app).getByRole("radio", { name: "Solo la capa" }).click();
    await expect.poll(() => app.screenPixel(6, 6)).toEqual(BLACK);
    expect(paper(await app.screenPixel(1, 1))).toBe(true);
    await app.page.getByText("Capa 1", { exact: true }).click();
    await expect.poll(() => app.screenPixel(1, 1)).toEqual(BLACK);
    expect(paper(await app.screenPixel(6, 6))).toBe(true);
    await bar(app).getByRole("radio", { name: "Todo el dibujo" }).click();
    await expect.poll(() => app.screenPixel(6, 6)).toEqual(BLACK);
  });

  test("F43-E1 un fondo blanco hace de papel", async ({ app }) => {
    await app.newSprite(8, 8, { bg: "Blanco" });
    await app.drag([1, 1], [4, 1]);
    await app.page.mouse.move(5, 300);
    await app.key("n");
    await expect.poll(() => app.screenPixel(2, 1)).toEqual(BLACK);
    expect(paper(await app.screenPixel(6, 6))).toBe(true);
  });

  test("F43-E2 la rejilla y los sub-píxeles no parten la forma", async ({ app }) => {
    await app.newSprite(8, 8, { sub: "4×4" });
    await app.drag([1, 2], [6, 2]);
    await app.page.mouse.move(5, 300);
    await app.key("n");
    await expect.poll(() => app.screenPixel(3, 2)).toEqual(BLACK);
    // Una fila de puntos de pantalla entera, de lado a lado de la forma.
    const a = await app.screen(1, 2);
    const b = await app.screen(6, 2);
    const box = (await app.page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    const solid = await app.page.evaluate(([x, y, w]) => {
      const c = document.querySelector("canvas[role=img]") as HTMLCanvasElement;
      const d = c.getContext("2d")!.getImageData(x, y, w, 1).data;
      return d.every((v, i) => v === (i % 4 === 3 ? 255 : 0));
    }, [Math.round(a.x - box.x), Math.round(a.y - box.y), Math.round(b.x - a.x)] as const);
    expect(solid).toBe(true);
  });

  test("F43-E3 sin papel cebolla mientras se ve", async ({ app }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("Alt+Shift+n");
    await app.click(6, 6);
    await app.page.mouse.move(5, 300);
    await app.key("F3");
    await app.key("n");
    await expect.poll(() => app.screenPixel(6, 6)).toEqual(BLACK);
    expect(paper(await app.screenPixel(1, 1))).toBe(true);
    expect(await app.state("s => s.onion")).toBe(true);
  });

  test("F43-N1 sin nada dibujado, el papel en blanco; y al escribir una n no salta", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("n");
    await expect.poll(async () => paper(await app.screenPixel(4, 4))).toBe(true);
    await app.key("n");
    await app.key("Meta+k");
    await page.keyboard.type("nn");
    await page.keyboard.press("Escape");
    expect(await app.state("s => s.silhouette")).toBe(false);
  });

  for (const theme of ["dark", "light"] as const) {
    test(`F43-A1-${theme} accesible`, async ({ app, page }) => {
      await page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
      await app.newSprite(8, 8);
      await app.key("n");
      await expect(bar(app)).toBeVisible();
      expect(await app.axe("silueta")).toEqual([]);
    });
  }
});
