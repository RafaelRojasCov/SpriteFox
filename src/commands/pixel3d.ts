/** Comando de «De píxel a 3D». Va en el registro con los demás; aquí solo se define. */
import { activeDoc, say } from "../state/store";
import { openPixel3D, useP3 } from "../pixel3d/model";
import { openViewsAi } from "../pixel3d/ai";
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
  {
    id: "sprite.to3dAi",
    label: "Completar las vistas 3D con IA…",
    group: "IA",
    ai: true,
    enabled: () => !!activeDoc(),
    needs: "abre un sprite",
    run: () => {
      if (!useP3.getState().open) {
        const err = openPixel3D();
        if (err) return say(err);
      }
      openViewsAi();
    },
  },
];
