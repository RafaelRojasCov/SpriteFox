/** La app se llamaba pxed: lo que guardó con ese nombre pasa al de ahora. */
for (const key of ["prefs", "brushes", "palettes"]) {
  const old = localStorage.getItem(`pxed.${key}`);
  if (old !== null && localStorage.getItem(`spritefox.${key}`) === null) localStorage.setItem(`spritefox.${key}`, old);
}
