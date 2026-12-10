/**
 * Evaluador de expresiones para los campos numéricos ("16*4", "(32+8)/2").
 * Descenso recursivo: + - * / paréntesis y decimales. Nunca usa eval().
 * Devuelve null si la expresión no es válida.
 */
export function evaluate(input: string): number | null {
  const src = input.replace(/\s+/g, "").replace(/,/g, ".");
  if (!src) return null;
  let i = 0;

  const peek = () => src[i];
  const take = () => src[i++];

  function number(): number | null {
    const start = i;
    while (i < src.length && /[0-9.]/.test(src[i])) i++;
    if (start === i) return null;
    const n = Number(src.slice(start, i));
    return Number.isFinite(n) ? n : null;
  }

  function factor(): number | null {
    if (peek() === "-") {
      take();
      const v = factor();
      return v === null ? null : -v;
    }
    if (peek() === "(") {
      take();
      const v = sum();
      if (take() !== ")") return null;
      return v;
    }
    return number();
  }

  function product(): number | null {
    let v = factor();
    while (v !== null && (peek() === "*" || peek() === "/")) {
      const op = take();
      const r = factor();
      if (r === null) return null;
      if (op === "/" && r === 0) return null;
      v = op === "*" ? v * r : v / r;
    }
    return v;
  }

  function sum(): number | null {
    let v = product();
    while (v !== null && (peek() === "+" || peek() === "-")) {
      const op = take();
      const r = product();
      if (r === null) return null;
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }

  const result = sum();
  return result !== null && i === src.length ? result : null;
}
