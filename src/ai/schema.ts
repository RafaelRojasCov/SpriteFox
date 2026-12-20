/**
 * Validación mínima de lo que contesta una IA contra un esquema JSON.
 * Lo que responde es un dato no fiable: se comprueba antes de usarlo.
 * Cubre lo que se usa aquí: type, required, properties, items, enum, límites.
 */
export type Schema = {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  maxItems?: number;
  additionalProperties?: boolean;
};

const kind = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);

/** Devuelve el primer problema, o null si cumple. */
export function check(schema: Schema, v: unknown, path = "respuesta", depth = 0): string | null {
  if (depth > 16) return `${path}: demasiado anidado`;
  const k = kind(v);
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const ok = types.some((t) => t === k || (t === "number" && (k === "integer" || k === "number")));
    if (!ok) return `${path}: se esperaba ${types.join(" o ")} y llegó ${k}`;
  }
  if (schema.enum && !schema.enum.some((e) => e === v)) return `${path}: valor fuera de la lista`;
  if (typeof v === "number") {
    if (schema.minimum !== undefined && v < schema.minimum) return `${path}: menor que ${schema.minimum}`;
    if (schema.maximum !== undefined && v > schema.maximum) return `${path}: mayor que ${schema.maximum}`;
  }
  if (Array.isArray(v)) {
    if (schema.maxItems !== undefined && v.length > schema.maxItems) return `${path}: demasiados elementos`;
    if (schema.items) for (let i = 0; i < v.length; i++) { const p = check(schema.items, v[i], `${path}[${i}]`, depth + 1); if (p) return p; }
  }
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    for (const r of schema.required ?? []) if (!(r in o)) return `${path}: falta «${r}»`;
    for (const [key, s] of Object.entries(schema.properties ?? {})) if (key in o) { const p = check(s, o[key], `${path}.${key}`, depth + 1); if (p) return p; }
    if (schema.additionalProperties === false) for (const key of Object.keys(o)) if (!(key in (schema.properties ?? {}))) return `${path}: «${key}» no se esperaba`;
  }
  return null;
}

/** Saca el JSON de un texto que puede venir con ```json … ``` o con una frase alrededor. */
export function extractJson(text: string): unknown {
  const t = text.trim();
  const tryParse = (s: string) => { try { return { v: JSON.parse(s) as unknown }; } catch { return null; } };
  const direct = tryParse(t);
  if (direct) return direct.v;
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence) { const f = tryParse(fence[1].trim()); if (f) return f.v; }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { const o = tryParse(t.slice(a, b + 1)); if (o) return o.v; }
  throw new Error("La IA no contestó con JSON válido.");
}
