import type { PointerEvent as ReactPointerEvent } from "react";

/** Cerca del borde, lo que se desplaza avanza solo. */
const EDGE = 20;
/** A cuántos píxeles por milisegundo: con el equipo atascado, los pasos son menos pero más largos. */
const SPEED = 6 / 16;

/**
 * Arrastrar con el puntero. Empieza a los 5 px, así que un clic sigue siendo un
 * clic; una vez empezado, al soltar no pulsa nada. Esc, o perder la ventana, lo
 * cancela. `box` recibe el puntero mientras dura (no debe desmontarse) y se
 * desplaza si se llega a su borde.
 */
export function startDrag(
  e: ReactPointerEvent,
  box: HTMLElement,
  { onMove, onEnd }: { onMove: (x: number, y: number) => void; onEnd: (drop: boolean) => void },
) {
  if (e.button !== 0 || e.ctrlKey) return;
  const id = e.pointerId;
  const from = { x: e.clientX, y: e.clientY };
  let at = from;
  let on = false;
  let over = false;
  let timer = 0;
  let last = 0;

  const scroll = () => {
    const now = performance.now();
    const step = Math.max(1, Math.round(Math.min(now - last, 100) * SPEED));
    last = now;
    const r = box.getBoundingClientRect();
    if (at.x < r.left || at.x > r.right || at.y < r.top - EDGE || at.y > r.bottom + EDGE) return;
    const before = box.scrollTop;
    if (at.y < r.top + EDGE) box.scrollTop -= step;
    else if (at.y > r.bottom - EDGE) box.scrollTop += step;
    if (box.scrollTop !== before) onMove(at.x, at.y);
  };
  const finish = (drop: boolean) => {
    if (over) return;
    over = true;
    clearInterval(timer);
    if (on) onEnd(drop);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id || over) return;
    at = { x: ev.clientX, y: ev.clientY };
    if (!on) {
      if (Math.hypot(at.x - from.x, at.y - from.y) < 5) return;
      on = true;
      box.setPointerCapture(id);
      getSelection()?.removeAllRanges();
      last = performance.now();
      timer = window.setInterval(scroll, 16);
    }
    onMove(at.x, at.y);
  };
  const key = (ev: KeyboardEvent) => {
    if (!on || over) return;
    // A medio arrastrar no hay atajos, y Esc es para esto.
    ev.stopImmediatePropagation();
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    finish(false);
  };
  const click = (ev: MouseEvent) => {
    if (!on) return;
    ev.preventDefault();
    ev.stopPropagation();
  };
  const stop = (drop: boolean) => {
    finish(drop);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("blur", lost);
    window.removeEventListener("keydown", key, true);
    // El clic llega justo después de soltar.
    setTimeout(() => window.removeEventListener("click", click, true));
  };
  const up = (ev: PointerEvent) => { if (ev.pointerId === id) stop(true); };
  const cancel = (ev: PointerEvent) => { if (ev.pointerId === id) stop(false); };
  const lost = () => stop(false);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("blur", lost);
  window.addEventListener("keydown", key, true);
  window.addEventListener("click", click, true);
}
