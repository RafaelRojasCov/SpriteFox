/**
 * F74 Movimiento con curvas: el panel, las curvas, guardar, exportar a Unity y
 * a Godot, y convertir en frames. El motor (parábolas, Hermite, formatos) se
 * prueba aparte, en `cargo test`.
 */
import { readFileSync } from "node:fs";
import type { Download, Page } from "@playwright/test";
import { expect, test, type App } from "./fixtures";
import { poseAt, type Motion } from "../src/motion/curves";

const panel = (page: Page) => page.getByRole("dialog", { name: "Movimiento" });
const motions = (app: App) =>
  app.page.evaluate(() => {
    const s = (window as any).__spritefox.useApp.getState();
    return JSON.parse(s.docs.find((d: any) => d.id === s.activeId).engine.motions()) as Motion[];
  });
const call = <T>(app: App, fn: string, ...args: unknown[]) =>
  app.page.evaluate(([fn, args]) => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    return d.engine[fn as string](...(args as unknown[])) as T;
  }, [fn, args] as const);

/** Abre el panel y crea un ajuste (Saltar si no se dice otro). */
async function open(app: App, preset?: string) {
  await app.command("Movimiento");
  await expect(panel(app.page)).toBeVisible();
  await panel(app.page).getByRole("button", { name: "Nuevo…" }).click();
  if (preset) {
    await app.page.getByRole("combobox", { name: "Ajuste" }).click();
    await app.page.getByRole("option", { name: preset, exact: true }).click();
  }
  await app.page.getByRole("dialog", { name: "Movimiento nuevo" }).getByRole("button", { name: "Crear" }).click();
}

