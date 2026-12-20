import type { Page } from "@playwright/test";
import { test, expect, FG, type App } from "./fixtures";
import { HOME, menu, native, set } from "./native";
import { png } from "./png";

const DOCS = `${HOME}/Documents`;
const at = (name: string) => `${DOCS}/${name}`;
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const plain = (color: number[], w = 4, h = 4) => [...png(w, h, () => color)];

/** Lo que se puede leer del disco, desde ya y tras reiniciar. */
async function put(page: Page, files: Record<string, number[]>) {
  const add = (f: Record<string, number[]>) => void Object.assign((window as any).__native.bytes, f);
  await page.addInitScript(add, files);
  await page.evaluate(add, files).catch(() => {}); // aún sin abrir
}

/** Reinicia la app con lo que tenía guardado, o con esta lista de recientes y nada más. */
async function restart(app: App, recent?: string[]) {
  const kept = recent
    ? { "spritefox.prefs": JSON.stringify({ guideSeen: true, recent: recent.map((name) => ({ name, path: at(name) })) }) }
    : await app.page.evaluate(() => ({ ...localStorage }));
  await app.page.addInitScript((s) => {
    localStorage.clear();
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
  }, kept as Record<string, string>);
  await app.page.reload();
  await expect(app.page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
}

const claude = (app: App, tool: string, args: object) => app.page.evaluate(([t, a]) => (window as any).__spritefox.claude(t, a), [tool, args] as const);
const open = (app: App, name: string) => claude(app, "open_file", { path: at(name) });
const save = (app: App, name: string) => claude(app, "save_file", { path: at(name) });
/** Un sprite nuevo, cuadrado. */
async function fresh(app: App, side: number) {
  await claude(app, "new_sprite", { width: side, height: side });
  await expect(app.page.getByRole("img", { name: /lienzo/i })).toBeVisible();
  await app.page.waitForTimeout(100);
}
const home = (app: App) => app.page.getByRole("tab", { name: "Inicio" }).click();

const recents = (page: Page) => page.getByRole("region", { name: "Recientes" });
const row = (page: Page, name: string) => recents(page).getByRole("button", { name: new RegExp(`^${name.replace(".", "\\.")}`) });
const thumb = (page: Page, name: string) => row(page, name).locator("img");
const reads = (app: App): Promise<string[]> => app.page.evaluate(() => (window as any).__native.reads);
const names = (app: App) => app.state<string[]>("s => s.recent.map(r => r.name)");
/** Lo que ocupa lo guardado, y de qué archivos es. */
const stored = (page: Page) => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("spritefox.thumbs") ?? "{}")).sort());

/** El tamaño de la miniatura y los colores de estos píxeles suyos. */
async function look(page: Page, name: string, ...points: [number, number][]) {
  const img = thumb(page, name);
  await expect(img).toBeVisible();
  return img.evaluate(async (el: HTMLImageElement, points) => {
    await el.decode();
    const c = document.createElement("canvas");
    [c.width, c.height] = [el.naturalWidth, el.naturalHeight];
    const ctx = c.getContext("2d")!;
    ctx.drawImage(el, 0, 0);
    return { size: [c.width, c.height], colors: points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]) };
  }, points);
}

