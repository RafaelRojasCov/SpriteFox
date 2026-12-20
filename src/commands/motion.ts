/** Comandos del movimiento con curvas (ver docs/movimiento.md). */
import { activeDoc, useApp } from "../state/store";
import type { Command } from "./registry";

export const motionCommands: Command[] = [
  { id: "motion.open", label: "Movimiento…", group: "Frame", run: () => useApp.setState({ dialog: { kind: "motion" } }), enabled: () => !!activeDoc(), native: true },
];
