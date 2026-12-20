/**
 * Utilidades comunes de los tests de flujo.
 *
 * - Cada test falla si hay un error de consola, una excepción sin capturar o una respuesta 5xx.
 * - Se quita showSaveFilePicker para que guardar y exportar terminen en una descarga que Playwright captura.
 * - Los clics sobre el lienzo se dan en coordenadas de píxel del sprite, no de pantalla.
 */
import { test as base, expect, type Download, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

type Meta = {
  width: number; height: number; subdivision: number; revision: number; dirty: boolean;
  undo_label: string | null; redo_label: string | null;
  layers: { id: number; name: string; visible: boolean; locked: boolean; opacity: number }[];
  frames: { duration_ms: number }[];
  tags: { name: string; from: number; to: number }[];
  palette: string[];
};

export const test = base.extend<{ app: App }>({
  app: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") problems.push(`consola: ${m.text()}`); });
    page.on("pageerror", (e) => problems.push(`excepción: ${e.message}`));
    page.on("response", (r) => { if (r.status() >= 500) problems.push(`${r.status()} en ${r.url()}`); });
    await page.addInitScript(() => {
      delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
      localStorage.clear();
      // Los tests no tocan el portapapeles de quien los lanza: uno de mentira.
      const clip = ((window as any).__clip = { image: null as number[] | null, wrote: [] as number[][] });
      Object.assign(navigator.clipboard ?? {}, {
        read: async () => (clip.image ? [{ types: ["image/png"], getType: async () => new Blob([new Uint8Array(clip.image!)]) }] : []),
        write: async (items: ClipboardItem[]) => {
          for (const i of items) clip.wrote.push([...new Uint8Array(await (await i.getType("image/png")).arrayBuffer())]);
        },
      });
      // La guía de primeros pasos se prueba aparte (F20).
      localStorage.setItem("spritefox.prefs", JSON.stringify({ guideSeen: true }));
    });
    await page.goto("/");
    await page.waitForFunction(() => "__spritefox" in window);
    // El teclado se instala al montar la app: se espera a que la pantalla de inicio esté pintada.
    await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
    await use(new App(page));
    expect(problems, "sin errores de consola ni 5xx").toEqual([]);
  },
});
export { expect };

