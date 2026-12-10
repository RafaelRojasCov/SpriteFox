import { test, expect } from "./fixtures";

/** Lo que se ve: lee los píxeles del canvas de la vista, no el estado del motor. */
test.describe("Render del lienzo", () => {
  test("R-H1 el ejemplo se pinta en el canvas con sus colores", async ({ app, page }) => {
    await app.openSample();
    await page.waitForTimeout(200);
    // Un cuarto de píxel desde el centro: en el centro pasa la subcuadrícula punteada.
    const c = await app.screen(8, 12); // maceta
    const z = (await app.doc()).zoom;
    const p = { x: c.x - z / 4, y: c.y - z / 4 };
    const box = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    const rgba = await page.evaluate(([x, y]) => {
      const c = document.querySelector("canvas[role=img]") as HTMLCanvasElement;
      const k = c.width / c.getBoundingClientRect().width;
      return Array.from(c.getContext("2d")!.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data);
    }, [p.x - box.x, p.y - box.y]);
    const want = await app.pick(16, 24); // sub-píxel superior izquierdo del píxel (8, 12)
    const hex = "#" + rgba.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");
    expect(hex).toBe(want.slice(0, 7));
  });

  test("R-H2 un trazo nuevo aparece en el canvas", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(4, 4);
    await page.waitForTimeout(100);
    const p = await app.screen(4, 4);
    const box = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    const rgba = await page.evaluate(([x, y]) => {
      const c = document.querySelector("canvas[role=img]") as HTMLCanvasElement;
      const k = c.width / c.getBoundingClientRect().width;
      return Array.from(c.getContext("2d")!.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data);
    }, [p.x - box.x, p.y - box.y]);
    expect(rgba.slice(0, 3)).toEqual([0x6f, 0xcf, 0x6a]);
  });
});
