import { test, expect, FG } from "./fixtures";

test.describe("F18 Centrar y vista en espejo", () => {
  test("F18-H1 centrar todo el dibujo y, luego, lo seleccionado", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(0, 0);
    await app.click(1, 1);
    await app.key("Shift+c");
    expect([await app.pick(3, 3), await app.pick(4, 4), await app.pick(0, 0)]).toEqual([FG, FG, "#00000000"]);
    await app.key("Shift+c");
    await expect(page.getByText("El dibujo ya está centrado")).toBeVisible();
    await app.click(7, 0);
    await app.key("m");
    await app.drag([6, 0], [7, 1]);
    await app.command("centrar en horizontal");
    // La orden corre cuando la búsqueda termina de cerrarse.
    await expect.poll(async () => [await app.pick(3, 0), await app.pick(7, 0)]).toEqual([FG, "#00000000"]);
  });

  test("F18-H2 la vista en espejo no cambia los píxeles, y se dibuja donde se ve", async ({ app, page }) => {
    await app.newSprite(16, 8);
    await app.click(1, 2);
    const before = await app.screen(1, 2);
    const box = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    const zoom = (await app.doc()).zoom;
    const rev = (await app.meta()).revision;
    await app.key("f");
    expect((await app.meta()).revision).toBe(rev);
    await expect(page.getByRole("button", { name: "Vista en espejo" })).toHaveAttribute("aria-pressed", "true");
    expect(await app.axe("F18")).toEqual([]);
    // El sprite no se mueve: su píxel (1, 2) se ve ahora donde estaba el (14, 2).
    const p = await app.screen(1, 2);
    const seen = box.x + box.width - (p.x - box.x);
    expect(Math.abs(seen - (before.x + 13 * zoom))).toBeLessThan(1.5);
    // Un clic ahí mismo pinta ese píxel; a su izquierda en pantalla, el 2.
    await app.page.evaluate(() => (window as any).__spritefox.useApp.setState({ fg: "#ff0000" }));
    await page.mouse.click(seen, p.y);
    await page.mouse.move(seen - zoom, p.y + zoom);
    await page.mouse.down();
    await page.mouse.move(seen - 3 * zoom, p.y + zoom, { steps: 6 });
    await page.mouse.up();
    expect([await app.pick(1, 2), await app.pick(2, 3), await app.pick(4, 3), await app.pick(5, 3)]).toEqual(["#ff0000ff", "#ff0000ff", "#ff0000ff", "#00000000"]);
    await app.key("f");
    expect((await app.screen(1, 2)).x).toBeCloseTo(before.x, 0);
  });

  test("F18-H3 en espejo, seleccionar, mover y hacer zoom siguen al ratón", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(1, 1);
    await app.key("f");
    const box = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    const at = async (x: number, y: number) => {
      const p = await app.screen(x, y);
      return [box.x + box.width - (p.x - box.x), p.y] as const;
    };
    await app.key("m");
    await page.mouse.move(...(await at(0, 0)));
    await page.mouse.down();
    await page.mouse.move(...(await at(2, 2)), { steps: 4 });
    await page.mouse.up();
    expect(await app.state("s => s.docs[0].meta.selection")).toEqual({ x: 0, y: 0, w: 3, h: 3 });
    await page.mouse.move(...(await at(1, 1)));
    await page.mouse.down();
    await page.mouse.move(...(await at(5, 4)), { steps: 4 });
    await page.mouse.up();
    await app.key("Enter");
    expect(await app.pick(5, 4)).toBe(FG);
    // Zoom con la rueda: el píxel bajo el cursor no se mueve.
    const q = await at(6, 6);
    await page.mouse.move(...q);
    await page.keyboard.down("Meta");
    await page.mouse.wheel(0, -120);
    await page.keyboard.up("Meta");
    await page.waitForTimeout(100);
    const [ax, ay] = await at(6, 6);
    expect(Math.hypot(ax - q[0], ay - q[1])).toBeLessThan(3);
  });
});
