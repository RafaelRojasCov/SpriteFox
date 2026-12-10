import { test, expect, type App } from "./fixtures";

const list = (app: App) => app.page.getByRole("list", { name: "Capas" });
const row = (app: App, name: string) => list(app).getByRole("button", { name, exact: true });
/** «Capa 1 (Capa 2 Capa 3)»: de abajo arriba, los grupos entre paréntesis. */
const tree = (app: App) => app.state<string>(`s => {
  const ls = s.docs.find(d => d.id === s.activeId).meta.layers;
  const walk = (p) => ls.filter(l => l.parent === p).map(l => l.kind === "group" ? "(" + walk(l.id) + ")" : l.name).join(" ");
  return walk(null);
}`);

async function three(app: App) {
  await app.newSprite(8, 8);
  await app.key("Shift+n");
  await app.key("Shift+n");
}

async function drag(app: App, name: string, to: { name: string; at: number; dx?: number }) {
  const a = (await row(app, name).boundingBox())!;
  const b = (await row(app, to.name).boundingBox())!;
  const x = a.x + 30;
  await app.page.mouse.move(x, a.y + 12);
  await app.page.mouse.down();
  await app.page.mouse.move(x + (to.dx ?? 0) / 2, a.y + 20, { steps: 3 });
  await app.page.mouse.move(x + (to.dx ?? 0), b.y + 24 * to.at, { steps: 5 });
  await app.page.mouse.up();
}

test.describe("F21 Grupos de capas y modos de fusión", () => {
  test("F21-H1 agrupar, plegar, deshacer el grupo", async ({ app, page }) => {
    await three(app);
    await row(app, "Capa 2").click({ modifiers: ["Shift"] });
    await app.key("Meta+g");
    expect(await tree(app)).toBe("Capa 1 (Capa 2 Capa 3)");
    await expect(row(app, "Grupo 1")).toHaveAttribute("aria-current", "true");
    expect(await app.axe("F21")).toEqual([]);
    // Plegar con el ratón y con el teclado
    await page.getByRole("button", { name: "Plegar Grupo 1" }).click();
    await expect(row(app, "Capa 3")).toBeHidden();
    await row(app, "Grupo 1").focus();
    await page.keyboard.press("ArrowRight");
    await expect(row(app, "Capa 3")).toBeVisible();
    // Plegarlo con una capa de dentro activa elige el grupo
    await row(app, "Capa 3").click();
    await page.getByRole("button", { name: "Plegar Grupo 1" }).click();
    await expect(row(app, "Grupo 1")).toHaveAttribute("aria-current", "true");
    await app.key("Shift+Meta+g");
    expect(await tree(app)).toBe("Capa 1 Capa 2 Capa 3");
    await app.key("Meta+z");
    await app.key("Meta+z");
    expect(await tree(app)).toBe("Capa 1 Capa 2 Capa 3");
    await expect(list(app).getByRole("listitem")).toHaveCount(3);
  });

  test("F21-H2 arrastrar capas a un grupo, dentro de él y fuera", async ({ app }) => {
    await three(app);
    await app.key("Meta+g");
    expect(await tree(app)).toBe("Capa 1 Capa 2 (Capa 3)");
    // Al centro de la fila del grupo
    await drag(app, "Capa 1", { name: "Grupo 1", at: 0.5 });
    expect(await tree(app)).toBe("Capa 2 (Capa 3 Capa 1)");
    // Justo debajo del grupo, recto: la primera de dentro
    await drag(app, "Capa 2", { name: "Capa 1", at: 0 });
    expect(await tree(app)).toBe("(Capa 3 Capa 1 Capa 2)");
    // Al final del todo y hacia la izquierda: fuera
    await drag(app, "Capa 2", { name: "Capa 3", at: 1, dx: -20 });
    expect(await tree(app)).toBe("Capa 2 (Capa 3 Capa 1)");
    // El grupo entero viaja con lo suyo
    await drag(app, "Grupo 1", { name: "Capa 2", at: 1 });
    expect(await tree(app)).toBe("(Capa 3 Capa 1) Capa 2");
    await app.key("Meta+z");
    expect(await tree(app)).toBe("Capa 2 (Capa 3 Capa 1)");
  });

  test("F21-H3 el modo de fusión se elige en las propiedades y se combina con el grupo", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const px = () => page.evaluate(() => {
      const w = (window as any).__spritefox, s = w.useApp.getState(), d = s.docs.find((x: any) => x.id === s.activeId);
      return d.engine.pick(0, 2, 2);
    });
    const paint = async (color: string) => {
      await page.evaluate((c) => (window as any).__spritefox.useApp.setState({ fg: c, tool: "pencil" }), color);
      await app.click(2, 2);
    };
    await paint("#ff8000");
    await app.key("Shift+n");
    await paint("#80ff80");
    await app.key("Shift+p");
    const dlg = page.getByRole("dialog", { name: "Propiedades de capa" });
    await dlg.getByRole("combobox", { name: "Modo de fusión" }).click();
    expect(await page.getByRole("option").count()).toBe(19);
    await page.getByRole("option", { name: "Multiplicar" }).click();
    expect(await app.axe("S14")).toEqual([]);
    await dlg.getByRole("button", { name: "Aplicar" }).click();
    expect(await px()).toBe("#808000ff");
    await expect(row(app, "Capa 2")).toHaveAccessibleDescription(/modo multiplicar/);
    // Un grupo con su modo; combinarlo no cambia lo que se ve.
    await app.key("Meta+g");
    await app.key("Shift+p");
    const g = page.getByRole("dialog", { name: "Propiedades del grupo" });
    await g.getByRole("combobox", { name: "Modo de fusión" }).click();
    await page.getByRole("option", { name: "Diferencia" }).click();
    await g.getByRole("button", { name: "Aplicar" }).click();
    expect(await px()).toBe("#7f7f80ff");
    await app.key("Shift+Meta+e");
    expect(await tree(app)).toBe("Capa 1 Capa 2");
    expect(await px()).toBe("#7f7f80ff");
  });

  test("F21-E1 un grupo no se pinta; bloqueado u oculto, sus capas tampoco", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await app.key("Shift+n");
    await app.key("Meta+g");
    const before = await app.state("s => s.docs.find(d => d.id === s.activeId).meta.revision");
    await app.key("b");
    await app.click(1, 1);
    expect(await app.state("s => s.docs.find(d => d.id === s.activeId).meta.revision")).toBe(before);
    await page.getByRole("button", { name: "Bloquear Grupo 1" }).click();
    await row(app, "Capa 2").click();
    const locked = await app.state("s => s.docs.find(d => d.id === s.activeId).meta.revision");
    await app.click(1, 1);
    expect(await app.state("s => s.docs.find(d => d.id === s.activeId).meta.revision")).toBe(locked);
    // Dentro de sí mismo no cabe, aunque se suelte ahí.
    await drag(app, "Grupo 1", { name: "Capa 2", at: 1 });
    expect(await tree(app)).toBe("Capa 1 (Capa 2)");
  });
});
