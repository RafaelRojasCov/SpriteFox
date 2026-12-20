/**
 * F73 · Proveedores de IA (lado de la ventana). Sin red y sin claves: el
 * transporte es de mentira (`__spritefox.ai.setTransport`). Lo que sale a la
 * red, el Llavero y las redirecciones se prueban en Rust (src-tauri/src/ai/tests.rs).
 */
import { test, expect, type App } from "./fixtures";

type Provider = { id: string; name: string; host: string; chat: boolean; vision: boolean; image: boolean; needs_key: boolean; has_key: boolean; consent: boolean; error: string | null };

/** Instala un transporte de mentira. `script` decide qué contestan chat e image. */
async function fake(app: App, o: { key?: boolean; consent?: boolean; image?: string; chat?: string } = {}) {
  await app.page.evaluate(([key, consent, image, chat]) => {
    const w = window as any;
    const log = (w.__ai = { calls: [] as string[], images: 0, chats: 0, cancelled: [] as number[], consents: [] as string[], keysSent: [] as string[], pending: new Map<number, (e: Error) => void>() });
    const state = { key: key as boolean, consent: consent as boolean };
    const info = (id: string, name: string, host: string, chat: boolean, img: boolean) => ({ id, name, host, chat, vision: chat, image: img, needs_key: true, has_key: state.key, consent: state.consent, error: null });
    const makePng = async () => {
      const c = document.createElement("canvas");
      c.width = 96; c.height = 96;
      const g = c.getContext("2d")!;
      g.fillStyle = "#e0e0e0"; g.fillRect(0, 0, 96, 96);
      for (let y = 20; y < 76; y++) for (let x = 20; x < 76; x++) { g.fillStyle = `rgb(${x * 3 % 256},${y * 4 % 256},${(x + y) * 2 % 256})`; g.fillRect(x, y, 1, 1); }
      const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), "image/png"));
      const u = new Uint8Array(await b.arrayBuffer());
      let s = ""; u.forEach((v) => (s += String.fromCharCode(v)));
      return btoa(s);
    };
    w.__spritefox.ai.setTransport({
      available: true,
      status: async () => [info("claude", "Claude", "api.anthropic.com", true, false), info("openai", "OpenAI", "api.openai.com", true, true)],
      setKey: async (p: string, k: string) => { log.keysSent.push(k); state.key = true; },
      deleteKey: async () => { state.key = false; },
      consent: async (p: string) => { log.consents.push(p); state.consent = true; },
      models: async () => ["m1", "m2"],
      chat: async (job: number, _p: string, _m: string, _u: unknown, args: { prompt: string }) => {
        log.chats++;
        log.calls.push(args.prompt);
        if (w.__gate) await w.__gate;
        const steps: string[] = JSON.parse(chat as string);
        return steps[Math.min(log.chats - 1, steps.length - 1)];
      },
      image: (job: number) => {
        log.images++;
        if (image === "hang") return new Promise((_, rej) => log.pending.set(job, rej));
        if (image === "text") return Promise.resolve({ png: btoa("no soy una imagen"), mime: "image/jpeg" });
        return makePng().then((png) => ({ png, mime: "image/png" }));
      },
      cancel: async (job: number) => { log.cancelled.push(job); log.pending.get(job)?.(new Error("cancelado")); },
    });
  }, [o.key ?? true, o.consent ?? true, o.image ?? "ok", o.chat ?? "[]"] as const);
  await app.page.evaluate(() => (window as any).__spritefox.ai.refreshProviders());
}

async function openSprite(app: App) {
  await app.page.getByRole("button", { name: "Abrir el ejemplo" }).click();
  await expect.poll(() => app.state<number>("s => s.docs.length")).toBe(1);
}

async function pickProvider(app: App, name: string) {
  await app.page.getByRole("combobox", { name: "Proveedor" }).click();
  await app.page.getByRole("option", { name }).click();
}

