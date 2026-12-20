/**
 * Asistente de dibujo. La IA propone pasos en JSON; cada paso son llamadas a
 * herramientas de la lista permitida (las mismas que usa Claude por MCP: dibujo
 * y lectura del documento abierto). Abrir, guardar y exportar archivos no
 * están: aunque la IA los pida, se rechazan aquí.
 */
import { create } from "zustand";
import { Engine } from "../engine/engine";
import { claudeCall } from "../state/claude";
import { activeDoc, refresh } from "../state/store";
import { askJson, isAbort } from "./index";
import type { Schema } from "./schema";

/** Nunca se ofrecen ni se aceptan: tocan archivos o pestañas, o el historial (deshacer es de la persona). */
export const BLOCKED = ["new_sprite", "open_file", "save_file", "export_png", "set_active", "undo", "redo"];
export const MAX_STEPS = 8;
const MAX_CALLS = 24;

export interface Tool { name: string; description: string; inputSchema?: unknown }

export function allowedTools(): Tool[] {
  return (JSON.parse(Engine.mcp_tools(false)) as Tool[]).filter((t) => !BLOCKED.includes(t.name));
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
interface ChatState { lines: Line[]; busy: boolean; undoable: number }
export const useChat = create<ChatState>(() => ({ lines: [], busy: false, undoable: 0 }));
const add = (l: Line) => useChat.setState((s) => ({ lines: [...s.lines, l] }));

const undoDepth = () => {
  const d = activeDoc();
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
  const base = undoDepth();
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
    const cur = activeDoc();
    if (cur) refresh(cur.id);
    useChat.setState({ busy: false, undoable: cur?.id === d.id ? Math.max(0, undoDepth() - base) : 0 });
  }
}

/** Deshace todo lo que hizo en la última respuesta. */
export function undoAnswer() {
  const d = activeDoc();
  const n = useChat.getState().undoable;
  if (!d || !n) return;
  for (let i = 0; i < n; i++) d.engine.undo();
  refresh(d.id);
  useChat.setState({ undoable: 0 });
}

export const clearChat = () => useChat.setState({ lines: [], undoable: 0 });