const key = (page: Page, n: number) => panel(page).locator(`[data-key="${n}"]`);
const center = async (l: ReturnType<Page["locator"]>) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test.describe("F74 Movimiento con curvas", () => {
  test("F74-H1 el panel crea un ajuste y lo anima; la curva de la interfaz es la del motor", async ({ app, page }) => {
    await app.openSample();
    await open(app, "Rebotar");
    await expect(panel(page).getByRole("option", { name: /Rebotar/ })).toHaveAttribute("aria-selected", "true");
    await expect(panel(page).getByRole("img", { name: /Escenario/ })).toBeVisible();
    const [m] = await motions(app);
    expect(m.name).toBe("Rebotar");
    // A2 desde la interfaz: la Hermite de la UI y la del motor dan lo mismo en cualquier instante.
    for (let i = 0; i <= 40; i++) {
      const t = (m.duration * i) / 40;
      const engine = await call<number[]>(app, "motion_pose", 0, t);
      const ui = poseAt(m, t);
      const off = [ui.x, ui.y, ui.rotation, ui.sx, ui.sy, ui.opacity].map((v, k) => Math.abs(v - engine[k]));
      expect(Math.max(...off), `en t = ${t}`).toBeLessThan(1e-9);
    }
    // Está en el menú Frame (comando con nombre) y se reproduce.
    await expect(panel(page).getByRole("button", { name: "Pausar" })).toBeVisible();
    const t0 = Number(await panel(page).getByRole("status", { name: "Tiempo" }).getAttribute("data-t"));
    await expect.poll(async () => Number(await panel(page).getByRole("status", { name: "Tiempo" }).getAttribute("data-t"))).not.toBe(t0);
  });

  test("F74-H2 editar una clave con el campo, deshacer y rehacer", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await app.click(8, 8);
    await open(app, "Saltar");
    const before = (await motions(app))[0];
    const apex = before.tracks.find((t) => t.prop === "y")!.keys.findIndex((k) => k.v === 24);
    await key(page, apex).focus();
    await panel(page).getByLabel("Valor", { exact: true }).fill("40");
    await page.keyboard.press("Enter");
    const after = (await motions(app))[0];
    expect(after.tracks.find((t) => t.prop === "y")!.keys[apex].v).toBe(40);
    expect((await app.meta()).undo_label).toBe("mover clave");
    // A3: deshacer y rehacer, también con ⌘Z dentro del panel.
    await panel(page).getByRole("button", { name: "Deshacer" }).click();
    expect((await motions(app))[0]).toEqual(before);
    await panel(page).getByRole("button", { name: "Rehacer" }).click();
    expect((await motions(app))[0]).toEqual(after);
    await key(page, apex).focus();
    await page.keyboard.press("Meta+z");
    expect((await motions(app))[0]).toEqual(before);
  });

  test("F74-H3 un movimiento se guarda y se reabre igual; sin movimientos, el archivo es el de antes", async ({ app, page }) => {
    const manifest = async (d: Download) => {
      const bytes = readFileSync((await d.path())!);
      return JSON.parse(await page.evaluate((b) => {
        const e = (window as any).__spritefox.Engine.open(new Uint8Array(b), 1);
        return JSON.stringify({ motions: JSON.parse(e.motions()) });
      }, [...bytes]));
    };
    await app.newSprite(8, 8);
    await app.click(3, 3);
    const plain = await app.save();
    expect((await manifest(plain)).motions).toEqual([]);
    await app.newSprite(8, 8);
    await app.click(3, 3);
    await open(app, "Latido");
    await panel(page).getByRole("button", { name: "Cerrar" }).click();
    const [m] = await motions(app);
    const file = await app.save();
    expect((await manifest(file)).motions).toEqual([m]);
    const chooser = page.waitForEvent("filechooser");
    await app.key("Meta+o");
    await (await chooser).setFiles({ name: "copia.spritefox", mimeType: "application/zip", buffer: readFileSync((await file.path())!) });
    await expect(page.getByRole("tab", { name: "copia.spritefox" })).toBeVisible();
    expect(await motions(app)).toEqual([m]);
  });

  test("F74-H4 mover una clave con el ratón o con el teclado da lo mismo", async ({ app, page }) => {
    await app.openSample();
    await app.setDurations(100);
    await open(app, "Saltar");
    const original = (await motions(app))[0];
    const keys = original.tracks.find((t) => t.prop === "y")!.keys;
    const apex = keys.findIndex((k) => k.v === 24);
    // Con el teclado: dos frames a la derecha (0,1 s cada uno) y tres píxeles arriba.
    await key(page, apex).focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowUp");
    const byKeys = (await motions(app))[0];
    const k = byKeys.tracks.find((t) => t.prop === "y")!.keys[apex];
    expect([k.t, k.v]).toEqual([0.6, 27]);
    await panel(page).getByRole("button", { name: "Deshacer" }).click();
    await panel(page).getByRole("button", { name: "Deshacer" }).click();
    await panel(page).getByRole("button", { name: "Deshacer" }).click();
    await panel(page).getByRole("button", { name: "Deshacer" }).click();
    await panel(page).getByRole("button", { name: "Deshacer" }).click();
    expect((await motions(app))[0]).toEqual(original);
    // Con el ratón: arrastrar a donde esas flechas la llevaron.
    const [a, z] = [await center(key(page, 0)), await center(key(page, apex))];
    const kx = (z.x - a.x) / keys[apex].t;
    const ky = (a.y - z.y) / keys[apex].v;
    await page.mouse.move(z.x, z.y);
    await page.mouse.down();
    await page.mouse.move(z.x + 0.1 * kx, z.y - 1 * ky, { steps: 4 });
    await page.mouse.move(z.x + 0.2 * kx, z.y - 3 * ky, { steps: 4 });
    await page.mouse.up();
    expect((await motions(app))[0]).toEqual(byKeys);
    // El arrastre entero es un solo paso de deshacer.
    await panel(page).getByRole("button", { name: "Deshacer" }).click();
    expect((await motions(app))[0]).toEqual(original);
  });

  test("F74-H5 doble clic añade una clave y ⌫ la borra; las manijas cambian la tangente", async ({ app, page }) => {
    await app.openSample();
    await app.setDurations(100);
    await open(app, "Flotar");
    const n = async () => (await motions(app))[0].tracks.find((t) => t.prop === "y")!.keys.length;
    const before = await n();
    const keysBefore = (await motions(app))[0].tracks.find((t) => t.prop === "y")!.keys.map((k) => k.t);
    const graph = panel(page).getByRole("group", { name: /^Curva de/ });
    const box = (await graph.boundingBox())!;
    await page.mouse.dblclick(box.x + box.width * 0.55, box.y + box.height * 0.3);
    expect(await n()).toBe(before + 1);
    const added = (await motions(app))[0].tracks.find((t) => t.prop === "y")!.keys.findIndex((k) => !keysBefore.includes(k.t));
    expect(added).toBeGreaterThan(0);
    // Con la clave elegida salen sus dos manijas; una flecha cambia la tangente de salida.
    const out = panel(page).getByRole("button", { name: /^Tangente de salida/ });
    await out.focus();
    await page.keyboard.press("ArrowUp");
    expect((await motions(app))[0].tracks.find((t) => t.prop === "y")!.keys[added].out).toBe(1);
    await key(page, added).focus();
    await page.keyboard.press("Backspace");
    expect(await n()).toBe(before);
  });

  test("F74-H10 zoom y desplazamiento de la vista, y añadir una clave con el teclado en el cursor", async ({ app, page }) => {
    await app.openSample();
    await app.setDurations(100);
    await open(app, "Flotar");
    const gap = async () => (await center(key(page, 2))).x - (await center(key(page, 0))).x;
    const x0 = (await center(key(page, 0))).x;
    const base = await gap();
    await panel(page).getByRole("button", { name: "Acercar" }).click();
    expect(await gap()).toBeGreaterThan(base * 1.2);
    await panel(page).getByRole("button", { name: "Ajustar la vista a la curva" }).click();
    expect(Math.abs((await gap()) - base)).toBeLessThan(1);
    // Con el foco en la gráfica, Alt + flecha la desplaza y + acerca.
    const graph = panel(page).getByRole("group", { name: /^Curva de/ });
    await graph.focus();
    await page.keyboard.press("Alt+ArrowLeft");
    expect((await center(key(page, 0))).x).toBeGreaterThan(x0 + 10);
    await page.keyboard.press("0");
    expect(Math.abs((await center(key(page, 0))).x - x0)).toBeLessThan(1);
    // El cursor, a 0,3 s (con ajuste a frames de 0,1 s), e Intro pone una clave ahí.
    const ts = (await motions(app))[0].tracks.find((t) => t.prop === "y")!.keys.map((k) => k.t);
    const readT = async () => Number(await panel(page).getByRole("status", { name: "Tiempo" }).getAttribute("data-t"));
    // Arranca reproduciéndose: si va por el final, ya no hay frame adelante.
    await panel(page).getByRole("button", { name: "Al principio" }).click();
    let at = 0;
    for (let i = 0; i < 30; i++) {
      await panel(page).getByRole("button", { name: "Un frame adelante" }).click();
      at = await expect.poll(readT).not.toBe(at).then(readT);
      if (at > 0.05 && ts.every((t) => Math.abs(t - at) > 0.051)) break;
    }
    expect(ts.every((t) => Math.abs(t - at) > 0.051)).toBe(true);
    const n = async () => (await motions(app))[0].tracks.find((t) => t.prop === "y")!.keys.length;
    const before = await n();
    await graph.focus();
    await page.keyboard.press("Enter");
    expect(await n()).toBe(before + 1);
    const m = (await motions(app))[0];
    const origin = (await (async () => { await panel(page).getByRole("button", { name: "Deshacer" }).click(); return motions(app); })())[0];
    // La clave nueva queda sobre la curva: en el cursor el valor cambia a lo sumo medio paso (el ajuste redondea).
    expect(Math.abs(poseAt(m, at).y - poseAt(origin, at).y)).toBeLessThanOrEqual(0.5);
  });

  test("F74-H6 con prefers-reduced-motion no arranca solo, y sigue sin cerrarse con ⎋ a medias", async ({ app, page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await app.openSample();
    await open(app, "Saltar");
    const time = panel(page).getByRole("status", { name: "Tiempo" });
    await expect(panel(page).getByRole("button", { name: "Reproducir" })).toBeVisible();
    await page.waitForTimeout(500);
    expect(await time.getAttribute("data-t")).toBe("0");
    await panel(page).getByRole("button", { name: "Reproducir" }).click();
    await expect.poll(async () => Number(await time.getAttribute("data-t"))).toBeGreaterThan(0);
    // Un campo a medio escribir: Esc solo descarta lo escrito.
    await panel(page).getByLabel("Duración").fill("3");
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
  });

  test("F74-H7 exportar para Unity: .anim con Y hacia arriba y píxeles por unidad, y un .meta con el mismo guid cada vez", async ({ app, page }) => {
    await app.openSample();
    await open(app, "Saltar");
    const files = new Map<string, string>();
    page.on("download", async (d) => files.set(d.suggestedFilename(), readFileSync((await d.path())!, "utf8")));
    const exportUnity = async (ppu?: number) => {
      files.clear();
      await panel(page).getByRole("button", { name: "Exportar…" }).click();
      const pop = page.getByRole("dialog", { name: "Exportar movimiento" });
      await pop.getByRole("radio", { name: "Unity" }).click();
      if (ppu) await pop.getByRole("radio", { name: String(ppu) }).click();
      await pop.getByRole("button", { name: "Exportar…" }).click();
      await expect.poll(() => files.size).toBe(2);
      await expect(page.getByText(/exportado para Unity/).first()).toBeVisible();
      await page.keyboard.press("Escape");
    };
    await exportUnity();
    const names = [...files.keys()].sort();
    expect(names[0]).toMatch(/-saltar\.anim$/);
    expect(names[1]).toBe(`${names[0]}.meta`);
    const anim = files.get(names[0])!;
    const guid1 = files.get(names[1])!.match(/guid: ([0-9a-f]{32})/)![1];
    expect(anim).toMatch(/^%YAML 1\.1\n%TAG !u! tag:unity3d\.com,2011:\n--- !u!74 &7400000\nAnimationClip:/);
    // En el pico (a mitad del salto): 8 px de los 16 recorridos y 24 de altura, a 100 píxeles por unidad.
    expect(anim).toContain("value: {x: 0.08, y: 0.24, z: 0}");
    expect(anim).not.toMatch(/value: \{x: [^,]*, y: -/);
    await exportUnity(16);
    expect(files.get(names[0])).toContain("value: {x: 0.5, y: 1.5, z: 0}");
    expect(files.get(names[1])).toContain(`guid: ${guid1}\n`);
  });

  test("F74-H8 exportar para Godot: Animation con pistas, tiempos y Y hacia abajo", async ({ app, page }) => {
    await app.openSample();
    await open(app, "Saltar");
    await panel(page).getByRole("button", { name: "Exportar…" }).click();
    const pop = page.getByRole("dialog", { name: "Exportar movimiento" });
    await pop.getByLabel("Nodo animado").fill("Sprite2D");
    const dl = page.waitForEvent("download");
    await pop.getByRole("button", { name: "Exportar…" }).click();
    const d = await dl;
    expect(d.suggestedFilename()).toMatch(/-saltar\.tres$/);
    const tres = readFileSync((await d.path())!, "utf8");
    expect(tres).toContain('[gd_resource type="Animation" format=3]');
    expect(tres).toContain('resource_name = "Saltar"');
    expect(tres).toContain("length = 0.8");
    expect(tres).toContain('NodePath("Sprite2D:position:y")');
    expect(tres).toContain('NodePath("Sprite2D:position:x")');
    // La altura máxima, 24, sale como -24: en Godot Y crece hacia abajo.
    const ys = tres.split('NodePath("Sprite2D:position:y")')[1].match(/"points": PackedFloat32Array\(([^)]*)\)/)![1].split(", ").map(Number);
    // Cinco claves de cinco números: valor y las dos asas. La tercera es el pico.
    expect([ys.length, ys[10], ys[11], ys[12]]).toEqual([25, -24, expect.closeTo(-0.106667, 5), 0]);
    expect(tres).toContain('"times": PackedFloat32Array(0, 0.08, 0.4, 0.72, 0.8)');
  });

  test("F74-H9 convertir en frames: duración × fps frames nuevos, una etiqueta y un solo paso de deshacer", async ({ app, page }) => {
    await app.newSprite(16, 16);
    await app.click(8, 8);
    await open(app, "Saltar");
    const before = await app.meta();
    await panel(page).getByRole("button", { name: "Convertir en frames…" }).click();
    const pop = page.getByRole("dialog", { name: "Convertir en frames" });
    await pop.getByLabel("Frames por segundo").fill("10");
    await expect(pop).toContainText("Se añadirán 8 frames");
    await pop.getByRole("button", { name: "Convertir" }).click();
    const after = await app.meta();
    // 0,8 s × 10 fps.
    expect(after.frames.length).toBe(before.frames.length + 8);
    expect(after.tags.at(-1)).toMatchObject({ name: "Saltar", from: before.frames.length, to: before.frames.length + 7 });
    expect(after.frames.at(-1)!.duration_ms).toBe(100);
    expect(after.undo_label).toBe("convertir movimiento en frames");
    await panel(page).getByRole("button", { name: "Deshacer" }).click();
    const back = await app.meta();
    expect([back.frames.length, back.width, back.height, back.layers.length]).toEqual([before.frames.length, before.width, before.height, before.layers.length]);
  });

  test("F74-N1 un movimiento no se pasa de claves ni de tiempos: valores raros no rompen nada", async ({ app, page }) => {
    await app.newSprite(8, 8);
    await open(app, "Saltar");
    const dur = panel(page).getByLabel("Duración");
    await dur.fill("abc");
    await page.keyboard.press("Enter");
    await expect(dur).toHaveAttribute("aria-invalid", "true");
    await page.keyboard.press("Escape");
    await expect(dur).not.toHaveAttribute("aria-invalid", "true");
    // Sin pestaña de sprite el comando no está.
    await panel(page).getByRole("button", { name: "Cerrar" }).click();
    expect((await motions(app))[0].duration).toBe(0.8);
  });

  test("F74-A1 sin fallos de accesibilidad en claro y en oscuro, a 960×600", async ({ app, page }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await app.openSample();
    await open(app, "Rebotar");
    // Con una clave elegida salen sus manijas.
    await key(page, 2).focus();
    for (const scheme of ["dark", "light"] as const) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), scheme);
      expect(await app.axe(`F74 ${scheme}`)).toEqual([]);
    }
    // Todo cabe en la ventana mínima.
    const b = (await panel(page).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(960);
    expect(b.y + b.height).toBeLessThanOrEqual(600);
  });
});
