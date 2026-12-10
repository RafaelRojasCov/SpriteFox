import { readFileSync } from "node:fs";
import { test, expect, FG, type App } from "./fixtures";

/** F51: propiedades del sprite (S19) y relación de aspecto de los píxeles. */

const dialog = (app: App) => app.page.getByRole("dialog", { name: "Propiedades del sprite" });
/** El dato `name` del diálogo. */
const fact = (app: App, name: string) => dialog(app).locator("dl > div").filter({ has: app.page.getByRole("term").filter({ hasText: new RegExp(`^${name}$`) }) }).getByRole("definition").locator("span");
const ratio = (app: App) => app.state<string>("s => s.docs.find(d => d.id === s.activeId).meta.pixel_ratio.join(':')");

async function setRatio(app: App, name: "Cuadrado 1:1" | "Ancho 2:1" | "Alto 1:2") {
  await app.command("Propiedades del sprite");
  await dialog(app).getByRole("radio", { name }).click();
  await dialog(app).getByRole("button", { name: "Cerrar" }).click();
  await expect(dialog(app)).toBeHidden();
}
/** Esquina de arriba a la izquierda del píxel (x, y), en la pantalla. */
const corner = (app: App, x: number, y: number) => app.screen(x - 0.5, y - 0.5);
async function dragFrom(app: App, a: { x: number; y: number }, b: { x: number; y: number }) {
  await app.page.mouse.move(a.x, a.y);
  await app.page.mouse.down();
  await app.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
  await app.page.mouse.move(b.x, b.y, { steps: 3 });
  await app.page.mouse.up();
  await app.page.waitForTimeout(80);
}
const selection = (app: App) => app.state<number[]>("s => { const r = s.docs[0].meta.selection; return r && [r.x, r.y, r.w, r.h]; }");
const size = (b: Buffer) => [b.readUInt32BE(16), b.readUInt32BE(20)];

