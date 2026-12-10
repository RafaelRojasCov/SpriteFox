/** Copiar y pegar frames, capas y cels enteros, en el mismo sprite o en otro. */
import type { Clip, Engine } from "../engine/engine";
import { platform } from "../platform";
import { activeDoc, chosenLayers, frameSpan, patchDoc, run, say, useApp } from "./store";
import { deleteFrames } from "./timeline";

export interface TimelineClip {
  kind: "frames" | "layers" | "cels";
  clip: Clip;
  /** «el frame», «3 capas»… */
  what: string;
}

interface Pasted { frame: number; frames: number; layers: number[]; new_layers: number; new_frames: number }

/** Lo que se copia en SpriteFox, también para las demás apps (si es una imagen). */
export const tellSystem = (png: Uint8Array | null) => void platform.copied(png).catch(() => {});

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function keep(kind: TimelineClip["kind"], make: (e: Engine) => Clip) {
  const clip = run((d) => make(d.engine));
  if (!clip) return false;
  const n = kind === "frames" ? clip.frames() : kind === "layers" ? clip.layers() : clip.frames() * clip.layers();
  const what = plural(n, kind === "frames" ? "frame" : kind === "layers" ? "capa" : "cel");
  // Lo último copiado es lo que se pega: los píxeles copiados antes se olvidan.
  useApp.getState().timelineClip?.clip.free();
  useApp.setState({ timelineClip: { kind, clip, what }, clipboard: null });
  const d = activeDoc();
  // De los frames, para las demás apps, la imagen del primero.
  tellSystem(kind === "frames" && d ? d.engine.export_png(frameSpan(d)[0], 1, false) : null);
  say(`Copiado: ${what}. ⌘V lo pega aquí o en otro sprite`);
  return true;
}

export function copyFrames() {
  const d = activeDoc();
  if (!d) return;
  const [a, b] = frameSpan(d);
  keep("frames", (e) => e.copy_frames(a, b));
}

export function cutFrames() {
  const d = activeDoc();
  if (!d) return;
  const [a, b] = frameSpan(d);
  if (b - a + 1 >= d.meta.frames.length) return say("No se pueden cortar todos los frames: el sprite necesita al menos uno");
  if (!keep("frames", (e) => e.copy_frames(a, b))) return;
  deleteFrames();
  say(`Cortado: ${plural(b - a + 1, "frame")}`);
}

export function copyLayers() {
  const d = activeDoc();
  if (d) keep("layers", (e) => e.copy_layers(new Uint32Array(chosenLayers(d))));
}

export function copyCels() {
  const d = activeDoc();
  if (!d) return;
  const [a, b] = frameSpan(d);
  keep("cels", (e) => e.copy_cels(new Uint32Array(chosenLayers(d)), a, b));
}

/** Pega los frames detrás, las capas encima y los cels en el sitio. */
export function pasteTimeline() {
  const d = activeDoc();
  const c = useApp.getState().timelineClip;
  if (!d || !c) return;
  const [a, b] = frameSpan(d);
  const p = run((x): Pasted => JSON.parse(x.engine.paste_clip(c.clip, new Uint32Array(chosenLayers(x)), c.kind === "frames" ? b : a)));
  if (!p) return;
  show(d.id, p, c.kind);
  const extra = [
    c.kind !== "layers" && p.new_layers > 0 && plural(p.new_layers, "capa"),
    c.kind !== "frames" && p.new_frames > 0 && plural(p.new_frames, "frame"),
  ].filter(Boolean).join(" y ");
  say(`Pegado: ${c.what}${extra ? `. Para que cupiera se ha añadido: ${extra}` : ""}`);
}

export function duplicateLayers() {
  const d = activeDoc();
  if (!d) return;
  const p = run((x): Pasted => JSON.parse(x.engine.layers_duplicate(new Uint32Array(chosenLayers(x)))));
  if (p) show(d.id, p, "layers");
}

/** Deja elegido lo que se acaba de pegar. */
function show(id: string, p: Pasted, kind: TimelineClip["kind"]) {
  if (kind !== "layers") patchDoc(id, { frame: p.frame, range: p.frames > 1 ? [p.frame, p.frame + p.frames - 1] : null });
  if (kind !== "frames" && p.layers.length) {
    patchDoc(id, { layer: p.layers[p.layers.length - 1], layers: p.layers.length > 1 ? p.layers : null });
  }
}
