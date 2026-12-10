/** Atajos: cómo se escriben, se leen del teclado y se enseñan. Sin estado. */

const isMac = navigator.platform.toLowerCase().includes("mac");

const codeKey: Record<string, string> = {
  Equal: "=", Minus: "-", Quote: "'", Comma: ",", Period: ".", Space: "space", Enter: "enter", NumpadEnter: "enter",
  Backspace: "backspace", Delete: "delete", Home: "home", End: "end", NumpadAdd: "+", NumpadSubtract: "-",
};

function keyOf(e: KeyboardEvent) {
  if (e.code.startsWith("Key")) return e.code.slice(3).toLowerCase();
  if (e.code.startsWith("Digit")) return e.code.slice(5);
  if (/^F\d+$/.test(e.code)) return e.code.toLowerCase();
  if (e.key === "+") return "+";
  return codeKey[e.code] ?? e.key.toLowerCase();
}

/** "shift+mod+z" → sus modificadores y la tecla (que puede ser el propio "+"). */
function parse(spec: string): { mods: Set<string>; key: string } {
  if (spec === "+") return { mods: new Set(), key: "+" };
  if (spec.endsWith("++")) return { mods: new Set(spec.slice(0, -2).split("+")), key: "+" };
  const parts = spec.split("+");
  const key = parts.pop()!;
  return { mods: new Set(parts), key };
}

export function matches(spec: string, e: KeyboardEvent) {
  const { mods, key } = parse(spec);
  if (e.metaKey !== (isMac && mods.has("mod"))) return false;
  if (e.ctrlKey !== (mods.has("ctrl") || (!isMac && mods.has("mod")))) return false;
  if (e.altKey !== mods.has("alt")) return false;
  // "+" se escribe con ⇧ en muchos teclados: no se exige ⇧ para él.
  if (key !== "+" && e.shiftKey !== mods.has("shift")) return false;
  return keyOf(e) === key;
}

const ORDER = ["ctrl", "alt", "shift", "mod"];

/** El atajo que se está pulsando, o null si de momento solo hay modificadores. */
export function specOf(e: KeyboardEvent): string | null {
  if (["Shift", "Meta", "Control", "Alt", "Dead", "CapsLock", "Fn", "Process", "Unidentified"].includes(e.key)) return null;
  const key = keyOf(e);
  const held: Record<string, boolean> = {
    ctrl: isMac && e.ctrlKey, alt: e.altKey, shift: e.shiftKey && key !== "+", mod: isMac ? e.metaKey : e.ctrlKey,
  };
  return [...ORDER.filter((m) => held[m]), key].join("+");
}

/** Las dos formas de escribir un atajo son el mismo: el orden de los modificadores da igual. */
export function sameKeys(a: string, b: string) {
  const norm = (s: string) => {
    const { mods, key } = parse(s);
    return [...ORDER.filter((m) => mods.has(m)), key].join("+");
  };
  return !!a && !!b && norm(a) === norm(b);
}

/** Atajo legible para macOS: ⌥⇧⌘S. */
export function prettyKeys(spec?: string) {
  if (!spec) return "";
  const sym: Record<string, string> = isMac
    ? { mod: "⌘", shift: "⇧", alt: "⌥", ctrl: "⌃" }
    : { mod: "Ctrl+", shift: "Mayús+", alt: "Alt+", ctrl: "Ctrl+" };
  const names: Record<string, string> = {
    enter: "↩", backspace: "⌫", delete: "⌦", space: "Espacio", home: "Inicio", end: "Fin", "=": "+", "-": "−", escape: "Esc",
    arrowleft: "←", arrowright: "→", arrowup: "↑", arrowdown: "↓", pageup: "Re Pág", pagedown: "Av Pág",
  };
  const { mods, key } = parse(spec);
  return ORDER.filter((m) => mods.has(m)).map((m) => sym[m]).join("") + (names[key] ?? key.toUpperCase());
}

/** Atajos que SpriteFox no puede dar: son de macOS, o de gestos que siempre están. */
const RESERVED: Record<string, string> = {
  "mod+h": "oculta la app", "alt+mod+h": "oculta las demás apps", "mod+m": "minimiza la ventana", "mod+q": "cierra SpriteFox",
  "ctrl+mod+f": "pone la pantalla completa", "ctrl+mod+space": "abre los emojis", "mod+space": "abre Spotlight",
  "shift+mod+3": "hace una captura", "shift+mod+4": "hace una captura", "shift+mod+5": "hace una captura", "mod+tab": "cambia de app",
  "mod+x": "corta", "mod+c": "copia", "mod+v": "pega",
  space: "mueve la vista mientras se mantiene", tab: "pasa al control siguiente", "shift+tab": "pasa al control anterior", escape: "cancela",
  arrowleft: "mueve la selección", arrowright: "mueve la selección", arrowup: "mueve la selección", arrowdown: "mueve la selección",
};
export const reservedFor = (spec: string): string | undefined => RESERVED[spec];

/**
 * Cómo se lo dice al menú de macOS, o null si ahí no va: sin ⌘, ⌃, ⌥ ni tecla
 * de función, el menú se quedaría con la tecla también al escribir.
 */
export function accelerator(spec: string): string | null {
  if (!spec) return null;
  const { mods, key } = parse(spec);
  if (!mods.has("mod") && !mods.has("ctrl") && !mods.has("alt") && !/^f\d+$/.test(key)) return null;
  if (!/^([a-z0-9]|f\d+|[-=,.'/;\\[\]`]|enter|backspace|delete|home|end|space|arrow(left|right|up|down)|page(up|down))$/.test(key)) return null;
  const names: Record<string, string> = { mod: "CmdOrCtrl", shift: "Shift", alt: "Alt", ctrl: "Ctrl" };
  return [...ORDER.filter((m) => mods.has(m)).map((m) => names[m]), key.toUpperCase()].join("+");
}