export class App {
  readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }

  /** Ejecuta una orden desde la búsqueda (⌘K). La orden corre justo después de cerrarla: se espera a que haya corrido. */
  async command(name: string) {
    await this.key("Meta+k");
    await expect(this.page.getByRole("combobox")).toBeFocused();
    await this.page.keyboard.type(name);
    await this.page.keyboard.press("Enter");
    await this.page.evaluate(() => new Promise((r) => setTimeout(r, 50)));
  }

  /** Estado de la app (Zustand) serializable. */
  state<T>(fn: string): Promise<T> {
    return this.page.evaluate(`(() => { const s = window.__spritefox.useApp.getState(); return (${fn})(s); })()`) as Promise<T>;
  }

  meta(): Promise<Meta> {
    return this.state<Meta>("s => s.docs.find(d => d.id === s.activeId).meta");
  }

  doc(): Promise<{ name: string; frame: number; layer: number; zoom: number; range: [number, number] | null }> {
    return this.state("s => { const d = s.docs.find(d => d.id === s.activeId); return d && { name: d.name, frame: d.frame, layer: d.layer, zoom: d.zoom, range: d.range ?? null }; }");
  }

  /** Misma duración para todos los frames (atajo de preparación, por el motor). */
  async setDurations(ms: number) {
    await this.page.evaluate((v) => {
      const w = window as any;
      const s = w.__spritefox.useApp.getState();
      const d = s.docs.find((x: any) => x.id === s.activeId);
      d.engine.frame_set_duration_range(0, d.meta.frames.length - 1, v);
      w.__spritefox.useApp.setState({ docs: s.docs.map((x: any) => (x.id === d.id ? { ...x, meta: JSON.parse(d.engine.meta()) } : x)) });
    }, ms);
  }

  /** Lo que se ve en el canvas de la vista en el centro del píxel (x, y): [r, g, b, a]. */
  async screenPixel(x: number, y: number): Promise<number[]> {
    const p = await this.screen(x, y);
    const box = (await this.page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    const z = (await this.doc()).zoom;
    // Un cuarto de píxel desde el centro: en el centro pasa la subcuadrícula.
    return this.page.evaluate(([px, py]) => {
      const c = document.querySelector("canvas[role=img]") as HTMLCanvasElement;
      const k = c.width / c.getBoundingClientRect().width;
      return Array.from(c.getContext("2d")!.getImageData(Math.round(px * k), Math.round(py * k), 1, 1).data);
    }, [p.x - box.x - z / 4, p.y - box.y - z / 4]);
  }

  /** Color #rrggbbaa del píxel compuesto (en unidades finas) del frame actual. */
  pick(x: number, y: number, frame?: number): Promise<string> {
    return this.page.evaluate(([x, y, f]) => {
      const s = (window as any).__spritefox.useApp.getState();
      const d = s.docs.find((d: any) => d.id === s.activeId);
      return d.engine.pick(f ?? d.frame, x, y);
    }, [x, y, frame ?? null] as const);
  }

  async openSample() {
    await this.page.getByRole("button", { name: "Abrir el ejemplo" }).click();
    await expect(this.page.getByRole("img", { name: /lienzo/i })).toBeVisible();
    await this.page.waitForTimeout(100);
  }

  /** ⌘N, tamaño y Crear. */
  async newSprite(w: number | string, h: number | string, opts: { sub?: "Ninguna" | "2×2" | "3×3" | "4×4"; bg?: "Transparente" | "Blanco" | "Negro"; mode?: "RGBA" | "Escala de grises" | "Indexado" } = {}) {
    await this.page.keyboard.press("Meta+n");
    const dlg = this.page.getByRole("dialog", { name: "Nuevo sprite" });
    await expect(dlg).toBeVisible();
    await dlg.getByLabel("Ancho").fill(String(w));
    await dlg.getByLabel("Alto").fill(String(h));
    if (opts.sub) await dlg.getByRole("radio", { name: opts.sub }).click();
    if (opts.bg) await dlg.getByRole("radio", { name: opts.bg }).click();
    if (opts.mode) await dlg.getByRole("radio", { name: opts.mode }).click();
    await dlg.getByRole("button", { name: "Crear" }).click();
    await expect(dlg).toBeHidden();
    await this.page.waitForTimeout(100);
  }

  /** Punto de pantalla del centro del píxel (x, y) del sprite, en píxeles (no sub-píxeles). */
  async screen(x: number, y: number) {
    // El lienzo se coloca al pintar su primer frame: en una máquina lenta tarda más que la pausa de `newSprite`.
    await this.page.waitForFunction(() => {
      const w = (window as any).__spritefox;
      return w.pans.get(w.useApp.getState().activeId);
    });
    const box = (await this.page.getByRole("img", { name: /lienzo/i }).boundingBox())!;
    const { pan, zoom } = await this.page.evaluate(() => {
      const w = window as any;
      const s = w.__spritefox.useApp.getState();
      const { zoom, meta } = s.docs.find((d: any) => d.id === s.activeId);
      return { pan: w.__spritefox.pans.get(s.activeId), zoom: meta.pixel_ratio.map((r: number) => r * zoom) };
    });
    return { x: box.x + pan.x + (x + 0.5) * zoom[0], y: box.y + pan.y + (y + 0.5) * zoom[1] };
  }

  async click(x: number, y: number, button: "left" | "right" = "left", modifiers: ("Shift" | "Alt" | "Meta")[] = []) {
    const p = await this.screen(x, y);
    for (const m of modifiers) await this.page.keyboard.down(m);
    await this.page.mouse.click(p.x, p.y, { button });
    for (const m of modifiers) await this.page.keyboard.up(m);
  }

  async drag(from: [number, number], to: [number, number], modifiers: ("Shift" | "Alt" | "Meta")[] = [], button: "left" | "right" = "left") {
    const a = await this.screen(...from);
    const b = await this.screen(...to);
    for (const m of modifiers) await this.page.keyboard.down(m);
    await this.page.mouse.move(a.x, a.y);
    await this.page.mouse.down({ button });
    await this.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await this.page.mouse.move(b.x, b.y, { steps: 4 });
    await this.page.mouse.up({ button });
    for (const m of modifiers) await this.page.keyboard.up(m);
    await this.page.waitForTimeout(50);
  }

  /** Atajo con el foco en el lienzo, como lo usaría alguien que dibuja. */
  async key(k: string) {
    await this.page.keyboard.press(k);
    await this.page.waitForTimeout(30);
  }

  /** ⌘S con un documento sin destino y Guardar, tal cual lo propone el diálogo: la descarga. */
  async save(): Promise<Download> {
    const dl = this.page.waitForEvent("download");
    await this.key("Meta+s");
    const dlg = this.page.getByRole("dialog", { name: /^Guardar/ });
    await dlg.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(dlg).toBeHidden();
    return dl;
  }

  /** Escaneo de accesibilidad de la pantalla visible; devuelve las violaciones serias o críticas. */
  async axe(label: string) {
    // A media aparición, un texto semitransparente no tiene su contraste real.
    await this.page.evaluate(() => Promise.allSettled(
      document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished),
    ).then(() => undefined));
    const r = await new AxeBuilder({ page: this.page }).analyze();
    const bad = r.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${label}: ${v.id} (${v.impact}) — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
    return bad;
  }
}

export const FG = "#6fcf6aff"; // color frontal por defecto (verde)
