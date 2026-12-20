/**
 * Asistente de dibujo. La IA propone pasos en JSON; cada paso son llamadas a
 * herramientas de la lista permitida (las mismas que usa Claude por MCP: dibujo
 * y lectura del documento abierto). Abrir, guardar y exportar archivos no
 * están: aunque la IA los pida, se rechazan aquí.
 */
import { create } from "zustand";
import { Engine } from "../engine/engine";
import { claudeCall } from "../state/claude";
import { activeDoc, refresh, useApp } from "../state/store";
import { askJson, isAbort } from "./index";
import type { Schema } from "./schema";

/** Lo único que el asistente puede usar: dibujo y lectura del documento abierto. Nada de archivos, pestañas ni historial. */
export const ALLOWED = [
  "get_document", "read_pixels", "render_png", "set_pixels", "draw", "fill", "add_layer", "set_layer", "remove_layer", "merge_layers",
  "add_frame", "remove_frame", "set_frame_duration", "set_palette",
];
export const MAX_STEPS = 8;
const MAX_CALLS = 24;

export interface Tool { name: string; description: string; inputSchema?: unknown }

export function allowedTools(): Tool[] {
  return (JSON.parse(Engine.mcp_tools(false)) as Tool[]).filter((t) => ALLOWED.includes(t.name));
}

const STEP: Schema = {
  type: "object",
  required: ["say", "calls", "done"],
  properties: {
    say: { type: "string" },
    calls: { type: "array", maxItems: 12, items: { type: "object", required: ["tool", "args"], properties: { tool: { type: "string" }, args: { type: "string" } } } },
    done: { type: "boolean" },
  },
};
interface Step { say: string; calls: { tool: string; args: string }[]; done: boolean }

export interface Line { who: "tú" | "ia" | "paso" | "error"; text: string }
interface ChatState { lines: Line[]; busy: boolean; undoable: number; docId: string | null }
export const useChat = create<ChatState>(() => ({ lines: [], busy: false, undoable: 0, docId: null }));
const add = (l: Line) => useChat.setState((s) => ({ lines: [...s.lines, l] }));

const docById = (id: string) => useApp.getState().docs.find((x) => x.id === id) ?? null;
const undoDepth = (id: string) => {
  const d = docById(id);
  return d ? (JSON.parse(d.engine.history()) as { undo: unknown[] }).undo.length : 0;
};

function system(tools: Tool[]) {
  const list = tools.map((t) => `- ${t.name}: ${t.description} Argumentos (JSON schema): ${JSON.stringify(t.inputSchema ?? {})}`).join("\n");
  return [
    "Eres el asistente de dibujo de un editor de pixel art. Trabajas sobre el sprite abierto usando SOLO estas herramientas:",
    list,
    "Contesta SIEMPRE con un JSON {say, calls, done}. «say»: una frase corta en español. «calls»: lista de {tool, args}, con «args» como texto JSON.",
    "Cuando termines o no haga falta nada más, pon done=true y calls vacío. Mira antes de dibujar si no conoces el sprite.",
  ].join("\n");
}

/** Ejecuta la petición. Un solo ⌘Z (`undoAnswer`) deshace todo lo que hizo. */
export async function ask(request: string, signal: AbortSignal): Promise<void> {
  const d = activeDoc();
  if (!d) { add({ who: "error", text: "Abre o crea un sprite antes de pedirle algo al asistente." }); return; }
  const base = undoDepth(d.id);
  const tools = allowedTools();
  const names = new Set(tools.map((t) => t.name));
  add({ who: "tú", text: request });
  useChat.setState({ busy: true });
  let log = `Petición: ${request}`;
  try {
    for (let step = 1; step <= MAX_STEPS; step++) {
      const r = await askJson<Step>({ system: system(tools), prompt: log, schema: STEP, signal });
      if (r.say) add({ who: "ia", text: r.say });
      let n = 0;
      for (const c of r.calls) {
        if (++n > MAX_CALLS) break;
        // Las herramientas actúan sobre la pestaña activa: si cambió, se corta antes de tocar otro sprite.
        if (activeDoc()?.id !== d.id) throw new Error("Cambiaste de pestaña: el asistente se detuvo y no tocó el otro sprite.");
        let out: string;
        if (!names.has(c.tool)) out = `Rechazado: «${c.tool}» no está en la lista de herramientas permitidas.`;
        else {
          try {
            const args = JSON.parse(c.args || "{}");
            out = (await claudeCall(c.tool, args, true)).text;
          } catch (e) {
            out = `Error: ${String((e as Error).message ?? e)}`;
          }
        }
        add({ who: "paso", text: `${c.tool}: ${out}` });
        log += `\nResultado de ${c.tool}: ${out.slice(0, 2000)}`;
        if (signal.aborted) throw new DOMException("Cancelado.", "AbortError");
      }
      if (r.done || r.calls.length === 0) return;
      if (step === MAX_STEPS) add({ who: "error", text: `Me detuve tras ${MAX_STEPS} pasos. Puedes deshacer todo o seguir pidiéndome.` });
    }
  } catch (e) {
    add({ who: "error", text: isAbort(e) ? "Cancelado." : String((e as Error).message ?? e) });
  } finally {
    if (docById(d.id)) refresh(d.id);
    useChat.setState({ busy: false, undoable: Math.max(0, undoDepth(d.id) - base), docId: d.id });
  }
}

/** Deshace todo lo que hizo en la última respuesta. */
export function undoAnswer() {
  const { undoable: n, docId } = useChat.getState();
  const d = docId ? docById(docId) : null;
  if (!d || !n) return;
  for (let i = 0; i < n; i++) d.engine.undo();
  refresh(d.id);
  useChat.setState({ undoable: 0 });
}

export const clearChat = () => useChat.setState({ lines: [], undoable: 0 });