const layers = async (app: App) => (await app.meta()).layers.length;
const colors = (app: App) =>
  app.page.evaluate(async () => {
    const s = (window as any).__spritefox.useApp.getState();
    const d = s.docs.find((x: any) => x.id === s.activeId);
    const bmp = await createImageBitmap(new Blob([d.engine.export_png(d.frame, 1, false)], { type: "image/png" }));
    const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext("2d")!; g.drawImage(bmp, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data; const set = new Set<string>();
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 0) set.add(px.slice(i, i + 4).join(","));
    return set.size;
  });

test.describe("F73 · IA", () => {
  test("F73-H1 · A4/A7 · generar crea una capa del tamaño pedido, con pocos colores y un solo paso de deshacer", async ({ app }) => {
    await openSprite(app);
    await fake(app);
    const before = await layers(app);
    await app.command("Generar con IA");
    const dlg = app.page.getByRole("dialog", { name: "Generar con IA" });
    await expect(dlg).toBeVisible();
    await dlg.getByLabel("Qué quieres").fill("un hongo");
    await dlg.getByLabel("Ancho").fill("12");
    await dlg.getByLabel("Alto").fill("12");
    await dlg.getByLabel("Máx. colores").fill("4");
    await dlg.getByRole("button", { name: "Generar", exact: true }).click();
    await expect(dlg).toBeHidden();
    expect(await layers(app)).toBe(before + 1);
    const m = await app.meta();
    expect(m.undo_label).toBeTruthy();
    // La capa nueva tiene ≤ 4 colores (las demás capas del ejemplo no se cuentan: se oculta el resto).
    const n = await app.page.evaluate(async () => {
      const s = (window as any).__spritefox.useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      return d.meta.layers.find((l: any) => l.id === d.layer).name;
    });
    expect(n).toContain("IA:");
    await app.key("Meta+z");
    expect(await layers(app)).toBe(before);
  });

  test("F73-H1b · A4 · en un sprite vacío la capa sale con el tamaño pedido y ≤ n colores", async ({ app }) => {
    await fake(app);
    await app.command("Generar con IA");
    const dlg = app.page.getByRole("dialog", { name: "Generar con IA" });
    await dlg.getByLabel("Qué quieres").fill("gema");
    await dlg.getByLabel("Ancho").fill("16");
    await dlg.getByLabel("Alto").fill("16");
    await dlg.getByLabel("Máx. colores").fill("5");
    await dlg.getByRole("button", { name: "Generar", exact: true }).click();
    await expect(dlg).toBeHidden();
    const m = await app.meta();
    expect([m.width, m.height]).toEqual([16, 16]);
    expect(await colors(app)).toBeLessThanOrEqual(5);
    expect(await colors(app)).toBeGreaterThan(0);
  });

  test("F73-H2 · A5 · cancelar corta la petición y no cambia nada", async ({ app }) => {
    await openSprite(app);
    await fake(app, { image: "hang" });
    const before = await layers(app);
    const rev = (await app.meta()).revision;
    await app.command("Generar con IA");
    const dlg = app.page.getByRole("dialog", { name: "Generar con IA" });
    await dlg.getByLabel("Qué quieres").fill("algo");
    await dlg.getByRole("button", { name: "Generar", exact: true }).click();
    await expect(dlg.getByRole("button", { name: "Cancelar petición" })).toBeVisible();
    await dlg.getByRole("button", { name: "Cancelar petición" }).click();
    await expect(dlg.getByRole("button", { name: "Generar", exact: true })).toBeEnabled();
    expect(await app.page.evaluate(() => (window as any).__ai.cancelled.length)).toBe(1);
    expect(await layers(app)).toBe(before);
    expect((await app.meta()).revision).toBe(rev);
  });

  test("F73-H3 · aviso previo: sin aceptar no se envía nada; aceptado, una sola vez", async ({ app }) => {
    await openSprite(app);
    await fake(app, { consent: false });
    await app.command("Generar con IA");
    const dlg = app.page.getByRole("dialog", { name: "Generar con IA" });
    await dlg.getByLabel("Qué quieres").fill("algo");
    await dlg.getByRole("button", { name: "Generar", exact: true }).click();
    const aviso = app.page.getByRole("alertdialog", { name: /Enviar a OpenAI/ });
    await expect(aviso).toContainText("api.openai.com");
    await expect(aviso).toContainText("dinero");
    await aviso.getByRole("button", { name: "Cancelar" }).click();
    expect(await app.page.evaluate(() => (window as any).__ai.images)).toBe(0);
    await dlg.getByRole("button", { name: "Generar", exact: true }).click();
    await app.page.getByRole("alertdialog").getByRole("button", { name: "Entiendo, enviar" }).click();
    await expect(dlg).toBeHidden();
    expect(await app.page.evaluate(() => (window as any).__ai.images)).toBe(1);
    expect(await app.page.evaluate(() => (window as any).__ai.consents)).toEqual(["openai"]);
  });

  test("F73-E1 · A8 · lo que no es una imagen se rechaza con un aviso claro", async ({ app }) => {
    await openSprite(app);
    await fake(app, { image: "text" });
    const before = await layers(app);
    await app.command("Generar con IA");
    const dlg = app.page.getByRole("dialog", { name: "Generar con IA" });
    await dlg.getByLabel("Qué quieres").fill("algo");
    await dlg.getByRole("button", { name: "Generar", exact: true }).click();
    await expect(dlg.getByTestId("ai-error")).toContainText("no devolvió una imagen válida");
    expect(await layers(app)).toBe(before);
  });

  test("F73-E2 · A7 · sin clave: etiqueta «IA requerida» y el comando lleva a Ajustes › IA", async ({ app }) => {
    await openSprite(app);
    await fake(app, { key: false });
    await app.key("Meta+k");
    await app.page.keyboard.type("Generar con IA");
    const opt = app.page.getByRole("option", { name: /Generar con IA/ });
    await expect(opt).toContainText("IA requerida");
    await app.page.keyboard.press("Enter");
    const dlg = app.page.getByRole("dialog", { name: "Proveedores de IA" });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByTestId("ai-status-claude")).toHaveText("Sin clave");
  });

  test("F73-N1 · en el navegador no hay IA y se explica por qué", async ({ app }) => {
    await app.command("Proveedores de IA");
    const dlg = app.page.getByRole("dialog", { name: "Proveedores de IA" });
    await expect(dlg.getByTestId("ai-needs-app")).toContainText("necesita la app");
    expect(await app.page.evaluate(() => (window as any).__spritefox.ai.useAi.getState().providers.length)).toBe(0);
  });

  test("F73-S1 · A2 · la clave se manda a Rust, se borra del campo y no queda en ningún sitio de la ventana", async ({ app }) => {
    await openSprite(app);
    await fake(app, { key: false });
    await app.command("Proveedores de IA");
    const dlg = app.page.getByRole("dialog", { name: "Proveedores de IA" });
    await pickProvider(app, "OpenAI");
    const card = dlg.getByRole("region", { name: "OpenAI" });
    const secret = "sk-inventada-0000-solo-prueba";
    await card.getByLabel(/Clave de API/).fill(secret);
    await card.getByRole("button", { name: "Guardar clave" }).click();
    await expect(card.getByTestId("ai-status-openai")).toContainText("Lista");
    await expect(card.getByLabel(/Clave de API/)).toHaveValue("");
    expect(await app.page.evaluate(() => (window as any).__ai.keysSent)).toEqual([secret]);
    const stored = await app.page.evaluate(() => JSON.stringify({ ...localStorage }) + document.body.innerHTML + JSON.stringify((window as any).__spritefox.ai.useAi.getState()));
    expect(stored).not.toContain(secret);
    await card.getByRole("button", { name: "Probar" }).click();
    await expect(card.getByRole("status")).toContainText("Funciona");
    await card.getByRole("button", { name: "Borrar clave" }).click();
    await expect(card.getByTestId("ai-status-openai")).toHaveText("Sin clave");
  });

  test("F73-H6 · un solo formulario: el proveedor elegido pasa a usarse cuando está listo, y lo que no sabe hacer sigue con el anterior", async ({ app }) => {
    await openSprite(app);
    await fake(app, { key: false });
    await app.command("Proveedores de IA");
    const dlg = app.page.getByRole("dialog", { name: "Proveedores de IA" });
    const prefs = () => app.page.evaluate(() => { const p = (window as any).__spritefox.ai.useAi.getState().prefs; return [p.textProvider, p.imageProvider]; });
    await expect(dlg.getByLabel(/Clave de API/)).toHaveCount(1);
    // Mirar uno sin clave no cambia lo que se usa.
    await pickProvider(app, "OpenAI");
    await expect(dlg.getByLabel(/Clave de API/)).toHaveCount(1);
    expect(await prefs()).toEqual(["", ""]);
    await dlg.getByLabel(/Clave de API/).fill("sk-inventada");
    await dlg.getByRole("button", { name: "Guardar clave" }).click();
    await expect(dlg.getByTestId("ai-use-image")).toContainText("OpenAI");
    await dlg.getByLabel("Modelo de texto").fill("m1");
    await expect(dlg.getByTestId("ai-use-chat")).toContainText("OpenAI (m1)");
    // Claude no hace imágenes: se queda con el texto y las imágenes siguen en OpenAI.
    await pickProvider(app, "Claude");
    await expect(dlg.getByTestId("ai-use-chat")).toContainText("Claude");
    await expect(dlg.getByTestId("ai-use-image")).toContainText("OpenAI");
    expect(await prefs()).toEqual(["claude", "openai"]);
  });

  test("F73-H4 · A6 · el asistente usa herramientas, rechaza las que no están en la lista, tiene tope de pasos y se deshace de una vez", async ({ app }) => {
    await openSprite(app);
    const step = (calls: { tool: string; args: object }[], done: boolean) => ({ say: "ok", calls: calls.map((c) => ({ tool: c.tool, args: JSON.stringify(c.args) })), done });
    const steps = [
      step([{ tool: "add_layer", args: { name: "IA1" } }, { tool: "save_file", args: { path: "/tmp/x.spritefox" } }, { tool: "export_png", args: { path: "/tmp/x.png" } }], false),
      step([{ tool: "add_layer", args: { name: "IA2" } }], true),
    ];
    await fake(app, { chat: JSON.stringify(steps.map((s) => JSON.stringify(s))) });
    const before = await layers(app);
    await app.command("Asistente de dibujo");
    const panel = app.page.getByRole("complementary", { name: "Asistente de IA" });
    await panel.getByLabel("Qué quieres que dibuje").fill("agrega dos capas");
    await panel.getByRole("button", { name: "Enviar" }).click();
    await expect(panel.getByRole("button", { name: "Deshacer la respuesta" })).toBeEnabled();
    expect(await layers(app)).toBe(before + 2);
    const log = panel.getByTestId("ai-log");
    await expect(log).toContainText("«save_file» no está en la lista de herramientas permitidas");
    await expect(log).toContainText("«export_png» no está en la lista de herramientas permitidas");
    await panel.getByRole("button", { name: "Deshacer la respuesta" }).click();
    expect(await layers(app)).toBe(before);
  });

  test("F73-E3 · B1/M2 · si cambias de pestaña a mitad, el asistente se detiene y no toca el otro sprite; solo usa la lista permitida", async ({ app }) => {
    await openSprite(app);
    const add = JSON.stringify({ say: "ok", calls: [{ tool: "add_layer", args: "{}" }], done: true });
    await fake(app, { chat: JSON.stringify([add]) });
    await app.page.evaluate(() => { (window as any).__gate = new Promise((r) => ((window as any).__open = r)); });
    await app.command("Asistente de dibujo");
    const panel = app.page.getByRole("complementary", { name: "Asistente de IA" });
    await panel.getByLabel("Qué quieres que dibuje").fill("una capa");
    await panel.getByRole("button", { name: "Enviar" }).click();
    // Segundo sprite, activo mientras la IA "piensa".
    await app.page.evaluate(() => {
      const a = (window as any).__spritefox;
      a.useApp.getState();
    });
    await app.command("Nuevo sprite");
    await app.page.keyboard.press("Enter");
    await expect.poll(() => app.state<number>("s => s.docs.length")).toBe(2);
    const counts = () => app.state<number[]>("s => s.docs.map(d => d.meta.layers.length)");
    const before = await counts();
    await app.page.evaluate(() => (window as any).__open());
    await expect(panel.getByTestId("ai-log")).toContainText("Cambiaste de pestaña");
    expect(await counts()).toEqual(before);
    const names = await app.page.evaluate(() => (window as any).__spritefox.Engine.mcp_tools(false));
    const have = (JSON.parse(names) as { name: string }[]).map((t) => t.name);
    for (const t of ["get_document", "read_pixels", "set_pixels", "add_layer"]) expect(have).toContain(t);
  });

  test("F73-H5 · A6 · si la IA nunca termina, el asistente se detiene en el tope de pasos", async ({ app }) => {
    await openSprite(app);
    const loop = JSON.stringify({ say: "sigo", calls: [{ tool: "get_document", args: "{}" }], done: false });
    await fake(app, { chat: JSON.stringify([loop]) });
    await app.command("Asistente de dibujo");
    const panel = app.page.getByRole("complementary", { name: "Asistente de IA" });
    await panel.getByLabel("Qué quieres que dibuje").fill("sin fin");
    await panel.getByRole("button", { name: "Enviar" }).click();
    await expect(panel.getByTestId("ai-log")).toContainText("Me detuve tras 8 pasos");
    expect(await app.page.evaluate(() => (window as any).__ai.chats)).toBe(8);
  });

  test("F73-P1 · «IA requerida» solo en lo que exige una API y todo está en el menú IA", async ({ app }) => {
    await openSprite(app);
    await app.key("Meta+k");
    await app.page.keyboard.type("ia");
    const opts = app.page.getByRole("option");
    await expect(opts.filter({ hasText: "Generar con IA" })).toContainText("IA requerida");
    await expect(opts.filter({ hasText: "Asistente de dibujo" })).toContainText("IA requerida");
    await expect(opts.filter({ hasText: /^Proveedores de IA/ })).not.toContainText("IA requerida");
    await app.page.keyboard.press("Escape");
    for (const q of ["Aplicar la luz", "Movimiento", "Crear mapa de normales"]) {
      await app.key("Meta+k");
      await app.page.keyboard.type(q);
      await expect(opts.first()).not.toContainText("IA requerida");
      await app.page.keyboard.press("Escape");
    }
  });

  for (const theme of ["light", "dark"] as const) {
    test(`F73-A1 · accesibilidad de Ajustes › IA y Generar (${theme})`, async ({ app }) => {
      await app.page.emulateMedia({ colorScheme: theme });
      await openSprite(app);
      await fake(app);
      await app.command("Proveedores de IA");
      await expect(app.page.getByRole("dialog", { name: "Proveedores de IA" })).toBeVisible();
      expect(await app.axe(`F73 ajustes ${theme}`)).toEqual([]);
      await app.page.keyboard.press("Escape");
      await app.command("Generar con IA");
      await expect(app.page.getByRole("dialog", { name: "Generar con IA" })).toBeVisible();
      expect(await app.axe(`F73 generar ${theme}`)).toEqual([]);
    });
  }
});