test.describe("F60 Miniaturas de los recientes", () => {
  test.beforeEach(async ({ page }) => {
    await native(page);
    // Lecturas con un poco de espera, para ver cuántas hay a la vez, y con tope de tamaño.
    await page.addInitScript(() => {
      const n = (window as any).__native;
      const t = (window as any).__TAURI_INTERNALS__;
      const real = t.invoke;
      Object.assign(n, { sizes: {}, wait: 30, now: 0, most: 0 });
      t.invoke = async (cmd: string, args: any, o: any) => {
        if (cmd !== "file_read") return real(cmd, args, o);
        n.most = Math.max(n.most, ++n.now);
        await new Promise((r) => setTimeout(r, n.wait));
        try {
          if (args.max && n.sizes[args.path] > args.max) {
            n.reads.push(args.path);
            throw "Es demasiado grande.";
          }
          return await real(cmd, args, o);
        } finally {
          n.now--;
        }
      };
    });
  });

  test("F60-H1 al abrir un archivo, se ve entero y nítido", async ({ app, page }) => {
    await put(page, { [at("héroe.png")]: [...png(8, 4, (x) => (x < 4 ? RED : BLUE))] });
    await open(app, "héroe.png");
    await home(app);
    expect(await look(page, "héroe.png", [0, 0], [3, 3], [4, 0], [7, 3])).toEqual({ size: [8, 4], colors: [RED, RED, BLUE, BLUE] });
    const img = thumb(page, "héroe.png");
    await expect(img).toHaveCSS("image-rendering", "pixelated");
    await expect(img).toHaveCSS("object-fit", "contain");
    // La previsualización no cambia cómo se lee la fila.
    await expect(row(page, "héroe.png")).toHaveAccessibleName(`héroe.png ${at("héroe.png")}`);
    expect(await app.axe("Inicio con miniaturas")).toEqual([]);
    expect(await reads(app)).toEqual([at("héroe.png")]);
  });

  test("F60-H2 al guardar, y otra vez al guardar cambios: siempre el primer frame", async ({ app, page }) => {
    await fresh(app, 8);
    await app.click(1, 1);
    await save(app, "nave.spritefox");
    await home(app);
    const first = await look(page, "nave.spritefox", [1, 1], [5, 5]);
    expect(first).toEqual({ size: [8, 8], colors: [[0x6f, 0xcf, 0x6a, 255], [0, 0, 0, 0]] });
    expect(FG).toBe("#6fcf6aff");

    await page.getByRole("tab", { name: /nave/ }).click();
    await app.click(5, 5);
    await claude(app, "add_frame", { after: 0 });
    await claude(app, "set_pixels", { frame: 1, pixels: [{ x: 7, y: 7, color: "#ff0000" }] });
    await menu(app, "file.save");
    await expect.poll(async () => (await app.meta()).dirty).toBe(false);
    await home(app);
    await expect(thumb(page, "nave.spritefox")).toBeVisible();
    expect((await look(page, "nave.spritefox", [1, 1], [5, 5], [7, 7])).colors).toEqual([[0x6f, 0xcf, 0x6a, 255], [0x6f, 0xcf, 0x6a, 255], [0, 0, 0, 0]]);
    expect(await reads(app)).toEqual([]);
  });

  test("F60-H3 sobrevive a reiniciar, sin leer del disco", async ({ app, page }) => {
    await put(page, { [at("a.png")]: plain(RED) });
    await open(app, "a.png");
    await restart(app);
    expect((await look(page, "a.png", [1, 1])).colors).toEqual([RED]);
    await page.waitForTimeout(400);
    expect(await reads(app)).toEqual([]);
  });

  test("F60-H4 los que ya estaban en la lista la consiguen solos, de uno en uno y una vez", async ({ app, page }) => {
    const made = await page.evaluate(() => {
      const e = (window as any).__spritefox.Engine.sample(7);
      const frames = JSON.parse(e.meta()).frames.length;
      const g = e.start_gif(1, false, false);
      for (let f = 0; f < frames; f++) g.add(e, f);
      const hex = e.pick(0, 11, 23);
      return { hex, spritefox: [...e.backup()], ase: [...e.export_ase(false)], gif: [...g.finish(e, "x.gif")] };
    });
    const color = [1, 3, 5, 7].map((i) => parseInt(made.hex.slice(i, i + 2), 16));
    const kinds = ["spritefox", "ase", "gif"] as const;
    await put(page, { [at("uno.png")]: plain(BLUE), ...Object.fromEntries(kinds.map((k) => [at(`maceta.${k}`), made[k]])) });
    const list = ["uno.png", ...kinds.map((k) => `maceta.${k}`)];
    await restart(app, list);
    expect((await look(page, "uno.png", [1, 1])).colors).toEqual([BLUE]);
    for (const k of kinds) expect(await look(page, `maceta.${k}`, [11, 23]), k).toEqual({ size: [32, 32], colors: [color] });
    expect(await reads(app)).toEqual(list.map(at));
    expect(await page.evaluate(() => (window as any).__native.most)).toBe(1);
    // El orden de la lista no cambia, y no se ha abierto nada.
    expect(await names(app)).toEqual(list);
    expect(await app.state("s => s.docs.length")).toBe(0);
    await restart(app);
    await expect(recents(page).locator("img")).toHaveCount(4);
    await page.waitForTimeout(400);
    expect(await reads(app)).toEqual([]);
  });

  test("F60-E1 si no se puede leer, no es una imagen o es enorme: el icono de siempre, y no se reintenta", async ({ app, page }) => {
    await put(page, { [at("bien.png")]: plain(RED), [at("roto.png")]: [1, 2, 3], [at("enorme.gif")]: plain(RED) });
    await page.addInitScript((p) => ((window as any).__native.sizes[p] = 1e9), at("enorme.gif"));
    await restart(app, ["no está.png", "roto.png", "enorme.gif", "bien.png"]);
    await expect(thumb(page, "bien.png")).toBeVisible();
    await expect(recents(page).locator("img")).toHaveCount(1);
    expect(await app.state("s => [s.toast, s.recent.filter(r => r.missing).length]")).toEqual([null, 0]);
    await expect(recents(page).getByText("No se encuentra el archivo")).toHaveCount(0);
    await restart(app);
    await expect(thumb(page, "bien.png")).toBeVisible();
    await page.waitForTimeout(400);
    expect(await reads(app)).toEqual([]);
    // Al pulsarlo, lo de siempre; y si otro día se abre, ya la tiene.
    await row(page, "no está.png").click();
    await expect(recents(page).getByText("No se encuentra el archivo")).toHaveCount(1);
    await put(page, { [at("roto.png")]: plain(BLUE) });
    await row(page, "roto.png").click();
    // Se abre en su pestaña cuando se ha leído: volver antes no serviría.
    await expect(page.getByRole("tab", { name: "roto" })).toBeVisible();
    await home(app);
    expect((await look(page, "roto.png", [1, 1])).colors).toEqual([BLUE]);
  });

  test("F60-E2 se borra cuando el archivo sale de la lista", async ({ app, page }) => {
    const list = Array.from({ length: 9 }, (_, i) => `${i + 1}.png`);
    await put(page, Object.fromEntries(list.map((n) => [at(n), plain(RED)])));
    for (const n of list) await open(app, n);
    await home(app);
    await expect(recents(page).locator("img")).toHaveCount(8);
    expect(await stored(page)).toEqual(list.slice(1).map(at));
    // Quitado a mano: deja de estar, el archivo ya no existe.
    await page.evaluate((p) => {
      const s = (window as any).__spritefox.useApp;
      s.setState({ recent: s.getState().recent.map((r: any) => (r.path === p ? { ...r, missing: true } : r)) });
    }, at("5.png"));
    await recents(page).getByRole("button", { name: "Quitar de la lista" }).click();
    expect(await stored(page)).toEqual([2, 3, 4, 6, 7, 8, 9].map((n) => at(`${n}.png`)));
  });

  test("F60-E3 con el almacenamiento lleno, los ajustes y guardar siguen funcionando", async ({ app, page }) => {
    await put(page, { [at("a.png")]: plain(RED), [at("b.png")]: plain(BLUE) });
    await open(app, "a.png");
    expect(await stored(page)).toEqual([at("a.png")]);
    // A partir de ahora no cabe ni una letra más.
    await page.evaluate(() => {
      const real = Storage.prototype.setItem;
      const used = () => Object.entries(localStorage).reduce((n, [k, v]) => n + k.length + v.length, 0);
      const max = used();
      Storage.prototype.setItem = function (k, v) {
        if (used() - (this.getItem(k)?.length ?? -k.length) + v.length > max) throw new DOMException("No cabe", "QuotaExceededError");
        real.call(this, k, v);
      };
    });
    await open(app, "b.png");
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem("spritefox.prefs")!).recent.map((r: any) => r.name));
    expect(prefs).toEqual(["b.png", "a.png"]);
    expect(await app.state("s => s.toast")).toBe(null);
    await fresh(app, 8);
    await save(app, "c.spritefox");
    expect(await names(app)).toEqual(["c.spritefox", "b.png", "a.png"]);
    expect(await app.state("s => [s.toast, s.dialog]")).toEqual([null, null]);
    // Esta vez, todas se siguen viendo.
    await home(app);
    await expect(recents(page).locator("img")).toHaveCount(3);
  });

  test("F60-E4 al escribir encima de un reciente, se actualiza", async ({ app, page }) => {
    await put(page, { [at("a.png")]: plain(RED) });
    await open(app, "a.png");
    await fresh(app, 4);
    await put(page, { [at("a.png")]: plain([0, 0, 0, 255]) }); // lo que se va a escribir
    await claude(app, "export_png", { path: at("a.png") });
    await home(app);
    expect((await look(page, "a.png", [1, 1])).colors).toEqual([[0, 0, 0, 255]]);
  });

  test("F60-E5 grande o con píxeles 2:1: pequeña y con sus proporciones", async ({ app, page }) => {
    await put(page, { [at("ancho.png")]: [...png(300, 100, (x) => (x < 150 ? RED : BLUE))] });
    await open(app, "ancho.png");
    await fresh(app, 8);
    await app.click(2, 1);
    await page.evaluate(() => (window as any).__spritefox.useApp.getState().docs.at(-1).engine.set_pixel_ratio(2, 1));
    await save(app, "doble.spritefox");
    await home(app);
    expect(await look(page, "ancho.png", [0, 0], [47, 31], [48, 0], [95, 31])).toEqual({ size: [96, 32], colors: [RED, RED, BLUE, BLUE] });
    const green = [0x6f, 0xcf, 0x6a, 255];
    expect(await look(page, "doble.spritefox", [3, 1], [4, 1], [5, 1], [6, 1])).toEqual({ size: [16, 8], colors: [[0, 0, 0, 0], green, green, [0, 0, 0, 0]] });
    expect(await page.evaluate(() => localStorage.getItem("spritefox.thumbs")!.length)).toBeLessThan(5000);
  });

  test("F60-E6 mientras se edita no se lee nada; al volver a Inicio, sigue", async ({ app, page }) => {
    const list = Array.from({ length: 6 }, (_, i) => `${i + 1}.png`);
    await put(page, Object.fromEntries(list.map((n) => [at(n), plain(RED)])));
    await page.addInitScript(() => ((window as any).__native.wait = 300));
    await restart(app, list);
    await expect(thumb(page, "1.png")).toBeVisible();
    await app.openSample();
    await page.waitForTimeout(400);
    const n = (await reads(app)).length;
    expect(n).toBeLessThan(6);
    await page.waitForTimeout(400);
    expect((await reads(app)).length).toBe(n);
    await set(app, { wait: 0 });
    await home(app);
    await expect(recents(page).locator("img")).toHaveCount(6);
    expect(await reads(app)).toEqual(list.map(at));
  });

  test("F60-N1 lo guardado, estropeado: Inicio se abre igual", async ({ app, page }) => {
    await put(page, { [at("a.png")]: plain(RED) });
    for (const bad of ["{", "[1]", "null", JSON.stringify({ [at("a.png")]: 5 }), JSON.stringify({ [at("a.png")]: "javascript:1" })]) {
      await restart(app, ["a.png"]);
      // Con la suya ya guardada: si aún la está leyendo, la app escribe encima de lo estropeado.
      await expect(thumb(page, "a.png")).toBeVisible();
      await page.evaluate((v) => localStorage.setItem("spritefox.thumbs", v), bad);
      await restart(app);
      expect((await look(page, "a.png", [1, 1])).colors, bad).toEqual([RED]);
    }
  });
});
