/**
 * F72b · Completar las vistas con IA, más los avisos de las salidas (lienzo chico, capa bloqueada).
 * Sin red y sin claves: el transporte es de mentira, como en F73.
 */
import { expect, test, type App } from "./fixtures";
import type { Page } from "@playwright/test";

/** Transporte de mentira; `window.__reply(prompt)` decide la respuesta y `window.__gate` la retrasa. */
async function fake(app: App, key = true, vision = true) {
  await app.page.evaluate(([k, v]) => {
    const w = window as any;
    const log = (w.__ai = { chats: 0, images: 0, cancelled: [] as number[], prompts: [] as string[], pending: new Map<number, (e: Error) => void>() });
    const info = (id: string, name: string, host: string, img: boolean) => ({ id, name, host, chat: true, vision: v as boolean, image: img, needs_key: true, has_key: k as boolean, consent: true, error: null });
    w.__spritefox.ai.setTransport({
      available: true,
      status: async () => [info("claude", "Claude", "api.anthropic.com", false), info("openai", "OpenAI", "api.openai.com", true)],
      setKey: async () => {}, deleteKey: async () => {}, consent: async () => {}, models: async () => ["m1"],
      chat: async (job: number, _p: string, _m: string, _u: unknown, args: { prompt: string }) => {
        log.chats++;
        log.prompts.push(args.prompt);
        if (w.__gate) await new Promise<void>((res, rej) => { log.pending.set(job, rej); w.__gate.then(res); });
        return w.__reply(args.prompt);
      },
      image: async () => { log.images++; return { png: await w.__png(), mime: "image/png" }; },
      cancel: async (job: number) => { log.cancelled.push(job); log.pending.get(job)?.(new Error("cancelado")); },
    });
  }, [key, vision] as const);
  await app.page.evaluate(() => (window as any).__spritefox.ai.refreshProviders());
}

/** Respuesta de mentira para las caras pedidas en el prompt. `mode` rompe algo a propósito. */
const reply = (page: Page, mode: "good" | "size" | "color" | "json" | "silhouette") =>
  page.evaluate((m) => {
    (window as any).__reply = (prompt: string) => {
      if (m === "json") return "esto no es json";
      const views: Record<string, number[][]> = {};
      for (const [, key, rows, cols] of prompt.matchAll(/(back|left|right|top|bottom): (\d+) filas de (\d+) columnas/g)) {
        let r = Number(rows), c = Number(cols);
        if (m === "size" && key === "back") r -= 1;
        views[key] = Array.from({ length: r }, (_, y) => Array.from({ length: c }, () => (m === "color" ? 999 : m === "silhouette" && key === "back" && y === 0 ? -1 : 0)));
      }
      return JSON.stringify({ views });
    };
  }, mode);

/** Imágenes de mentira para el proveedor que solo genera imágenes. */
const pngs = (page: Page, mode: "margin" | "opaque" | "empty") =>
  page.evaluate((m) => {
    (window as any).__png = async () => {
      const c = document.createElement("canvas");
      c.width = 96; c.height = 96;
      const g = c.getContext("2d")!;
      if (m === "opaque") { g.fillStyle = "#c04030"; g.fillRect(0, 0, 96, 96); }
      if (m === "margin") {
        // Con margen transparente; el objeto (8×8 con la esquina de arriba a la izquierda cortada) ocupa el centro.
        g.fillStyle = "#c04030"; g.fillRect(24, 24, 48, 48);
        g.clearRect(24, 24, 24, 24);
      }
      const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), "image/png"));
      const u = new Uint8Array(await b.arrayBuffer());
      let t = ""; u.forEach((v) => (t += String.fromCharCode(v)));
      return btoa(t);
    };
  }, mode);

const rect = (app: App) =>
  app.page.evaluate(() => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const st = JSON.stringify({ tool: "pencil", color: "#d94a3dff", size: 1, shape: "square", angle: 0, unit: "pixel", pixel_perfect: false, filled: false });
    for (let y = 2; y < 10; y++) for (let x = 4; x < 12; x++) { if (x >= 8 && y < 6) continue; d.engine.stroke_begin(d.layer, 0, st, x, y); d.engine.stroke_end(); }
  });

