import { readFileSync } from "node:fs";
import { test, expect, type App } from "./fixtures";
import { png } from "./png";

const manager = (app: App) => app.page.getByRole("dialog", { name: "Paletas", exact: true });
const open = async (app: App) => {
  await app.page.getByRole("button", { name: /^Paletas\./ }).click();
  await expect(manager(app)).toBeVisible();
};
const pal = async (app: App) => (await app.meta()).palette;
const mine = (app: App) => app.state<{ name: string; colors: string[]; groups: { name: string; start: number }[] }[]>("s => s.palettes.map(({ name, colors, groups }) => ({ name, colors, groups }))");
const GAME_BOY = ["#0f380fff", "#306230ff", "#8bac0fff", "#9bbc0fff"];
const setPalette = (app: App, colors: string[]) => app.page.evaluate((c) => {
  const w = (window as any).__spritefox;
  const s = w.useApp.getState();
  const d = s.docs.find((x: any) => x.id === s.activeId);
  d.engine.palette_load(c.join("\n"), "[]");
  w.useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
}, colors);
/** El primer Esc puede cerrar solo la etiqueta del botón que tiene el foco. */
const close = (app: App) => expect(async () => {
  await app.page.keyboard.press("Escape");
  await expect(manager(app)).toBeHidden({ timeout: 300 });
}).toPass();
async function save(app: App, name: string) {
  await manager(app).getByRole("button", { name: "Guardar esta" }).click();
  const dlg = app.page.getByRole("dialog", { name: "Guardar en mis paletas" });
  await dlg.getByLabel("Nombre").fill(name);
  await dlg.getByLabel("Nombre").press("Enter");
  await expect(manager(app)).toBeVisible();
}

