import { test, expect, type App } from "./fixtures";
import { readFileSync } from "node:fs";

const groups = (app: App) => app.state<{ name: string; start: number }[]>("s => s.docs.find(d => d.id === s.activeId).meta.palette_groups.map(({ name, start }) => ({ name, start }))");
const swatch = (app: App, i: number) => app.page.getByRole("complementary", { name: "Color" }).getByRole("button", { name: new RegExp(`^Color ${i},`) });

async function group(app: App, name: string, from?: number) {
  if (from !== undefined) await swatch(app, from).click();
  await app.page.getByRole("button", { name: "Nuevo grupo de colores" }).click();
  const pop = app.page.getByRole("dialog", { name: "Nuevo grupo de colores" });
  await pop.getByLabel("Nombre").fill(name);
  await pop.getByRole("button", { name: "Crear grupo" }).click();
  await expect(pop).toBeHidden();
}

test.describe("F19 Grupos de la paleta", () => {
  test("F19-H1 crear, plegar, renombrar, ordenar y quitar", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const pal = (await app.meta()).palette;
    await group(app, "Piel", 4);
    await group(app, "Hojas", 10);
    expect(await groups(app)).toEqual([{ name: "Piel", start: 4 }, { name: "Hojas", start: 10 }]);
    expect((await app.meta()).palette).toEqual(pal);
    // Plegar
    const head = page.getByRole("button", { name: /^Piel/ });
    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "false");
    await expect(swatch(app, 5)).toBeHidden();
    await expect(swatch(app, 10)).toBeVisible();
    await head.click();
    // Renombrar
    await page.getByRole("button", { name: "Opciones del grupo Piel" }).click();
    const pop = page.getByRole("dialog", { name: "Grupo Piel" });
    expect(await app.axe("F19")).toEqual([]);
    await pop.getByLabel("Nombre").fill("Cara");
    await page.keyboard.press("Enter");
    expect((await groups(app))[0].name).toBe("Cara");
    // Bajar: sus colores van con él
    await page.getByRole("dialog").getByRole("button", { name: "Bajar" }).click();
    expect((await groups(app)).map((g) => g.name)).toEqual(["Hojas", "Cara"]);
    expect((await app.meta()).palette.slice(-6)).toEqual(pal.slice(4, 10));
    // Quitar
    await page.getByRole("dialog").getByRole("button", { name: "Quitar el grupo" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    expect((await groups(app)).map((g) => g.name)).toEqual(["Hojas"]);
    expect((await app.meta()).palette).toHaveLength(pal.length);
    await app.key("Meta+z");
    expect((await groups(app)).map((g) => g.name)).toEqual(["Hojas", "Cara"]);
  });

  test("F19-H2 arrastrar un color a otro grupo, sin elegirlo ni cambiar píxeles", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const pal = (await app.meta()).palette;
    await group(app, "Piel", 4);
    await swatch(app, 0).click();
    const fg = await app.state("s => s.fg");
    const a = (await swatch(app, 1).boundingBox())!;
    const b = (await swatch(app, 6).boundingBox())!;
    await page.mouse.move(a.x + 11, a.y + 11);
    await page.mouse.down();
    await page.mouse.move(b.x + 4, b.y + 11, { steps: 8 });
    await page.mouse.up();
    expect(await app.state("s => s.fg")).toBe(fg);
    expect(await groups(app)).toEqual([{ name: "Piel", start: 3 }]);
    expect((await app.meta()).palette.slice(0, 7)).toEqual([pal[0], pal[2], pal[3], pal[4], pal[5], pal[1], pal[6]]);
    // Un clic normal sigue eligiendo color.
    await swatch(app, 2).click();
    expect(await app.state("s => s.fg")).toBe(pal[3].slice(0, 7));
  });

  test("F19-H3 un grupo vacío recibe colores, y con el teclado desde Editar paleta", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const n = (await app.meta()).palette.length;
    await group(app, "Metal");
    await expect(page.getByText("Vacío. Arrastra aquí un color.")).toBeVisible();
    await app.page.evaluate(() => (window as any).__spritefox.useApp.setState({ fg: "#123456" }));
    await page.getByRole("button", { name: "Opciones del grupo Metal" }).click();
    await page.getByRole("button", { name: "Añadir el color frontal", exact: true }).click();
    await page.keyboard.press("Escape");
    expect((await app.meta()).palette.at(-1)).toBe("#123456ff");
    expect(await groups(app)).toEqual([{ name: "Metal", start: n }]);
    await swatch(app, n - 1).click();
    await app.key("F4");
    const dlg = page.getByRole("dialog", { name: "Editar paleta" });
    expect(await app.axe("S11")).toEqual([]);
    // El último sin grupo: «después» lo pasa al grupo.
    await dlg.getByRole("button", { name: "Mover después" }).click();
    expect(await groups(app)).toEqual([{ name: "Metal", start: n - 1 }]);
    await dlg.getByRole("combobox", { name: "Grupo" }).click();
    await page.getByRole("option", { name: "Sin grupo" }).click();
    expect(await groups(app)).toEqual([{ name: "Metal", start: n }]);
  });

  test("F19-H4 los grupos se guardan con el sprite", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await group(app, "Piel", 4);
    const dl = page.waitForEvent("download");
    await app.key("Meta+s");
    const path = await (await dl).path();
    const chooser = page.waitForEvent("filechooser");
    await app.key("Meta+o");
    await (await chooser).setFiles({ name: "copia.spritefox", mimeType: "application/zip", buffer: readFileSync(path) });
    await expect(page.getByRole("tab", { name: "copia.spritefox" })).toBeVisible();
    expect(await groups(app)).toEqual([{ name: "Piel", start: 4 }]);
  });
});
