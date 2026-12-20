/** Comandos de la herramienta Luz. Van en el registro con los demás; aquí solo se definen. */
import { applyLight, discardLight, setLight, useLight } from "../state/light";
import { activeDoc, say, useApp } from "../state/store";
import type { Command } from "./registry";

const on = () => !!activeDoc() && useApp.getState().tool === "light";
const ON = "elige antes la herramienta Luz (K)";

export const lightCommands: Command[] = [
  { id: "light.apply", label: "Aplicar la luz", group: "Herramientas", run: () => void applyLight(), enabled: on, needs: ON },
  { id: "light.discard", label: "Descartar la luz", group: "Herramientas", run: () => { discardLight(); say("Luz descartada: el dibujo sigue como estaba"); }, enabled: on, needs: ON },
  { id: "light.follow", label: "Luz que sigue al ratón (o no)", group: "Herramientas", run: () => { setLight((s) => ({ follow: !s.follow })); say(useLight.getState().follow ? "El foco sigue al ratón" : "El foco se queda donde lo sueltes"); }, enabled: on, needs: ON },
];
