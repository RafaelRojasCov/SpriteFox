import { test, expect, type App } from "./fixtures";
import { menu, native } from "./native";
import { readFileSync } from "node:fs";
import { GROUPS, PARAMS, TOOLS, describeTools, type RawTool } from "../src/dialogs/claudeTools";
import { TROUBLES } from "../src/dialogs/claudeTroubles";

const help = (app: App) => app.page.getByRole("dialog", { name: "Usar SpriteFox con Claude (MCP)" });
const openHelp = async (app: App) => {
  await app.command("claude mcp");
  await expect(help(app)).toBeVisible();
  return help(app);
};
/** Lo que el motor le ofrece a Claude en un modo. */
const offered = (app: App, files: boolean) =>
  app.page.evaluate((f) => JSON.parse((window as any).__spritefox.Engine.mcp_tools(f)), files) as Promise<RawTool[]>;

test.describe("F58 Ayuda para usar SpriteFox con Claude (MCP)", () => {
  test("F58-H1 se abre desde la búsqueda y explica los dos modos", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const dlg = await openHelp(app);
    const table = dlg.getByRole("table");
    await expect(table.getByRole("columnheader", { name: "Con SpriteFox abierto" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Con archivos" })).toBeVisible();
    await expect(table.getByRole("row", { name: /Si no te gusta/ })).toContainText("⌘Z");
    await dlg.getByRole("button", { name: "Hecho" }).click();
    await expect(dlg).toBeHidden();
    // La búsqueda dice dónde está, y la guía de primeros pasos sigue siendo lo primero para «tutorial».
    await app.key("Meta+k");
    await page.getByRole("combobox").fill("servidor mcp");
    await expect(page.getByRole("option").first()).toContainText("Usar SpriteFox con Claude (MCP)");
    await expect(page.getByRole("option").first()).toContainText("Conexión con Claude");
  });

  test("F58-H2 se abre desde Ajustes, también sin ningún sprite, y vuelve a Ajustes", async ({ app, page }) => {
    await app.key("Meta+,");
    const prefs = page.getByRole("dialog", { name: "Ajustes" });
    await prefs.getByRole("button", { name: "Cómo se usa y qué puede hacer" }).click();
    await expect(help(app)).toBeVisible();
    await expect(prefs).toBeHidden();
    await help(app).getByRole("tab", { name: "Si no funciona" }).click();
    await help(app).getByRole("button", { name: "Abrir Ajustes" }).click();
    await expect(prefs.getByRole("switch", { name: "Permitir que Claude use esta ventana" })).toBeVisible();
    await expect(help(app)).toBeHidden();
  });

  test("F58-H3 se abre desde el menú Ayuda y enseña la ruta de esta copia", async ({ page, app }) => {
    await native(page);
    await page.reload();
    await page.waitForFunction(() => "__spritefox" in window);
    await page.evaluate(() => {
      const w = window as any;
      const { invoke } = w.__TAURI_INTERNALS__;
      w.__TAURI_INTERNALS__.invoke = async (cmd: string, ...rest: unknown[]) => (cmd === "mcp_info" ? { exe: "/Users/ana/Mis apps/SpriteFox.app/Contents/MacOS/spritefox-app" } : invoke(cmd, ...rest));
    });
    await expect(async () => {
      await menu(app, "help.claude");
      await expect(help(app)).toBeVisible({ timeout: 500 });
    }).toPass();
    const dlg = help(app);
    await dlg.getByRole("tab", { name: "Conectar" }).click();
    await expect(dlg.getByText('claude mcp add spritefox -- "/Users/ana/Mis apps/SpriteFox.app/Contents/MacOS/spritefox-app" mcp', { exact: true })).toBeVisible();
    await dlg.getByRole("radio", { name: "Con archivos" }).click();
    await expect(dlg.getByText(/^claude mcp add spritefox-archivos -- .+ mcp --files$/)).toBeVisible();
    await expect(dlg.getByText(/"spritefox-archivos": \{/)).toBeVisible();
    // Los ejemplos son los del modo elegido.
    await dlg.getByRole("tab", { name: "Qué pedirle" }).click();
    await expect(dlg.getByText(/cofre\.spritefox/)).toBeVisible();
    await dlg.getByRole("radio", { name: "Con SpriteFox abierto" }).click();
    await expect(dlg.getByText(/el sprite que tengo abierto/)).toBeVisible();
  });

  test("F58-H4 enseña todas las herramientas, con sus parámetros y en qué modo están", async ({ app }) => {
    const live = await offered(app, false);
    const files = await offered(app, true);
    const names = [...new Set([...live, ...files].map((t) => t.name))];
    const dlg = await openHelp(app);
    await dlg.getByRole("tab", { name: "Herramientas" }).click();
    const shown = await dlg.locator("[data-tool]").evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.tool!));
    expect([...shown].sort()).toEqual([...names].sort());
    await expect(dlg.getByRole("status")).toContainText(`Son ${names.length}.`);
    for (const t of live) {
      const row = dlg.locator(`[data-tool=${t.name}]`);
      const both = files.some((f) => f.name === t.name);
      await expect(row).toContainText(both ? "Los dos modos" : "Solo con SpriteFox abierto");
      expect((await row.locator("dt code").allTextContents()).sort(), t.name).toEqual([...Object.keys(t.inputSchema.properties), ...(both ? ["file"] : [])].sort());
      expect((await row.locator("dt", { hasText: /Obligatorio$/ }).locator("code").allTextContents()).sort(), t.name).toEqual([...t.inputSchema.required].sort());
      await expect(row.locator("dt", { hasText: "Obligatorio con archivos" })).toHaveCount(both ? 1 : 0);
    }
  });

  test("F58-H5 el buscador encuentra por nombre, por lo que hace y por parámetro, y abre lo encontrado", async ({ app }) => {
    const dlg = await openHelp(app);
    await dlg.getByRole("tab", { name: "Herramientas" }).click();
    const q = dlg.getByLabel("Buscar una herramienta");
    const found = () => dlg.locator("[data-tool]").evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.tool));
    await q.fill("merge_layers");
    expect(await found()).toEqual(["merge_layers"]);
    await expect(dlg.getByText("Junta varias capas en una", { exact: false })).toBeVisible();
    await expect(dlg.getByRole("status")).toHaveText("1 herramienta.");
    await q.fill("MILISEGUNDOS");
    expect(await found()).toEqual(["add_frame", "set_frame_duration"]);
    await q.fill("onion_ignore");
    expect(await found()).toEqual(["set_layer"]);
    await q.fill("LAPIZ"); // sin acentos
    expect(await found()).toEqual(["draw"]);
    await q.fill("xyzzy");
    await expect(dlg.getByText("Ninguna herramienta contiene «xyzzy».")).toBeVisible();
    await q.fill("");
    await expect(dlg.getByText("Junta varias capas en una", { exact: false })).toBeHidden();
  });

  test("F58-H6 se usa entera con el teclado", async ({ app, page }) => {
    await app.newSprite(8, 8);
    const dlg = await openHelp(app);
    await expect(dlg.getByRole("tab", { name: "Qué es" })).toBeFocused();
    for (const name of ["Conectar", "Qué pedirle", "Herramientas"]) {
      await page.keyboard.press("ArrowRight");
      await expect(dlg.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
    }
    await page.keyboard.press("Tab");
    await expect(dlg.getByLabel("Buscar una herramienta")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dlg.getByRole("region", { name: "Lista de herramientas" })).toBeFocused();
    await page.keyboard.press("Tab");
    const first = dlg.locator("[data-tool=get_document]");
    await expect(first.locator("summary")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(first.getByText("No lleva parámetros.", { exact: false }).or(first.locator("dl"))).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
  });

  test("F58-H7 copia los ejemplos y los comandos", async ({ app, page }) => {
    await page.evaluate(() => {
      (window as any).__copied = [];
      Object.assign(navigator.clipboard, { writeText: async (t: string) => void (window as any).__copied.push(t) });
    });
    const dlg = await openHelp(app);
    await dlg.getByRole("tab", { name: "Qué pedirle" }).click();
    await dlg.getByRole("button", { name: /^Copiar: Mira el sprite/ }).click();
    await expect(dlg.getByRole("button", { name: "Copiado" })).toBeVisible();
    await dlg.getByRole("tab", { name: "Conectar" }).click();
    await dlg.getByRole("button", { name: "Copiar: Claude Code (en la terminal)" }).click();
    const copied: string[] = await page.evaluate(() => (window as any).__copied);
    expect(copied[0]).toMatch(/^Mira el sprite que tengo abierto/);
    expect(copied[1]).toMatch(/^claude mcp add spritefox -- /);
  });

  for (const theme of ["dark", "light"] as const) {
    test(`F58-H8 accesible y sin cortes en ${theme === "dark" ? "oscuro" : "claro"}`, async ({ app, page }) => {
      await page.evaluate((t) => (window as any).__spritefox.useApp.setState({ theme: t }), theme);
      // El tamaño mínimo de la ventana de la app.
      await page.setViewportSize({ width: 960, height: 600 });
      const dlg = await openHelp(app);
      const bad: string[] = [];
      for (const name of ["Qué es", "Conectar", "Qué pedirle", "Herramientas", "Si no funciona"]) {
        await dlg.getByRole("tab", { name }).click();
        if (name === "Herramientas") await dlg.getByLabel("Buscar una herramienta").fill("capa");
        bad.push(...(await app.axe(name)));
        await expect(dlg.getByRole("button", { name: "Hecho" })).toBeInViewport({ ratio: 1 });
        // Solo se desplaza hacia abajo, y solo una cosa: lo de dentro.
        const sizes = await dlg.evaluate((d) => [d, ...d.querySelectorAll("*")].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => ({ tag: e.tagName, wide: e.scrollWidth > e.clientWidth + 1, tall: e.scrollHeight > e.clientHeight + 1, role: e.getAttribute("role") })));
        expect(sizes.filter((s) => s.wide), name).toEqual([]);
        expect(sizes.filter((s) => s.tall && !s.role && s.tag !== "PRE"), name).toEqual([]);
      }
      expect(bad).toEqual([]);
    });
  }

  test("F58-E1 ninguna herramienta ni parámetro se queda sin explicar", async ({ app }) => {
    const live = await offered(app, false);
    const files = await offered(app, true);
    const listed = GROUPS.flatMap((g) => g.tools);
    const names = [...new Set([...live, ...files].map((t) => t.name))].sort();
    // Al añadir o quitar una herramienta en crates/spritefox-core/src/mcp.rs, cambia src/dialogs/claudeTools.ts.
    expect(Object.keys(TOOLS).sort(), "cada herramienta tiene su texto").toEqual(names);
    expect([...listed].sort(), "cada herramienta está en un grupo").toEqual(names);
    for (const t of [...live, ...files]) {
      for (const p of Object.keys(t.inputSchema.properties)) expect(TOOLS[t.name].params?.[p] ?? PARAMS[p], `${t.name}: falta explicar «${p}»`).toBeTruthy();
    }
    // Y no se explica nada que ya no exista.
    for (const [name, own] of Object.entries(TOOLS)) {
      const real = live.concat(files).filter((t) => t.name === name).flatMap((t) => Object.keys(t.inputSchema.properties));
      expect(Object.keys(own.params ?? {}).filter((p) => !real.includes(p)), name).toEqual([]);
    }
    // Una herramienta nueva sin texto propio saldría igual, con el del motor.
    const extra = { name: "nueva", description: "Hace algo.", inputSchema: { properties: { n: { type: "integer", minimum: 1, maximum: 9, description: "Cuántas." } }, required: ["n"] } };
    expect(describeTools([extra], [])).toEqual([{ name: "nueva", group: "Otras", title: "nueva", text: "Hace algo.", mode: "live", params: [{ name: "n", kind: "número, de 1 a 9", text: "Cuántas.", required: "yes" }] }]);
  });

  test("F58-E2 los avisos que cita la ayuda son los de verdad", async () => {
    const sources = ["src-tauri/src/mcp.rs", "src/state/claude.ts"].map((f) => readFileSync(f, "utf8")).join("\n");
    for (const t of TROUBLES) if (t.says) expect(sources, t.title).toContain(t.says);
  });
});
