/** Comandos del esqueleto. Van en el registro con los demás; aquí solo se definen. */
import { openRig } from "../state/rig";
import { activeDoc } from "../state/store";
import type { Command } from "./registry";

const twoLayers = () => (activeDoc()?.meta.layers.filter((l) => l.kind === "image" && l.normal_of == null).length ?? 0) >= 2;

export const rigCommands: Command[] = [
  { id: "rig.open", label: "Esqueleto…", group: "Frame", run: openRig, enabled: twoLayers, needs: "hacen falta al menos dos capas de imagen" },
];
