/**
 * El clic derecho (y ⇧F10) nunca saca el menú del sistema o del navegador: «Recargar», «Inspeccionar»…
 *
 * Va al final del recorrido (burbuja en `window`): los menús propios no se abren si les llega ya anulado.
 */
window.addEventListener("contextmenu", (e) => e.preventDefault());
