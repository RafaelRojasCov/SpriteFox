/**
 * Contrato de la IA para el resto de la app. Quien necesite una IA (completar
 * vistas, generar, el asistente…) usa solo esto: no sabe de proveedores ni de claves.
 *
 *  - `aiReady(cap)`: ¿hay con qué hacerlo? (false en el navegador y sin clave)
 *  - `askJson`: una pregunta (con imágenes si hace falta) que se contesta con JSON que cumple un esquema.
 *  - `generateImage`: una imagen PNG.
 *  - `openAiSettings`: lleva a Ajustes › IA.
 *
 * Todo lo que llega de la IA es un dato no fiable: se valida antes de entregarlo.
 */
import { useAi, resolve, refreshProviders, type Cap } from "./store";
import { transport, type ChatArgs } from "./transport";
import { check, extractJson, type Schema } from "./schema";
import { fromB64, toB64, toPng } from "./image";
import { ensureConsent } from "./consent";

export type { Cap } from "./store";

export function aiReady(cap: Cap): boolean {
  return resolve(cap) !== null;
}

export function openAiSettings() {
  useAi.setState({ dialog: "settings" });
  void refreshProviders();
}

let jobs = 0;
const abortError = () => new DOMException("Cancelado.", "AbortError");

/** Ejecuta un trabajo cancelable: al abortar, Rust corta la petición. */
async function job<T>(signal: AbortSignal | undefined, run: (id: number) => Promise<T>): Promise<T> {
  if (signal?.aborted) throw abortError();
  const id = ++jobs;
  const onAbort = () => void transport().cancel(id);
  signal?.addEventListener("abort", onAbort);
  try {
    const out = await run(id);
    if (signal?.aborted) throw abortError();
    return out;
  } catch (e) {
    if (signal?.aborted) throw abortError();
    throw e;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

export interface AskJson {
  prompt: string;
  system?: string;
  /** PNG. */
  images?: Uint8Array[];
  schema: Schema;
  signal?: AbortSignal;
}

export async function askJson<T>({ prompt, system, images, schema, signal }: AskJson): Promise<T> {
  const r = resolve(images?.length ? "vision" : "chat");
  if (!r) throw new Error(images?.length ? "Ningún proveedor conectado entiende imágenes. Elige otro en Ajustes › IA." : "Conecta un proveedor de IA en Ajustes › IA.");
  if (!(await ensureConsent(r.provider))) throw abortError();
  const args: ChatArgs = { prompt, system, schema, images: images?.map(toB64) };
  const text = await job(signal, (id) => transport().chat(id, r.provider.id, r.model, useAi.getState().prefs.customUrl || undefined, args));
  const value = extractJson(text);
  const problem = check(schema, value);
  if (problem) throw new Error(`La IA contestó algo que no tiene la forma pedida (${problem}).`);
  return value as T;
}

export interface GenerateImage {
  prompt: string;
  /** PNG de partida. */
  reference?: Uint8Array;
  width: number;
  height: number;
  signal?: AbortSignal;
}

/** La imagen generada, en PNG. Falla con un aviso claro si no es una imagen o es enorme. */
export async function generateImage({ prompt, reference, width, height, signal }: GenerateImage): Promise<Uint8Array> {
  const r = resolve("image");
  if (!r) throw new Error("Conecta un proveedor de imágenes en Ajustes › IA.");
  if (!(await ensureConsent(r.provider))) throw abortError();
  const out = await job(signal, (id) =>
    transport().image(id, r.provider.id, r.model, useAi.getState().prefs.customUrl || undefined, { prompt, reference: reference && toB64(reference), width, height }),
  );
  return toPng(fromB64(out.png), out.mime);
}

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";
