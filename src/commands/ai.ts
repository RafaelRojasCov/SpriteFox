/** Comandos de la IA. Los que necesitan un proveedor llevan la etiqueta «IA requerida» y, sin clave, llevan a Ajustes › IA. */
import { activeDoc } from "../state/store";
import { openAiSettings, aiReady } from "../ai";
import { useAi } from "../ai/store";
import type { Command } from "./registry";

export const aiCommands: Command[] = [
  { id: "ai.generate", label: "Generar con IA…", group: "IA", ai: true, native: true, run: () => (aiReady("image") ? useAi.setState({ dialog: "generate" }) : openAiSettings()) },
  { id: "ai.chat", label: "Asistente de dibujo…", group: "IA", ai: true, native: true, enabled: () => !!activeDoc(), needs: "abre un sprite", run: () => (aiReady("chat") ? useAi.setState({ chatOpen: true }) : openAiSettings()) },
  { id: "ai.settings", label: "Proveedores de IA…", group: "IA", native: true, run: openAiSettings },
];