test.describe("F35 Gestor de paletas", () => {
  test("F35-H1 usar una incluida, y deshacer desde el aviso", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const before = await pal(app);
    await open(app);
    expect(await app.axe("gestor")).toEqual([]);
    await manager(app).getByRole("button", { name: /^Game Boy/ }).click();
    await expect(manager(app)).toBeHidden();
    expect(await pal(app)).toEqual(GAME_BOY);
    await expect(page.getByRole("button", { name: "Paletas. Game Boy" })).toBeVisible();
    await page.getByRole("button", { name: "Deshacer", exact: true }).click();
    expect(await pal(app)).toEqual(before);
  });

  test("F35-H2 guardar la mía, con sus grupos, y usarla en otro sprite", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await setPalette(app, ["#112233", "#445566", "#778899"]);
    await page.getByRole("button", { name: /^Color 1,/ }).click();
    await page.getByRole("button", { name: "Nuevo grupo de colores" }).click();
    await page.getByRole("dialog").getByLabel("Nombre").fill("Piel");
    await page.getByRole("button", { name: "Crear grupo" }).click();
    await open(app);
    await save(app, "Jardín");
    expect(await mine(app)).toEqual([{ name: "Jardín", colors: ["#112233", "#445566", "#778899"], groups: [{ name: "Piel", start: 1 }] }]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Paletas. Jardín" })).toBeVisible();
    await app.newSprite(8, 8);
    await expect(page.getByRole("button", { name: /^Paletas\. Paleta/ })).toBeVisible();
    await open(app);
    await manager(app).getByRole("button", { name: /^Jardín, 3 colores/ }).click();
    expect(await pal(app)).toEqual(["#112233ff", "#445566ff", "#778899ff"]);
    await expect(page.getByRole("region", { name: "Grupo Piel" })).toBeVisible();
    // Sigue ahí al volver a abrir SpriteFox.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.palettes")!)[0].name)).toBe("Jardín");
  });

  test("F35-H3 renombrar, duplicar, poner los colores del sprite y borrar (y recuperar)", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await setPalette(app, ["#112233", "#445566"]);
    await open(app);
    await save(app, "Jardín");
    const options = async (name: string) => {
      await manager(app).getByRole("button", { name: `Opciones de ${name}`, exact: true }).click();
      const d = page.getByRole("dialog", { name, exact: true });
      await expect(d).toBeVisible();
      return d;
    };
    let d = await options("Jardín");
    expect(await app.axe("opciones")).toEqual([]);
    await d.getByLabel("Nombre").fill("Bosque");
    await d.getByLabel("Nombre").press("Enter");
    expect((await mine(app)).map((p) => p.name)).toEqual(["Bosque"]);
    d = await options("Bosque");
    await d.getByRole("button", { name: "Duplicar" }).click();
    expect((await mine(app)).map((p) => p.name)).toEqual(["Bosque 2", "Bosque"]);
    await close(app);
    await setPalette(app, ["#aabbcc"]);
    await open(app);
    d = await options("Bosque");
    await d.getByRole("button", { name: "Poner los colores del sprite" }).click();
    expect((await mine(app))[1].colors).toEqual(["#aabbcc"]);
    d = await options("Bosque 2");
    await d.getByRole("button", { name: "Borrar" }).click();
    expect((await mine(app)).map((p) => p.name)).toEqual(["Bosque"]);
    await page.getByRole("button", { name: "Recuperar", exact: true }).click();
    expect((await mine(app)).map((p) => p.name)).toEqual(["Bosque 2", "Bosque"]);
  });

  test("F35-H4 añadir los colores de una sin repetir", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await setPalette(app, ["#000000", "#8bac0f"]);
    await open(app);
    await manager(app).getByRole("button", { name: "Opciones de Game Boy" }).click();
    await page.getByRole("button", { name: "Añadir sus colores al sprite" }).click();
    expect(await pal(app)).toEqual(["#000000ff", "#8bac0fff", "#0f380fff", "#306230ff", "#9bbc0fff"]);
    await app.key("Meta+z");
    expect(await pal(app)).toHaveLength(2);
  });

  test("F35-H5 importar varias a la vez y exportar una", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const before = await pal(app);
    await open(app);
    const chooser = page.waitForEvent("filechooser");
    await manager(app).getByRole("button", { name: "Importar…" }).click();
    await (await chooser).setFiles([
      { name: "dos.hex", mimeType: "text/plain", buffer: Buffer.from("ff8000\n00ff00\n") },
      { name: "foto.png", mimeType: "image/png", buffer: png(2, 1, (x) => [x * 255, 7, 7, 255]) },
    ]);
    await expect.poll(() => mine(app)).toEqual([
      { name: "dos", colors: ["#ff8000", "#00ff00"], groups: [] },
      { name: "foto", colors: ["#000707", "#ff0707"], groups: [] },
    ]);
    expect(await pal(app)).toEqual(before); // el sprite no cambia
    if (!(await manager(app).isVisible())) await open(app);
    await manager(app).getByRole("button", { name: "Opciones de dos" }).click();
    const dl = page.waitForEvent("download");
    await page.getByRole("button", { name: "Exportar…" }).click();
    const file = await dl;
    expect(file.suggestedFilename()).toBe("dos.gpl");
    expect(readFileSync((await file.path())!).toString()).toMatch(/^GIMP Palette\nName: dos\n[\s\S]*255 128 +0\t/);
  });

  test("F35-H6 una paleta con los colores del dibujo, del más usado al que menos", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const use = (c: string) => page.evaluate((x) => (window as any).__spritefox.useApp.setState({ fg: x }), c);
    await use("#ff0000");
    await app.click(0, 0);
    await use("#0000ff");
    await app.drag([1, 1], [4, 1]);
    await open(app);
    await manager(app).getByRole("button", { name: "Del dibujo…" }).click();
    const dlg = page.getByRole("dialog", { name: "Guardar en mis paletas" });
    await dlg.getByRole("button", { name: "Guardar paleta" }).click();
    expect((await mine(app))[0].colors).toEqual(["#0000ff", "#ff0000"]);
  });

  test("F35-H7 rampa del frontal al de fondo, detrás del frontal", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await setPalette(app, ["#000000", "#ff0000", "#00ff00"]);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ fg: "#000000", bg: "#ffffff" }));
    await open(app);
    await manager(app).getByRole("button", { name: "Rampa…" }).click();
    const dlg = page.getByRole("dialog", { name: "Rampa entre dos colores" });
    expect(await app.axe("rampa")).toEqual([]);
    await dlg.getByLabel("Colores, con los dos extremos").fill("4");
    await dlg.getByRole("button", { name: "Añadir a la paleta" }).click();
    await expect(dlg).toBeHidden();
    const p = await pal(app);
    expect(p).toHaveLength(6);
    expect([p[0], p[3], p[4], p[5]]).toEqual(["#000000ff", "#ffffffff", "#ff0000ff", "#00ff00ff"]);
    // Dos grises, cada uno más claro.
    const v = p.slice(0, 4).map((c) => parseInt(c.slice(1, 3), 16));
    expect(v).toEqual([...v].sort((a, b) => a - b));
    expect(p[1].slice(1, 3)).toBe(p[1].slice(5, 7));
    await app.key("Meta+z");
    expect(await pal(app)).toHaveLength(3);
  });

  test("F35-E1 buscar sin acentos, y moverse con las flechas", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await open(app);
    await save(app, "Jardín");
    const q = manager(app).getByLabel("Buscar paleta");
    await q.fill("jardin");
    await expect(manager(app).getByRole("button", { name: /^Jardín,/ })).toBeVisible();
    await expect(manager(app).getByRole("button", { name: /^Game Boy,/ })).toBeHidden();
    await q.fill("nada de nada");
    await expect(manager(app).getByText("Ninguna paleta se llama así.")).toBeVisible();
    await q.fill("");
    await q.press("ArrowDown");
    await expect(manager(app).getByRole("button", { name: /^Jardín,/ })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(manager(app).getByRole("button", { name: /^Blanco y negro/ })).toBeFocused();
    await page.keyboard.press("Enter");
    expect(await pal(app)).toEqual(["#000000ff", "#ffffffff"]);
  });

  test("F35-E2 en indexado avisa, y los píxeles pasan al color más parecido", async ({ app, page }) => {
    await app.newSprite(8, 8, { mode: "Indexado", bg: "Negro" });
    await open(app);
    await expect(manager(app).getByText(/cada píxel pasa al color más parecido/)).toBeVisible();
    await manager(app).getByRole("button", { name: /^Game Boy/ }).click();
    expect(await app.pick(1, 1)).toBe(GAME_BOY[0]);
    await expect(page.getByRole("button", { name: "Paletas. Game Boy" })).toBeVisible();
  });

  test("F35-N1 sin nada dibujado, un archivo que no es paleta, y dos colores iguales", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await open(app);
    await manager(app).getByRole("button", { name: "Del dibujo…" }).click();
    await expect(page.getByText("El dibujo está vacío: aún no tiene colores.").first()).toBeVisible();
    const chooser = page.waitForEvent("filechooser");
    await manager(app).getByRole("button", { name: "Importar…" }).click();
    await (await chooser).setFiles({ name: "notas.hex", mimeType: "text/plain", buffer: Buffer.from("hola") });
    await expect(page.getByText(/^No se pudo importar notas\.hex\./).first()).toBeVisible();
    expect(await mine(app)).toEqual([]);
    await page.evaluate(() => (window as any).__spritefox.useApp.setState({ fg: "#ff0000", bg: "#ff0000", paletteManager: "ramp" }));
    const dlg = page.getByRole("dialog", { name: "Rampa entre dos colores" });
    await expect(dlg.getByText(/son iguales/)).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Añadir a la paleta" })).toBeDisabled();
  });
});
