/** Las miniaturas de los recientes que aún no la tienen, leyendo los archivos con Inicio a la vista. */
import { Engine, newSeed } from "../engine/engine";
import { platform } from "../platform";
import { keepThumb, markTried, useRecentThumbs } from "./recentThumbs";
import { useApp } from "./store";

/** No se leen archivos mayores: montarlos se notaría. */
const MAX_BYTES = 4 * 1024 * 1024;
/** Entre uno y el siguiente (ms), para que Inicio responda. */
const PAUSE = 60;

let busy = false;

export async function fillThumbs() {
  if (busy || !platform.native) return;
  busy = true;
  try {
    for (;;) {
      await new Promise((r) => setTimeout(r, PAUSE));
      const s = useApp.getState();
      const thumbs = useRecentThumbs.getState();
      const next = s.activeId === null && s.recent.find((r) => !r.missing && thumbs[r.path] === undefined);
      // macOS puede pedir permiso para leer: si no se puede apuntar que ya se intentó, mejor no hacerlo.
      if (!next || !markTried(next.path)) return;
      await readThumb(next.path);
    }
  } finally {
    busy = false;
  }
}

async function readThumb(path: string) {
  let e: Engine | null = null;
  try {
    e = Engine.open((await platform.readPath(path, MAX_BYTES)).bytes, newSeed());
    // Mientras se leía, puede haberse abierto, guardado o quitado de la lista.
    if (useRecentThumbs.getState()[path] === "") keepThumb(path, e);
  } catch {
    // Se queda sin ella.
  } finally {
    e?.free();
  }
}
