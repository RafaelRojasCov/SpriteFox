import { test, expect, type App } from "./fixtures";
import type { Page } from "@playwright/test";

/** F42: esquinas redondeadas en rectángulos (S06). */

/** Lo pintado, una fila por línea, en unidades finas. */
const look = (app: App, w = 8, h = 8) =>
  app.page.evaluate(([w, h]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    return Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (d.engine.pick(d.frame, x, y).endsWith("00") ? "." : "#")).join("")).join(" ");
  }, [w, h]);
const field = (page: Page) => page.getByRole("toolbar", { name: "Opciones de rectángulo" }).getByLabel("Esquinas");
const corners = async (page: Page, v: number | string) => {
  await field(page).fill(String(v));
  await field(page).press("Enter");
};
const STRAIGHT = "######.. #....#.. #....#.. #....#.. #....#.. ######.. ........ ........";

test.describe("F42 Esquinas redondeadas", () => {
  test("F42-H1 el radio se elige en la barra y el rectángulo sale redondeado, en un paso", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("u");
    await expect(field(page)).toHaveValue("0");
    await app.drag([0, 0], [5, 5]);
    expect(await look(app)).toBe(STRAIGHT);
    await app.key("Meta+z");
    await corners(page, 1);
    expect(await app.axe("S06 esquinas")).toEqual([]);
    await app.drag([0, 0], [5, 5]);
    expect(await look(app)).toBe(".####... #....#.. #....#.. #....#.. #....#.. .####... ........ ........");
    await app.key("Meta+z");
    expect(await look(app)).not.toContain("#");
    await corners(page, 2);
    await app.drag([5, 5], [0, 0]);
    expect(await look(app)).toBe("..##.... .#..#... #....#.. #....#.. .#..#... ..##.... ........ ........");
  });

  test("F42-H2 con relleno, y 0 vuelve a dejarlas rectas", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("u");
    await page.getByRole("checkbox", { name: "Relleno" }).click();
    await corners(page, 2);
    await app.drag([0, 0], [7, 7]);
    expect(await look(app)).toBe("..####.. .######. ######## ######## ######## ######## .######. ..####..");
    await app.key("Meta+z");
    await corners(page, 0);
    await app.drag([0, 0], [7, 7]);
    expect(await look(app)).not.toContain(".");
  });

  test("F42-H3 por sub-píxel, el radio va en sub-píxeles", async ({ app, page }) => {
    await app.newSprite(4, 4, { sub: "2×2" });
    await app.key("u");
    const bar = page.getByRole("toolbar", { name: "Opciones de rectángulo" });
    await page.getByRole("checkbox", { name: "Relleno" }).click();
    await corners(page, 1);
    await app.drag([0, 0], [3, 3]);
    expect((await look(app)).split(" ").slice(0, 3)).toEqual(["..####..", "..####..", "########"]);
    await app.key("Meta+z");
    await bar.getByRole("radio", { name: "Sub-píxel" }).click();
    await expect(field(page)).toHaveValue("1");
    await app.drag([0, 0], [3, 3]);
    // El arrastre va de centro a centro de píxel: lo que cuenta es la esquina, de un solo sub-píxel.
    const rows = (await look(app)).split(" ");
    const first = rows.findIndex((r) => r.includes("#"));
    const cut = (r: string) => [r.indexOf("#"), r.lastIndexOf("#")];
    const [a, b] = [cut(rows[first]), cut(rows[first + 1])];
    expect([a[0] - b[0], b[1] - a[1]]).toEqual([1, 1]);
  });

  test("F42-E1 un radio enorme no pasa de medio lado", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("u");
    await page.getByRole("checkbox", { name: "Relleno" }).click();
    await corners(page, 64);
    await app.drag([0, 0], [6, 6]);
    expect(await look(app)).toBe("..###... .#####.. #######. #######. #######. .#####.. ..###... ........");
    await app.key("Meta+z");
    // De un píxel de alto, sigue siendo una línea.
    await app.drag([0, 2], [7, 2]);
    expect((await look(app)).split(" ")[2]).toBe("########");
  });

  test("F42-E2 solo está en el rectángulo, y la elipse no cambia", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("u");
    await corners(page, 3);
    await app.drag([0, 0], [7, 7]);
    await app.key("Meta+z");
    await app.key("u");
    await expect(page.getByLabel("Esquinas")).toBeHidden();
    await app.drag([0, 0], [4, 4]);
    expect(await look(app)).toBe(".###.... #...#... #...#... #...#... .###.... ........ ........ ........");
    await app.key("Meta+z");
    await app.key("b");
    await expect(page.getByLabel("Esquinas")).toBeHidden();
    await app.key("u");
    await expect(field(page)).toHaveValue("3");
  });

  test("F42-E3 con simetría y selección", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("u");
    await app.key("Shift+Meta+h");
    await corners(page, 1);
    await app.drag([0, 0], [2, 2]);
    expect(await look(app)).toBe(".#....#. #.#..#.# .#....#. ........ ........ ........ ........ ........");
    await app.key("Meta+z");
    await app.key("Shift+Meta+h");
    await app.key("m");
    await app.drag([0, 0], [1, 7]);
    await app.key("u");
    await app.drag([0, 0], [3, 3]);
    expect(await look(app)).toBe(".#...... #....... #....... .#...... ........ ........ ........ ........");
  });

  test("F42-E4 la búsqueda encuentra el rectángulo por sus esquinas", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Meta+k");
    await page.getByRole("combobox").fill("esquinas redondeadas");
    await expect(page.getByRole("option", { name: /Rectángulo/ }).first()).toBeVisible();
  });

  test("F42-N1 un radio que no vale avisa y no cambia nada", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("u");
    await corners(page, 99);
    await expect(page.getByText("Usa un valor entre 0 y 64.")).toBeVisible();
    expect(await app.state("s => s.cornerRadius")).toBe(0);
    await corners(page, "hola");
    expect(await app.state("s => s.cornerRadius")).toBe(0);
  });
});
