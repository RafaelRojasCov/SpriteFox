/** La app nativa en el navegador, con un sistema de archivos de mentira. */
import type { Page } from "@playwright/test";
import type { App } from "./fixtures";

export const HOME = "/Users/ana";
/** Lo que hay en cada carpeta; las carpetas acaban en «/». */
const TREE: Record<string, string[]> = {
  "/": ["Users/"],
  "/Users": ["ana/"],
  [HOME]: ["Desktop/", "Documents/", "notas.txt"],
  [`${HOME}/Desktop`]: [],
  [`${HOME}/Documents`]: ["Juego 10/", "Juego 2/", "héroe.png", "viejo.spritefox", "carpeta.spritefox/"],
  [`${HOME}/Documents/Juego 2`]: ["arte/"],
  [`${HOME}/Documents/Juego 2/arte`]: [],
  [`${HOME}/Documents/Juego 10`]: [],
  [`${HOME}/Documents/carpeta.spritefox`]: [],
};

export const native = (page: Page) =>
  page.addInitScript(([tree, home]) => {
    const w = window as any;
    const callbacks: Record<number, (e: unknown) => void> = {};
    const listeners: Record<string, number[]> = {};
    let last = 0;
    const n = (w.__native = {
      tree, writes: {} as Record<string, number[]>, texts: {} as Record<string, string>, bytes: {} as Record<string, number[]>, reads: [] as string[], calls: [] as string[], denied: [] as string[], full: false,
      emit(event: string, payload: unknown) {
        for (const id of listeners[event] ?? []) callbacks[id]({ event, id, payload });
      },
    });
    const split = (p: string) => [p.slice(0, p.lastIndexOf("/")) || "/", p.slice(p.lastIndexOf("/") + 1)];
    const open = (p: string) => {
      if (!n.tree[p]) throw `La carpeta ${split(p)[1]} ya no existe. Elige otra.`;
      if (n.denied.includes(p)) throw `No hay permiso para usar la carpeta ${split(p)[1]}.`;
      return n.tree[p];
    };
    const handlers: Record<string, (a: any, o: any) => unknown> = {
      folder_places: () => [["Inicio", home, "home"], ["Escritorio", `${home}/Desktop`, "desktop"], ["Documentos", `${home}/Documents`, "documents"], ["Macintosh HD", "/", "disk"]].map(([name, path, kind]) => ({ name, path, kind })),
      folder_list: ({ path }) => ({ folders: open(path).filter((x: string) => x.endsWith("/")).map((x: string) => x.slice(0, -1)), files: open(path).filter((x: string) => !x.endsWith("/")) }),
      folder_create: ({ path }) => {
        const [dir, name] = split(path);
        if (open(dir).some((x: string) => x.replace("/", "") === name)) throw "Ya hay algo con ese nombre.";
        n.tree[dir].push(`${name}/`);
        n.tree[path] = [];
      },
      folder_check: ({ path, names }) => names.map((x: string) => (open(path).includes(x) ? "file" : open(path).includes(`${x}/`) ? "folder" : null)),
      file_write_atomic: (bytes, o) => {
        if (n.full) throw "El disco está lleno.";
        const path = decodeURIComponent(o.headers.path);
        n.writes[path] = [...bytes];
        const [dir, name] = split(path);
        if (!open(dir).includes(name)) n.tree[dir].push(name);
      },
      file_read: ({ path }) => {
        n.reads.push(path);
        if (path in n.bytes) return new Uint8Array(n.bytes[path]).buffer;
        if (!(path in n.texts)) throw "No se encuentra.";
        return new TextEncoder().encode(n.texts[path]).buffer;
      },
      "plugin:event|listen": ({ event, handler }) => ((listeners[event] ??= []).push(handler), handler),
      opened_take: () => [],
      file_sequence: () => [],
      recovery_list: () => [],
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: (cb: (e: unknown) => void) => ((callbacks[++last] = cb), last),
      unregisterCallback() {},
      async invoke(cmd: string, args: any, options: any) {
        n.calls.push(cmd);
        return handlers[cmd]?.(args, options) ?? null;
      },
    };
  }, [TREE, HOME] as const);

export const menu = (app: App, id: string) => app.page.evaluate((id) => (window as any).__native.emit("menu:command", id), id);
export const writes = (app: App) => app.page.evaluate(() => Object.keys((window as any).__native.writes).sort());
export const set = (app: App, fields: object) => app.page.evaluate((f) => Object.assign((window as any).__native, f), fields);
