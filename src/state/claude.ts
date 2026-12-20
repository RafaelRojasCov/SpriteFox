/**
 * Conexión con Claude, lado de la ventana. El ejecutable `spritefox-app mcp` manda
 * cada llamada por el puente local; aquí se ejecuta sobre el sprite de la
 * pestaña activa (las herramientas del documento viven en el motor:
 * `engine.mcp_call`) y se contesta. Abrir, guardar y exportar sí se hacen
 * aquí, porque tocan pestañas y archivos.
 */
import { Engine } from "../engine/engine";
import { baseName, isTauri, platform } from "../platform";
import { activeDoc, newSprite, openFromFile, patchDoc, refresh, saveDoc, say, setFrame, setLayer, useApp, type Doc } from "./store";

export interface ClaudeResult {
  text: string;
  /** PNG en base64. */
  image?: string;
  layer?: number;
  frame?: number;
}

/** Herramientas que solo leen: no dejan aviso en la barra de estado. */
const READS = new Set(["get_document", "read_pixels", "render_png"]);

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function needDoc(): Doc {
  const d = activeDoc();
  if (!d) throw new Error("No hay ningún sprite abierto en SpriteFox. Crea uno con new_sprite o abre uno con open_file.");
  return d;
}

function absPath(v: unknown, ext: string): string {
  const p = str(v);
  if (!p) throw new Error("Falta «path»: la ruta absoluta del archivo.");
  if (!p.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(p)) throw new Error(`«${p}» no es una ruta absoluta.`);
  if (!p.toLowerCase().endsWith(ext) && !(ext === ".spritefox" && /\.pxed$/i.test(p))) throw new Error(`La ruta tiene que terminar en ${ext}.`);
  return p;
}

function layerId(d: Doc, v: unknown): number {
  const ls = d.meta.layers;
  const l = typeof v === "number" ? ls.find((x) => x.id === v) : [...ls].reverse().find((x) => x.name.toLowerCase() === String(v).trim().toLowerCase());
  if (!l) throw new Error(`No hay ninguna capa ${JSON.stringify(v)}.`);
  return l.id;
}

/** Ejecuta una herramienta. Lanza un Error con un mensaje para Claude si no se puede. */
export async function claudeCall(tool: string, rawArgs: unknown, internal = false): Promise<ClaudeResult> {
  // `internal`: lo llama el asistente de SpriteFox, no Claude por el puente; no depende de ese permiso.
  if (!internal && !useApp.getState().claudeLive) throw new Error("La conexión con Claude está desactivada en Ajustes de SpriteFox.");
  const a = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<string, unknown>;
  switch (tool) {
    case "new_sprite": {
      const w = num(a.width), h = num(a.height);
      if (!w || !h || w > 4096 || h > 4096) throw new Error("width y height: de 1 a 4096 píxeles.");
      const sub = num(a.subdivision) ?? 1;
      if (![1, 2, 3, 4].includes(sub)) throw new Error("subdivision: 1, 2, 3 o 4.");
      newSprite(Math.round(w), Math.round(h), str(a.background) ?? "transparent", sub);
      return { text: `Sprite nuevo de ${w}×${h} en la pestaña «${needDoc().name}».` };
    }
    case "open_file": {
      const path = str(a.path);
      if (!path || !/\.(spritefox|pxed|png|gif|ase\w*)$/i.test(path)) throw new Error("Pasa la ruta absoluta de un .spritefox, una .png, un .gif o un .ase.");
      const f = await platform.readPath(path);
      Engine.open(f.bytes, 1).free(); // valida antes de abrir la pestaña: el error vuelve a Claude
      openFromFile(f);
      return { text: `Abierto ${f.name}.` };
    }
    case "save_file": {
      const d = needDoc();
      if (a.path !== undefined) {
        const path = absPath(a.path, ".spritefox");
        patchDoc(d.id, { target: { name: baseName(path), path } });
      } else if (!d.target) {
        throw new Error("Este sprite aún no tiene archivo: pasa «path» con la ruta del .spritefox.");
      }
      if (!(await saveDoc(d.id))) throw new Error("No se pudo guardar: mira el aviso en SpriteFox.");
      return { text: `Guardado en ${activeDoc()?.path ?? "su archivo"}.` };
    }
    case "export_png": {
      const d = needDoc();
      const path = absPath(a.path, ".png");
      const frame = num(a.frame) ?? d.frame;
      if (frame < 0 || frame >= d.meta.frames.length) throw new Error(`El sprite tiene ${d.meta.frames.length} frames.`);
      if (a.skip_empty === true && d.engine.empty_frames(new Uint32Array([frame]), false, false).length > 0) {
        return { text: `El frame ${frame} está vacío: no se ha exportado.` };
      }
      const bytes = d.engine.export_png(frame, Math.min(32, Math.max(1, num(a.scale) ?? 1)), false);
      await platform.write({ name: baseName(path), path }, bytes);
      return { text: `Exportado ${path}.` };
    }
    case "set_active": {
      const d = needDoc();
      if (a.layer !== undefined) setLayer(layerId(d, a.layer));
      const f = num(a.frame);
      if (f !== undefined) {
        if (f < 0 || f >= d.meta.frames.length) throw new Error(`El sprite tiene ${d.meta.frames.length} frames.`);
        setFrame(f);
      }
      return { text: "Listo." };
    }
    default: {
      const d = needDoc();
      let out: ClaudeResult;
      try {
        out = JSON.parse(d.engine.mcp_call(tool, JSON.stringify(a), d.layer ?? undefined, d.frame));
      } catch (err) {
        throw new Error(String((err as Error).message ?? err));
      }
      refresh(d.id);
      if (typeof out.layer === "number") setLayer(out.layer);
      if (typeof out.frame === "number") setFrame(out.frame);
      if (!READS.has(tool)) say(`Claude: ${out.text}`);
      return out;
    }
  }
}

/** Escucha las llamadas que llegan por el puente (solo en la app). */
export async function installClaudeBridge() {
  if (!isTauri) return;
  const { listen } = await import("@tauri-apps/api/event");
  const { invoke } = await import("@tauri-apps/api/core");
  await listen<{ id: number; tool: string; args: unknown }>("mcp:call", async ({ payload }) => {
    let reply: string;
    try {
      reply = JSON.stringify({ result: await claudeCall(payload.tool, payload.args) });
    } catch (err) {
      reply = JSON.stringify({ error: String((err as Error).message ?? err) });
    }
    await invoke("mcp_reply", { id: payload.id, reply });
  });
}

/** Ruta del ejecutable y comandos para conectar Claude Code y Claude Desktop. */
export async function claudeSetup(): Promise<{ exe: string }> {
  if (!isTauri) return { exe: "/Applications/SpriteFox.app/Contents/MacOS/spritefox-app" };
  const { invoke } = await import("@tauri-apps/api/core");
  const info = await invoke<{ exe: string }>("mcp_info");
  return { exe: info.exe };
}

export function claudeCommands(exe: string, files: boolean) {
  const args = files ? ["mcp", "--files"] : ["mcp"];
  const name = files ? "spritefox-archivos" : "spritefox";
  const quoted = /\s/.test(exe) ? `"${exe}"` : exe;
  return {
    code: `claude mcp add ${name} -- ${quoted} ${args.join(" ")}`,
    desktop: JSON.stringify({ mcpServers: { [name]: { command: exe, args } } }, null, 2),
  };
}
