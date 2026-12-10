/** Estado de vista que cambia en cada movimiento (no pasa por React). */
export const pans = new Map<string, { x: number; y: number }>();
/** Punto (CSS px en el viewport) alrededor del que hacer el próximo zoom. */
export const zoomAnchor: { current: { x: number; y: number } | null } = { current: null };
export const resetPan = (id: string) => pans.delete(id);