const drawn = (page: Page) => page.evaluate(() => { const v = (window as any).__p3.session().voxel; return [0, 1, 2, 3, 4, 5].map((i) => v.is_drawn(i)); });
const viewBytes = (page: Page, f: number) => page.evaluate((i) => Array.from((window as any).__p3.session().voxel.view(i) ?? []), f);

async function ready(app: App) {
  await app.newSprite(16, 16);
  await rect(app);
  await fake(app);
  await app.command("De píxel a 3D");
  await expect(app.page.getByRole("dialog", { name: "De píxel a 3D" })).toBeVisible();
}
const ws = (app: App) => app.page.getByRole("dialog", { name: "De píxel a 3D" });
const dlg = (app: App) => app.page.getByRole("dialog", { name: "Completar las vistas con IA" });
async function ask(app: App) {
  await ws(app).getByTestId("p3-ai").click();
  await expect(dlg(app)).toBeVisible();
  await dlg(app).getByTestId("p3-ai-ask").click();
}

test.describe("F72b · Vistas con IA", () => {
  test("F72b-A1 el botón y el comando existen; sin proveedor llevan a Ajustes › Proveedores de IA", async ({ app }) => {
    await app.newSprite(16, 16);
    await rect(app);
    await fake(app, false);
    await app.key("Meta+k");
    await app.page.keyboard.type("Completar las vistas 3D con IA");
    await expect(app.page.getByRole("option", { name: /Completar las vistas 3D con IA/ })).toContainText("IA requerida");
    await app.page.keyboard.press("Enter");
    await expect(app.page.getByRole("dialog", { name: "Proveedores de IA" })).toBeVisible();
    await app.page.keyboard.press("Escape");
    await app.command("De píxel a 3D");
    await expect(ws(app).getByTestId("p3-ai")).toContainText("Completar las vistas con IA");
    await ws(app).getByTestId("p3-ai").click();
    await expect(app.page.getByRole("dialog", { name: "Proveedores de IA" })).toBeVisible();
    expect(await app.page.evaluate(() => (window as any).__ai.chats)).toBe(0);
  });

  test("F72b-A2 una respuesta válida completa las vistas y se deshace de una vez", async ({ app }) => {
    await ready(app);
    await reply(app.page, "good");
    expect(await drawn(app.page)).toEqual([true, false, false, false, false, false]);
    await ask(app);
    await expect(dlg(app).getByTestId("p3-ai-preview")).toBeVisible();
    // La propuesta aún no toca nada.
    expect(await drawn(app.page)).toEqual([true, false, false, false, false, false]);
    await dlg(app).getByTestId("p3-ai-accept").click();
    await expect(dlg(app)).toHaveCount(0);
    expect(await drawn(app.page)).toEqual([true, true, true, true, true, true]);
    await app.page.keyboard.press("Meta+z");
    expect(await drawn(app.page)).toEqual([true, false, false, false, false, false]);
    await app.page.keyboard.press("Meta+Shift+z");
    expect(await drawn(app.page)).toEqual([true, true, true, true, true, true]);
  });

  for (const [mode, msg] of [["size", /debía medir/], ["color", /./], ["json", /./], ["silhouette", /no cuadra con el frente/]] as const) {
    test(`F72b-A3 una respuesta inválida (${mode}) avisa y no cambia nada`, async ({ app }) => {
      await ready(app);
      await reply(app.page, mode);
      await ask(app);
      await expect(dlg(app).getByTestId("p3-ai-error")).toContainText(msg);
      expect(await drawn(app.page)).toEqual([true, false, false, false, false, false]);
      await dlg(app).getByRole("button", { name: "Cancelar" }).click();
      await app.page.keyboard.press("Meta+z");
      expect(await drawn(app.page)).toEqual([true, false, false, false, false, false]);
    });
  }

  test("F72b-A4 cancelar, cerrar el espacio o cambiar de pestaña a mitad no aplican nada", async ({ app }) => {
    await ready(app);
    await reply(app.page, "good");
    // Cancelar.
    await app.page.evaluate(() => { (window as any).__gate = new Promise((r) => ((window as any).__open = r)); });
    await ask(app);
    await expect.poll(() => app.page.evaluate(() => (window as any).__ai.chats)).toBe(1);
    await dlg(app).getByRole("button", { name: "Cancelar" }).click();
    await expect(dlg(app)).toHaveCount(0);
    await expect.poll(() => app.page.evaluate(() => (window as any).__ai.cancelled.length)).toBeGreaterThan(0);
    await app.page.evaluate(() => (window as any).__open());
    await app.page.waitForTimeout(100);
    expect(await drawn(app.page)).toEqual([true, false, false, false, false, false]);
    // Cerrar el espacio.
    await app.page.evaluate(() => { (window as any).__gate = new Promise((r) => ((window as any).__open = r)); });
    await ask(app);
    await expect.poll(() => app.page.evaluate(() => (window as any).__ai.chats)).toBe(2);
    await app.page.evaluate(() => (window as any).__p3.useP3.setState({ open: false, session: null }));
    await app.page.evaluate(() => (window as any).__open());
    await app.page.waitForTimeout(100);
    await expect(dlg(app)).toHaveCount(0);
    // Cambiar de pestaña: el modelo recordado del primer sprite sigue sin vistas.
    await app.command("De píxel a 3D");
    await app.page.evaluate(() => { (window as any).__gate = new Promise((r) => ((window as any).__open = r)); });
    await ask(app);
    await expect.poll(() => app.page.evaluate(() => (window as any).__ai.chats)).toBe(3);
    await app.page.evaluate(() => {
      const u = (window as any).__spritefox.useApp;
      u.setState({ activeId: "otro" });
    });
    await app.page.evaluate(() => (window as any).__open());
    await app.page.waitForTimeout(100);
    await expect(dlg(app).getByTestId("p3-ai-preview")).toHaveCount(0);
    await app.page.evaluate(() => {
      const u = (window as any).__spritefox.useApp;
      u.setState({ activeId: u.getState().docs[0].id });
    });
    expect(await app.page.evaluate(() => (window as any).__p3.session()?.voxel.is_drawn(1) ?? false)).toBe(false);
  });

  test("F72b-A5 no pisa una vista dibujada a mano salvo que se marque", async ({ app }) => {
    await ready(app);
    await reply(app.page, "good");
    // Una vista izquierda hecha a mano.
    await app.page.evaluate(() => {
      const v = (window as any).__p3.session().voxel;
      const w = v.view_w(2), h = v.view_h(2);
      const px = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) px.set([10, 200, 10, 255], i * 4);
      v.set_view(2, px);
      (window as any).__p3.useP3.setState((s: any) => ({ rev: s.rev + 1 }));
    });
    const mine = await viewBytes(app.page, 2);
    await ws(app).getByTestId("p3-ai").click();
    const left = dlg(app).getByRole("checkbox", { name: "Izquierda" });
    await expect(left).not.toBeChecked();
    await dlg(app).getByTestId("p3-ai-ask").click();
    await dlg(app).getByTestId("p3-ai-accept").click();
    expect(await viewBytes(app.page, 2)).toEqual(mine);
    expect((await drawn(app.page)).slice(1)).toEqual([true, true, true, true, true]);
    // Marcada: se reemplaza, avisando antes.
    await ws(app).getByTestId("p3-ai").click();
    await dlg(app).getByRole("checkbox", { name: "Izquierda" }).click();
    await dlg(app).getByTestId("p3-ai-ask").click();
    await expect(dlg(app).getByText("Reemplaza lo dibujado")).toBeVisible();
    await dlg(app).getByTestId("p3-ai-accept").click();
    expect(await viewBytes(app.page, 2)).not.toEqual(mine);
  });

  test("F72b-A6 teclado, accesibilidad en claro y oscuro a 960×600", async ({ app }) => {
    await app.page.setViewportSize({ width: 960, height: 600 });
    await ready(app);
    await reply(app.page, "good");
    await ws(app).getByTestId("p3-ai").focus();
    await app.page.keyboard.press("Enter");
    await expect(dlg(app)).toBeVisible();
    await expect(dlg(app).getByTestId("p3-ai-ask")).toBeFocused();
    for (const theme of ["dark", "light"]) {
      await app.page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
      await app.page.waitForTimeout(100);
      expect(await app.axe(`vistas ia ${theme}`)).toEqual([]);
    }
    await app.page.keyboard.press("Enter");
    await expect(dlg(app).getByTestId("p3-ai-preview")).toBeVisible();
    expect(await app.axe("vistas ia vista previa")).toEqual([]);
    await app.page.screenshot({ path: "test-results/f72b-preview.png" });
    await app.page.keyboard.press("Escape");
    await expect(dlg(app)).toHaveCount(0);
    await expect(ws(app)).toBeVisible();
  });

  test("F72b-M1 una imagen más grande que el lienzo avisa y ofrece agrandarlo", async ({ app }) => {
    await ready(app);
    await app.page.evaluate(() => (window as any).__p3.setP3({ size: 32 }));
    const n = (await app.meta()).layers.length;
    await ws(app).getByRole("button", { name: "Añadir como capa" }).click();
    const fit = app.page.getByRole("alertdialog", { name: "La imagen no cabe en el lienzo" });
    await expect(fit).toBeVisible();
    await app.page.keyboard.press("Escape");
    await expect(fit).toHaveCount(0);
    await expect(ws(app)).toBeVisible();
    await ws(app).getByRole("button", { name: "Añadir como capa" }).click();
    await fit.getByTestId("p3-fit-cancel").click();
    expect((await app.meta()).layers.length).toBe(n);
    expect((await app.meta()).width).toBe(16);
    await ws(app).getByRole("button", { name: "Añadir como capa" }).click();
    await app.page.getByTestId("p3-fit-grow").click();
    const m = await app.meta();
    expect(m.width).toBe(32);
    expect(m.layers.length).toBe(n + 1);
  });

  test("F72b-M2 «Crear giros» sobre una capa bloqueada avisa y no crea", async ({ app }) => {
    await ready(app);
    await app.page.evaluate(() => {
      const s = (window as any).__spritefox.useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      d.engine.layer_set(d.layer, JSON.stringify({ locked: true }));
      (window as any).__spritefox.useApp.setState((st: any) => ({ docs: st.docs.map((x: any) => ({ ...x, meta: JSON.parse(x.engine.meta()) })) }));
    });
    const frames = (await app.meta()).frames.length;
    await ws(app).getByRole("button", { name: "Crear giros" }).click();
    await expect(app.page.getByText(/capa activa está bloqueada/).first()).toBeVisible();
    expect((await app.meta()).frames.length).toBe(frames);
    await expect(ws(app)).toBeVisible();
  });

  test("F72b-I1 proveedor solo de imágenes: se dice cuántas peticiones, y con margen entra", async ({ app }) => {
    await app.newSprite(16, 16);
    await rect(app);
    await fake(app, true, false);
    await pngs(app.page, "margin");
    await app.command("De píxel a 3D");
    await ws(app).getByTestId("p3-ai").click();
    await expect(dlg(app).getByTestId("p3-ai-count")).toContainText("se harán 5 peticiones");
    await dlg(app).getByTestId("p3-ai-ask").click();
    await expect(dlg(app).getByTestId("p3-ai-preview")).toBeVisible();
    expect(await app.page.evaluate(() => (window as any).__ai.images)).toBe(5);
    await dlg(app).getByTestId("p3-ai-accept").click();
    expect(await drawn(app.page)).toEqual([true, true, true, true, true, true]);
  });

  for (const mode of ["opaque", "empty"] as const) {
    test(`F72b-I2 imagen ${mode}: se rechaza con una sola petición y sin cambios`, async ({ app }) => {
      await app.newSprite(16, 16);
      await rect(app);
      await fake(app, true, false);
      await pngs(app.page, mode);
      await app.command("De píxel a 3D");
      await ws(app).getByTestId("p3-ai").click();
      await dlg(app).getByTestId("p3-ai-ask").click();
      await expect(dlg(app).getByTestId("p3-ai-error")).toContainText("No se cambió nada ni se pidieron más vistas");
      expect(await app.page.evaluate(() => (window as any).__ai.images)).toBe(1);
      expect(await drawn(app.page)).toEqual([true, false, false, false, false, false]);
    });
  }
});
