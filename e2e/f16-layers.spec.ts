import { test, expect, FG, type App } from "./fixtures";

const RED = "#ff0000ff";
const setFg = (app: App, hex: string) => app.page.evaluate((c) => (window as any).__spritefox.useApp.setState({ fg: c }), hex);
/** Color del píxel (x, y) de una sola capa. */
const on = (app: App, layer: number, x: number, y: number) =>
  app.page.evaluate(([l, x, y]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((o: any) => o.id === s.activeId);
    const px = d.engine.copy_selection(l, d.frame);
    const [rx, ry, rw] = d.engine.copied_rect();
    const i = ((y - ry) * rw + (x - rx)) * 4;
    return "#" + [...px.slice(i, i + 4)].map((v: number) => v.toString(16).padStart(2, "0")).join("");
  }, [layer, x, y] as const);

/** Dos capas: verde en (2, 2) abajo y rojo en (3, 2) arriba, las dos elegidas. */
async function twoLayers(app: App) {
  await app.newSprite(12, 12);
  await app.click(2, 2);
  await app.key("Shift+n");
  await setFg(app, "#ff0000");
  await app.click(3, 2);
  const [a, b] = (await app.meta()).layers.map((l) => l.id);
  await app.page.getByRole("list", { name: "Capas" }).getByText("Capa 1").click({ modifiers: ["Shift"] });
  expect(await app.state("s => s.docs[0].layers")).toEqual([b, a]);
  return [a, b];
}

test.describe("F16 Varias capas a la vez", () => {
  test("F16-H1 mover lo seleccionado mueve todas las elegidas, en un paso", async ({ app }) => {
    const [a, b] = await twoLayers(app);
    await app.key("m");
    await app.drag([1, 1], [4, 4]);
    await app.drag([2, 3], [6, 7]);
    await app.key("Enter");
    await app.key("Meta+d");
    expect([await on(app, a, 6, 6), await on(app, b, 7, 6)]).toEqual([FG, RED]);
    expect(await app.pick(2, 2)).toBe("#00000000");
    await app.key("Meta+z");
    await app.key("Meta+z");
    await app.key("Meta+d");
    expect([await on(app, a, 2, 2), await on(app, b, 3, 2)]).toEqual([FG, RED]);
  });

  test("F16-H2 la herramienta Mover y voltear actúan en todas", async ({ app }) => {
    const [a, b] = await twoLayers(app);
    await app.key("v");
    await app.drag([8, 8], [9, 10]);
    expect([await on(app, a, 3, 4), await on(app, b, 4, 4)]).toEqual([FG, RED]);
    await app.key("Shift+h");
    expect([await on(app, a, 8, 4), await on(app, b, 7, 4)]).toEqual([FG, RED]);
  });

  test("F16-H3 copiar varias y pegar en otro frame: cada una en su capa", async ({ app }) => {
    const [a, b] = await twoLayers(app);
    await app.key("Meta+a");
    await app.key("Meta+c");
    await expect(app.page.getByText(/Copiado: 12×12 px de 2 capas/)).toBeVisible();
    await app.page.evaluate(() => (window as any).__spritefox.execute("frame.newEmpty"));
    expect((await app.meta()).frames).toHaveLength(2);
    await app.key("Meta+v");
    await app.key("Enter");
    await app.key("Meta+d");
    expect((await app.meta()).layers).toHaveLength(2);
    expect([await on(app, a, 2, 2), await on(app, b, 3, 2)]).toEqual([FG, RED]);
  });

  test("F16-H4 pegar varias en otro sprite crea sus capas", async ({ app }) => {
    await twoLayers(app);
    await app.key("Meta+a");
    await app.key("Meta+c");
    await app.newSprite(12, 12);
    await app.key("Meta+v");
    await app.key("Enter");
    const m = await app.meta();
    expect(m.layers.map((l) => l.name)).toEqual(["Capa 1", "Capa 1", "Capa 2"]);
    expect([await app.pick(2, 2), await app.pick(3, 2)]).toEqual([FG, RED]);
    await app.key("Meta+z");
    expect((await app.meta()).layers).toHaveLength(1);
  });

  test("F16-E1 una bloqueada se queda y se avisa; cortar vacía las demás", async ({ app }) => {
    const [a, b] = await twoLayers(app);
    await app.page.evaluate((id) => {
      const w = window as any;
      const d = w.__spritefox.useApp.getState().docs[0];
      d.engine.layer_set(id, JSON.stringify({ locked: true }));
      w.__spritefox.useApp.setState((s: any) => ({ docs: s.docs.map((x: any) => ({ ...x, meta: JSON.parse(x.engine.meta()) })) }));
    }, a);
    await app.key("v");
    await app.drag([8, 8], [9, 8]);
    await expect(app.page.getByText("Una capa bloqueada u oculta se queda donde está")).toBeVisible();
    expect([await on(app, a, 2, 2), await on(app, b, 4, 2)]).toEqual([FG, RED]);
    await app.key("Meta+a");
    await app.key("Meta+x");
    await app.key("Meta+d");
    expect([await on(app, a, 2, 2), await on(app, b, 4, 2)]).toEqual([FG, "#00000000"]);
  });
});
