/**
 * Teclas temporales: mantener la tecla de una herramienta y usarla en el
 * lienzo vuelve a la herramienta anterior al soltar. Una pulsación corta sin
 * usarla cambia de herramienta como siempre.
 */
import { useApp, type ToolId } from "./store";

let hold: { key: string; prev: ToolId; tool: ToolId; used: boolean } | null = null;

export function holdBegin(key: string, prev: ToolId) {
  const tool = useApp.getState().tool;
  hold = tool === prev ? null : { key: key.toLowerCase(), prev, tool, used: false };
}

/** El lienzo avisa cuando se usa la herramienta. */
export function holdUsed() {
  if (hold) hold.used = true;
}

export function holdEnd(key: string) {
  if (!hold || key.toLowerCase() !== hold.key) return;
  const h = hold;
  hold = null;
  if (h.used && useApp.getState().tool === h.tool) useApp.setState({ tool: h.prev });
}

export function holdCancel() {
  hold = null;
}
