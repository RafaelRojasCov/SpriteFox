/** Estado de vista que cambia en cada movimiento (no pasa por React). */
export const pans = new Map<string, { x: number; y: number }>();
/** Punto (CSS px en el viewport) alrededor del que hacer el próximo zoom. */
export const zoomAnchor: { current: { x: number; y: number } | null } = { current: null };
/** Lo que medía la vista de cada documento la última vez (CSS px): al cambiar, lo del centro sigue en el centro. */
export const viewSizes = new Map<string, { w: number; h: number }>();
export const resetPan = (id: string) => pans.delete(id);
