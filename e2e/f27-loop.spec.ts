import { test, expect, type App } from "./fixtures";

/** F27: sección de loop (F2). */

const tags = async (app: App) => (await app.meta()).tags.map((t) => [t.name, t.from, t.to]);
const frameHeader = (app: App, n: number) => app.page.getByRole("button", { name: new RegExp(`^Frame ${n}\\b`) });

/** Los frames por los que pasa la reproducción durante un rato. */
async function played(app: App) {
  const seen = new Set<number>();
  for (let i = 0; i < 20; i++) {
    seen.add((await app.doc()).frame);
    await app.page.waitForTimeout(40);
  }
  return [...seen].sort();
}

async function five(app: App) {
  await app.newSprite(8, 8);
  for (let i = 0; i < 4; i++) await app.key("Alt+n");
  await app.setDurations(60);
}

/** Elige los frames del `a` al `b` (desde 1). */
async function choose(app: App, a: number, b: number) {
  await frameHeader(app, a).click();
  await frameHeader(app, b).click({ modifiers: ["Shift"] });
  expect((await app.doc()).range).toEqual([a - 1, b - 1]);
}

test.describe("F27 Sección de loop", () => {
  test("F27-H1 F2 marca los frames elegidos, y solo se reproducen esos", async ({ app, page }) => {
    await five(app);
    await choose(app, 2, 4);
    await app.key("F2");
    expect(await tags(app)).toEqual([["Loop", 1, 3]]);
    await expect(page.getByText("Sección de loop: frames 2 a 4", { exact: true })).toBeVisible();
    await app.key("Enter");
    expect(await played(app)).toEqual([1, 2, 3]);
    await app.key("Enter");
    // Otra vez F2 con los mismos frames: fuera. Y deshacer la devuelve.
    await choose(app, 2, 4);
    await app.key("F2");
    expect(await tags(app)).toEqual([]);
    await app.key("Meta+z");
    expect(await tags(app)).toEqual([["Loop", 1, 3]]);
  });

  test("F27-E1 con otros frames, se mueve en vez de crear otra", async ({ app }) => {
    await five(app);
    await choose(app, 1, 2);
    await app.key("F2");
    await choose(app, 3, 5);
    await app.key("F2");
    expect(await tags(app)).toEqual([["Loop", 2, 4]]);
    await app.key("Meta+z");
    expect(await tags(app)).toEqual([["Loop", 0, 1]]);
  });

  test("F27-E2 sin varios frames elegidos, F2 la quita", async ({ app }) => {
    await five(app);
    await choose(app, 1, 2);
    await app.key("F2");
    await frameHeader(app, 5).click();
    await app.key("F2");
    expect(await tags(app)).toEqual([]);
  });

  test("F27-E3 ponerla durante la reproducción se nota al momento", async ({ app }) => {
    await five(app);
    await choose(app, 1, 2);
    await app.key("Enter");
    await app.key("F2");
    await app.page.waitForTimeout(150);
    expect(await played(app)).toEqual([0, 1]);
    await app.key("F2");
    await expect.poll(() => played(app)).toEqual([0, 1, 2, 3, 4]);
    await app.key("Enter");
  });

  test("F27-E4 gana a otra etiqueta que esté en los mismos frames", async ({ app }) => {
    await app.openSample(); // «Mecer», en los 4
    await choose(app, 2, 3);
    await app.key("F2");
    await app.key("Enter");
    const seen = new Set([...(await played(app)), ...(await played(app))]);
    await app.key("Enter");
    expect([...seen].sort()).toEqual([1, 2]);
  });

  test("F27-E5 desde el menú del frame", async ({ app, page }) => {
    await five(app);
    await choose(app, 2, 3);
    await frameHeader(app, 2).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Sección de loop con estos frames/ }).click();
    expect(await tags(app)).toEqual([["Loop", 1, 2]]);
    await frameHeader(app, 5).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Quitar la sección de loop/ }).click();
    expect(await tags(app)).toEqual([]);
  });

  test("F27-E6 tras hacer clic en un frame o en un cel, ↩ reproduce y para", async ({ app, page }) => {
    await five(app);
    for (const target of [frameHeader(app, 2), page.getByRole("gridcell", { name: /, frame 4,/ })]) {
      await target.click();
      await app.key("Enter");
      expect(await app.state("s => s.playing")).toBe(true);
      await page.waitForTimeout(200);
      await app.key("Enter");
      expect(await app.state("s => s.playing")).toBe(false);
    }
  });

  test("F27-E7 con dos etiquetas en los mismos frames se leen las dos, y las capas siguen casando con sus cels", async ({ app, page }) => {
    await app.openSample();
    await choose(app, 2, 3);
    await app.key("F2");
    const box = async (name: RegExp, role: "button" | "gridcell" = "button") => (await page.getByRole(role, { name }).first().boundingBox())!;
    const [mecer, loop] = [await box(/^Etiqueta Mecer/), await box(/^Etiqueta Loop/)];
    expect(loop.y).toBeGreaterThanOrEqual(mecer.y + mecer.height);
    const row = (await page.getByRole("list", { name: "Capas" }).getByText("Maceta").boundingBox())!;
    const cel = await box(/^Maceta, frame 1,/, "gridcell");
    expect(Math.abs(row.y + row.height / 2 - (cel.y + cel.height / 2))).toBeLessThan(3);
  });

  test("F27-N1 sin nada elegido ni sección puesta, dice cómo se hace", async ({ app, page }) => {
    await five(app);
    await app.key("F2");
    await expect(page.getByText(/^Para marcar el loop, elige antes varios frames/)).toBeVisible();
    expect(await tags(app)).toEqual([]);
  });
});
