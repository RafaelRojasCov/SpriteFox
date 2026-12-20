/** Comando de «De píxel a 3D». Va en el registro con los demás; aquí solo se define. */
import { activeDoc, say } from "../state/store";
import { openPixel3D } from "../pixel3d/model";
import type { Command } from "./registry";

export const pixel3dCommands: Command[] = [
  {
    id: "sprite.to3d",
    label: "De píxel a 3D…",
    group: "Sprite",
    run: () => {
      const err = openPixel3D();
      if (err) say(err);
    },
    enabled: () => !!activeDoc(),
    native: true,
  },
];