test.describe("F51 Propiedades del sprite", () => {
  test("F51-H1 enseña lo que es el sprite", async ({ app }) => {
    await app.openSample();
    await app.command("Propiedades del sprite");
    await expect(fact(app, "Nombre")).toHaveText("maceta (ejemplo)");
    await expect(fact(app, "Archivo")).toHaveText("Sin guardar");
    await expect(fact(app, "Tamaño")).toHaveText("16×16 píxeles");
    await expect(fact(app, "Subdivisión")).toHaveText("2×2 (32×32 sub-píxeles)");
    await expect(fact(app, "Modo de color")).toHaveText("RGBA");
    await expect(fact(app, "Colores")).toHaveText("6 usados, 32 en la paleta");
    await expect(fact(app, "Capas")).toHaveText("2 capas");
    await expect(fact(app, "Frames")).toHaveText("4; duración total, 640 ms");
    expect(await app.axe("S19")).toEqual([]);
    await app.key("Escape");
    await expect(dialog(app)).toBeHidden();
  });

  test("F51-H2 2:1 ensancha el lienzo, el puntero cae en su píxel y se deshace en un paso", async ({ app, page }) => {
    await app.newSprite(16, 16);
    const before = await corner(app, 8, 8);
    await setRatio(app, "Ancho 2:1");
    expect(await ratio(app)).toBe("2:1");
    await expect(page.getByRole("img", { name: /lienzo/i })).toHaveAccessibleName(/de relación 2:1/);
    // El centro no se mueve.
    const after = await corner(app, 8, 8);
    expect(Math.abs(after.x - before.x) + Math.abs(after.y - before.y)).toBeLessThanOrEqual(2);
    const [a, b, c] = [await corner(app, 3, 5), await corner(app, 4, 5), await corner(app, 3, 6)];
    expect(b.x - a.x).toBe(2 * (c.y - a.y));
    // Las dos mitades del píxel son el mismo.
    await page.mouse.click(a.x + 2, a.y + 2);
    expect(await app.pick(3, 5)).toBe(FG);
    await app.key("Meta+z");
    await page.mouse.click(b.x - 2, c.y - 2);
    expect([await app.pick(2, 5), await app.pick(3, 5), await app.pick(4, 5)]).toEqual(["#00000000", FG, "#00000000"]);
    const shade = (x: number) => page.evaluate(([x, y]) => {
      const cv = document.querySelector("canvas[data-canvas]") as HTMLCanvasElement;
      const r = cv.getBoundingClientRect();
      return Array.from(cv.getContext("2d")!.getImageData(Math.round(x - r.x), Math.round(y - r.y), 1, 1).data).join();
    }, [x, (a.y + c.y) / 2] as const);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(80);
    expect(await shade(a.x + 3)).toBe("111,207,106,255");
    expect(await shade(b.x - 3)).toBe("111,207,106,255");
    expect(await shade(b.x + 3)).not.toBe("111,207,106,255");
    await app.key("Meta+z");
    await app.key("Meta+z");
    expect(await ratio(app)).toBe("1:1");
    expect((await app.meta()).dirty).toBe(false);
  });

  test("F51-H3 seleccionar, escalar y mover cuadran, también con sub-píxeles", async ({ app }) => {
    await app.newSprite(16, 12, { sub: "2×2" });
    await setRatio(app, "Alto 1:2");
    await app.drag([4, 3], [4, 3]);
    await app.key("m");
    await app.drag([2, 2], [5, 4]);
    expect(await selection(app)).toEqual([4, 4, 8, 6]);
    // La manija de la derecha, dos píxeles más allá.
    await dragFrom(app, await corner(app, 6, 3.5), await corner(app, 8, 3.5));
    expect(await app.state("s => { const f = s.docs[0].meta.floating; return [f.x, f.y, f.w, f.h]; }")).toEqual([4, 4, 12, 6]);
    // Y la de abajo.
    await dragFrom(app, await corner(app, 5, 5), await corner(app, 5, 7));
    expect(await app.state("s => { const f = s.docs[0].meta.floating; return [f.x, f.y, f.w, f.h]; }")).toEqual([4, 4, 12, 10]);
    // Por dentro, se mueve (lejos del pivote, que está en el centro).
    await app.drag([3, 2], [5, 5]);
    expect(await app.state("s => { const f = s.docs[0].meta.floating; return [f.x, f.y, f.w, f.h]; }")).toEqual([8, 10, 12, 10]);
    await app.key("Enter");
    await app.key("Meta+d");
    // Con el pincel de sub-píxel, un cuarto del píxel.
    await app.key("b");
    await app.key("s");
    const q = await corner(app, 12.75, 8.75);
    await app.page.mouse.click(q.x, q.y);
    expect([await app.pick(24, 17), await app.pick(25, 17), await app.pick(25, 16)]).toEqual(["#00000000", FG, "#00000000"]);
  });

  test("F51-H4 las rejillas cuadran con los píxeles", async ({ app, page }) => {
    await app.newSprite(8, 8, { bg: "Negro" });
    await page.evaluate(() => (window as any).__spritefox.useApp.setState((s: any) => ({ grid: { ...s.grid, show: true, pixel: true, size: 4 } })));
    await setRatio(app, "Ancho 2:1");
    await page.mouse.move(0, 0);
    await page.waitForTimeout(100);
    const [o, x1, y1, end] = [await corner(app, 0, 0), await corner(app, 1, 0), await corner(app, 0, 1), await corner(app, 8, 8)];
    const marks = await page.evaluate(([ox, oy, w, h, mx, my]) => {
      const cv = document.querySelector("canvas[data-canvas]") as HTMLCanvasElement;
      const r = cv.getBoundingClientRect();
      const g = cv.getContext("2d")!;
      const lit = (d: Uint8ClampedArray) => { const at: number[] = []; for (let i = 0; i < d.length / 4; i++) if (d[i * 4] > 0) at.push(i); return at; };
      return {
        cols: lit(g.getImageData(Math.round(ox - r.x), Math.round(oy - r.y + my), Math.round(w), 1).data),
        rows: lit(g.getImageData(Math.round(ox - r.x + mx), Math.round(oy - r.y), 1, Math.round(h)).data),
      };
    }, [o.x, o.y, end.x - o.x, end.y - o.y, (x1.x - o.x) / 2, (y1.y - o.y) / 2] as const);
    const every = (n: number) => Array.from({ length: 7 }, (_, i) => (i + 1) * n);
    expect(marks.cols).toEqual(every(x1.x - o.x));
    expect(marks.rows).toEqual(every(y1.y - o.y));
  });

  test("F51-H5 la vista previa y las miniaturas se ven igual", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await app.click(3, 3);
    await app.command("miniaturas");
    await setRatio(app, "Alto 1:2");
    await app.key("F7");
    const box = (await page.getByRole("region", { name: "Vista previa" }).getByRole("img").boundingBox())!;
    expect(box.height).toBe(box.width * 2);
    const thumb = page.locator("canvas[data-thumb]").first();
    await expect.poll(async () => { const b = (await thumb.boundingBox())!; return Math.round((b.height / b.width) * 10) / 10; }).toBe(2);
  });

  test("F51-H6 se guarda en .spritefox y en .ase", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await app.click(3, 3);
    await setRatio(app, "Ancho 2:1");
    const back = await page.evaluate(() => {
      const { useApp, Engine } = (window as any).__spritefox;
      const e = useApp.getState().docs[0].engine;
      return [e.export_ase(false), e.save()].map((b: Uint8Array) => JSON.parse(Engine.open(b, 1).meta()).pixel_ratio.join(":"));
    });
    expect(back).toEqual(["2:1", "2:1"]);
  });

  test("F51-H7 al exportar se aplica, o no", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.click(3, 5);
    await setRatio(app, "Ancho 2:1");
    for (const apply of [true, false]) {
      await app.key("Alt+Shift+Meta+s");
      const dlg = page.getByRole("dialog", { name: /^Exportar/ });
      const box = dlg.getByRole("checkbox", { name: "Aplicar la relación de píxel (2:1)" });
      await expect(box).toBeChecked();
      if (!apply) await box.click();
      await expect(dlg.getByText(apply ? "64×32 px" : "32×32 px")).toBeVisible();
      const dl = page.waitForEvent("download");
      await dlg.getByRole("button", { name: "Exportar…" }).click();
      expect(size(readFileSync(await (await dl).path()))).toEqual(apply ? [64, 32] : [32, 32]);
      await expect(dlg).toBeHidden();
    }
    // La hoja, con su JSON.
    await app.command("sprite sheet");
    const dlg = page.getByRole("dialog", { name: "Exportar sprite sheet" });
    await expect(dlg.getByText("1 frame de 16×8")).toBeVisible();
    const dl = page.waitForEvent("download", (d) => d.suggestedFilename().endsWith(".png"));
    await dlg.getByRole("button", { name: "Exportar…" }).click();
    expect(size(readFileSync(await (await dl).path()))).toEqual([16, 8]);
  });

  test("F51-E1 lo que se cambia en otro diálogo lleva a él", async ({ app, page }) => {
    await app.newSprite(16, 16);
    for (const [link, title] of [
      ["Escalar…", /^Tamaño de/], ["Lienzo…", /lienzo/i], ["Cambiar…", /^Resolución de/], ["Convertir…", "Modo de color"], ["Paleta…", "Editar paleta"], ["Duración…", "Frame 1"],
    ] as const) {
      await app.command("Propiedades del sprite");
      await dialog(app).getByRole("button", { name: link }).click();
      const to = page.getByRole("dialog", { name: title });
      await expect(to, link).toBeVisible();
      await expect(dialog(app)).toBeHidden();
      await app.key("Escape");
      await expect(to).toBeHidden();
    }
    // Y el teclado sigue en la app.
    await app.key("e");
    expect(await app.state("s => s.tool")).toBe("eraser");
  });

  test("F51-E2 espejo, zoom, mosaico y polígono", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await setRatio(app, "Ancho 2:1");
    // El zoom no mueve lo que hay bajo el cursor.
    const at = await app.screen(5, 6);
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down("Meta");
    await page.mouse.wheel(0, 70);
    await page.keyboard.up("Meta");
    await page.waitForTimeout(80);
    const z = await app.screen(5, 6);
    expect(Math.abs(z.x - at.x) + Math.abs(z.y - at.y)).toBeLessThanOrEqual(2);
    await page.mouse.click(at.x, at.y);
    expect(await app.pick(5, 6)).toBe(FG);
    // Mosaico: a la izquierda del sprite está su lado derecho.
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ tiled: "x" }));
    await app.click(-1, 2);
    expect(await app.pick(15, 2)).toBe(FG);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ tiled: "none" }));
    // Polígono: se cierra pulsando en la primera esquina.
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ tool: "polygon", closedFilled: true }));
    for (const [x, y] of [[8, 8], [13, 8], [13, 13], [8, 8]]) await app.click(x, y);
    expect([await app.pick(12, 10), await app.pick(9, 12)]).toEqual([FG, "#00000000"]);
    // En espejo, el píxel (2, 12) está a la derecha.
    await app.key("b");
    await page.evaluate(() => (window as any).__spritefox.execute("view.flip"));
    await page.waitForTimeout(80);
    const box = (await page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    const p = await app.screen(2, 12);
    await page.mouse.click(box.x + box.width - (p.x - box.x), p.y);
    expect(await app.pick(2, 12)).toBe(FG);
  });

  test("F51-E3 los ejes de simetría se arrastran por píxeles", async ({ app }) => {
    await app.newSprite(16, 16);
    await setRatio(app, "Ancho 2:1");
    await app.key("Shift+Meta+h");
    const [a, b] = [await corner(app, 8, 0), await corner(app, 5, 0)];
    await dragFrom(app, { x: a.x, y: a.y - 8 }, { x: b.x, y: b.y - 8 });
    expect(await app.state("s => s.symmetry.x")).toBe(10);
    await app.click(3, 4);
    expect([await app.pick(3, 4), await app.pick(6, 4)]).toEqual([FG, FG]);
  });

  test("F51-N1 con píxeles cuadrados, exportar no pregunta por la relación", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.command("Propiedades del sprite");
    await dialog(app).getByRole("radio", { name: "Cuadrado 1:1" }).click();
    await dialog(app).getByRole("button", { name: "Cerrar" }).click();
    expect((await app.meta()).dirty).toBe(false);
    await app.key("Alt+Shift+Meta+s");
    const dlg = page.getByRole("dialog", { name: /^Exportar/ });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("checkbox")).toHaveCount(0);
  });
});
