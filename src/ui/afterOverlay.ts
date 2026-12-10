/**
 * Los menús y los diálogos se quedan con el teclado mientras están abiertos, y
 * al cerrarse lo devuelven a donde estaba. Lo que quiera llevárselo a otro
 * sitio tiene que esperar a eso, tarde lo que tarde.
 */
let open = 0;
let waiting: (() => void)[] = [];

/** Se ha abierto uno. Devuelve qué hacer cuando se quite de la pantalla. */
export function overlayOpened() {
  open++;
  // Al quitarse, deja la devolución del foco para un `setTimeout`; con dos, esto va siempre detrás.
  return () => void setTimeout(() => setTimeout(() => {
    if (--open) return;
    const now = waiting;
    waiting = [];
    now.forEach((fn) => fn());
  }));
}

/** Hace `fn` cuando no quede ninguno abierto y el teclado haya vuelto a su sitio. */
export function afterOverlay(fn: () => void) {
  if (open) waiting.push(fn);
  else setTimeout(fn);
}
