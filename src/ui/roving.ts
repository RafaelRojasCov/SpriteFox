import type { KeyboardEvent } from "react";

/**
 * Foco itinerante (roving tabindex). El grupo es una sola parada de Tab: el
 * elemento actual lleva tabIndex 0 y el resto -1. Las flechas mueven el foco
 * entre los elementos marcados con `data-roving` dentro de `e.currentTarget`.
 *
 *   horizontal  ← →        vertical  ↑ ↓        grid  ← → ↑ ↓ (columnas)
 *
 * Home y End van al primero y al último. Devuelve el índice enfocado, o -1 si
 * la tecla no era de navegación.
 */
export function roving(
  e: KeyboardEvent<HTMLElement>,
  orientation: "horizontal" | "vertical" | "grid",
  columns = 1,
): number {
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-roving]")];
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return -1;
  const step: Record<string, number | undefined> = {
    ArrowLeft: orientation === "vertical" ? undefined : -1,
    ArrowRight: orientation === "vertical" ? undefined : 1,
    ArrowUp: orientation === "horizontal" ? undefined : orientation === "grid" ? -columns : -1,
    ArrowDown: orientation === "horizontal" ? undefined : orientation === "grid" ? columns : 1,
    Home: -Infinity,
    End: Infinity,
  };
  const d = step[e.key];
  if (d === undefined) return -1;
  e.preventDefault();
  const n = Math.max(0, Math.min(items.length - 1, Number.isFinite(d) ? i + d : d < 0 ? 0 : items.length - 1));
  // Se llega con el teclado: que se vea el foco, aunque antes se usara el ratón.
  items[n].focus({ focusVisible: true } as FocusOptions);
  return n;
}

/** Abre el menú contextual del elemento con ⇧F10 o la tecla de menú. */
export function contextMenuKey(e: KeyboardEvent<HTMLElement>) {
  if (!((e.shiftKey && e.key === "F10") || e.key === "ContextMenu")) return;
  e.preventDefault();
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 8, clientY: r.bottom }),
  );
}
