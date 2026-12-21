/**
 * El esqueleto en la ventana: qué pieza está elegida, el gesto en curso y la
 * pose copiada. El esqueleto vive en el motor (con deshacer); aquí solo se lee.
 * Mientras se arrastra, el lienzo enseña `rig_preview` sin escribir nada; al
 * soltar se guarda la clave y se genera ese frame.
 */
import { create } from "zustand";
import { silhouettePixels, type Ease, type GenReport, type LocalPose, type RigJson, type RotateMethod } from "../engine/engine";
import { activeDoc, refresh, say, toast, useApp, type Doc } from "./store";

export interface RigDrag {
  bone: number;
  /** En el reposo se mueve la articulación, no se posa. */
  rest: boolean;
  /** ⌥: mover sin girar. */
  moveOnly: boolean;
  base: LocalPose;
  local: LocalPose;
  joint: [number, number];
  /** Dónde se pulsó y el ángulo del puntero respecto de la articulación (grados). */
  start: { x: number; y: number };
  startAngle: number;
  /** El centro de la articulación en el mundo, en píxeles finos. */
  center: [number, number];
}

interface RigState {
  docId: string | null;
  selected: number | null;
  drag: RigDrag | null;
  clipboard: [number, LocalPose][] | null;
}

export const useRig = create<RigState>(() => ({ docId: null, selected: null, drag: null, clipboard: null }));

const listeners = new Set<() => void>();
/** Para repintar el lienzo cuando cambia la vista previa. */
export function onRigChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = () => listeners.forEach((f) => f());

export const readRig = (d: Doc): RigJson | null => JSON.parse(d.engine.rig());
export const rigOn = (d: Doc | null) => !!d && useApp.getState().tool === "bones" && !!readRig(d);
const sub = (d: Doc) => d.meta.subdivision;

/** «Esqueleto…»: sin esqueleto, el diálogo para crearlo; con él, la herramienta. */
export function openRig() {
  const d = activeDoc();
  if (!d) return;
  if (readRig(d)) useApp.setState({ tool: "bones" });
  else useApp.setState({ dialog: { kind: "rigCreate" } });
}

/** Crea el esqueleto con esas capas; el frame activo es el reposo. */
export function createRig(d: Doc, layers: number[]) {
  try {
    const skipped = Array.from(d.engine.rig_create(Uint32Array.from(layers), d.frame));
    refresh(d.id);
    useRig.setState({ docId: d.id, selected: readRig(d)?.bones[0]?.id ?? null, drag: null });
    useApp.setState({ tool: "bones" });
    const names = skipped.map((id) => d.meta.layers.find((l) => l.id === id)?.name ?? `capa ${id}`);
    toast({
      title: names.length ? `Esqueleto creado. Sin dibujo en este frame, se ignoró: ${names.join(", ")}` : "Esqueleto creado: arrastra una pieza en otro frame para posarla",
      kind: names.length ? "info" : "success",
    });
  } catch (e) {
    say(String((e as Error).message ?? e));
  }
}

/** Por hueso, en el orden de `bones`: ángulo y articulación en el mundo. */
export function worldOf(d: Doc, frame: number): { angle: number; joint: [number, number] }[] {
  const v = d.engine.rig_world(frame);
  const out = [];
  for (let i = 0; i + 2 < v.length; i += 3) out.push({ angle: v[i], joint: [v[i + 1], v[i + 2]] as [number, number] });
  return out;
}

const poseOf = (d: Doc, frame: number, bone: number): LocalPose => {
  const p: [number, LocalPose][] = JSON.parse(d.engine.rig_pose_at(frame));
  return p.find(([b]) => b === bone)?.[1] ?? { angle: 0, dx: 0, dy: 0 };
};

/** La pieza en (x, y) finos: la articulación más cerca (en el reposo), si no la capa más alta con píxel ahí. */
export function pickAt(d: Doc, x: number, y: number): number | null {
  const r = readRig(d);
  if (!r) return null;
  const w = worldOf(d, d.frame);
  const near = (max: number) => {
    let best: { id: number; dist: number } | null = null;
    r.bones.forEach((b, i) => {
      const j = w[i]?.joint ?? b.joint;
      const dist = Math.hypot(x - (j[0] + 0.5), y - (j[1] + 0.5));
      if (dist <= max && (!best || dist < best.dist)) best = { id: b.id, dist };
    });
    return (best as { id: number } | null)?.id ?? null;
  };
  const k = sub(d);
  if (d.frame === r.rest_frame) {
    const j = near(1.5 * k);
    if (j !== null) return j;
  }
  const order = d.meta.layers.map((l) => l.id);
  const top = [...r.bones].sort((a, b) => order.indexOf(b.layer) - order.indexOf(a.layer));
  const [fx, fy] = [Math.floor(x), Math.floor(y)];
  if (fx >= 0 && fy >= 0 && fx < d.meta.width && fy < d.meta.height) {
    for (const b of top) {
      if (silhouettePixels(d.engine, d.frame, b.layer)[(fy * d.meta.width + fx) * 4 + 3] > 0) return b.id;
    }
  }
  return near(3 * k);
}

const angleTo = (c: [number, number], x: number, y: number) => (Math.atan2(y - c[1], x - c[0]) * 180) / Math.PI;

/** Pulsar con Huesos: elige la pieza y empieza el gesto. False si no hay ninguna ahí. */
export function beginDrag(d: Doc, x: number, y: number, alt: boolean): boolean {
  const r = readRig(d);
  if (!r) return false;
  const bone = pickAt(d, x, y);
  if (bone === null) return false;
  const i = r.bones.findIndex((b) => b.id === bone);
  const w = worldOf(d, d.frame)[i];
  const center: [number, number] = [w.joint[0] + 0.5, w.joint[1] + 0.5];
  const base = poseOf(d, d.frame, bone);
  useRig.setState({
    docId: d.id,
    selected: bone,
    drag: { bone, rest: d.frame === r.rest_frame, moveOnly: alt, base, local: base, joint: r.bones[i].joint, start: { x, y }, startAngle: angleTo(center, x, y), center },
  });
  changed();
  return true;
}

/** Arrastrar: gira de 15° en 15° (⇧, de 1°); con ⌥, mueve en píxeles enteros; en el reposo, la articulación. */
export function updateDrag(d: Doc, x: number, y: number, shift: boolean) {
  const g = useRig.getState().drag;
  if (!g) return;
  const k = sub(d);
  let next: RigDrag;
  if (g.rest) {
    next = { ...g, joint: [Math.floor(x), Math.floor(y)] };
  } else if (g.moveOnly) {
    next = { ...g, local: { ...g.base, dx: g.base.dx + Math.round((x - g.start.x) / k) * k, dy: g.base.dy + Math.round((y - g.start.y) / k) * k } };
  } else {
    let delta = angleTo(g.center, x, y) - g.startAngle;
    delta = ((delta + 540) % 360) - 180;
    const step = shift ? 1 : 15;
    next = { ...g, local: { ...g.base, angle: g.base.angle + Math.round(delta / step) * step } };
  }
  useRig.setState({ drag: next });
  changed();
}

/** Soltar: guarda la clave (o la articulación) y genera el frame. */
export function endDrag(d: Doc) {
  const g = useRig.getState().drag;
  if (!g) return;
  useRig.setState({ drag: null });
  if (g.rest) {
    const was = readRig(d)?.bones.find((b) => b.id === g.bone)?.joint;
    if (was && (was[0] !== g.joint[0] || was[1] !== g.joint[1])) {
      d.engine.rig_set_joint(g.bone, g.joint[0], g.joint[1]);
      refresh(d.id);
      say("Articulación movida");
    }
  } else if (g.local.angle !== g.base.angle || g.local.dx !== g.base.dx || g.local.dy !== g.base.dy) {
    pose(d, g.bone, g.local);
  }
  changed();
}

/** Deja el gesto sin guardar nada (Esc, ⌘Z, cambiar de documento). */
export function cancelDrag() {
  if (!useRig.getState().drag) return false;
  useRig.setState({ drag: null });
  changed();
  return true;
}

/** Guarda la pose de una pieza en el frame activo y genera ese frame. */
export function pose(d: Doc, bone: number, l: LocalPose) {
  const key = readRig(d)?.keys.find((k) => k.frame === d.frame && k.bone === bone);
  oneStep(d, "posar", () => {
    try {
      d.engine.rig_set_key(d.frame, bone, l.angle, Math.round(l.dx), Math.round(l.dy), key?.ease ?? "smooth");
    } catch (e) {
      say(String((e as Error).message ?? e));
      return;
    }
    generate(d, d.frame, d.frame);
  });
}

/** Lo que hace `fn` (cambiar la pose y generar) queda en un solo paso de deshacer. */
function oneStep(d: Doc, label: string, fn: () => void) {
  const mark = d.engine.history_mark();
  try {
    fn();
  } finally {
    d.engine.history_join(mark, label);
    refresh(d.id);
  }
}

/** Genera el tramo sin pisar retoques; si los hay, ofrece reemplazarlos. */
export function generate(d: Doc, from: number, to: number, replace = false): GenReport | null {
  let r: GenReport;
  try {
    r = JSON.parse(d.engine.rig_generate(from, to, replace));
  } catch (e) {
    say(String((e as Error).message ?? e));
    return null;
  }
  refresh(d.id);
  const notes = [r.locked ? `${r.locked} cels de capas bloqueadas sin tocar` : "", r.clipped ? "algo quedó fuera del lienzo" : ""].filter(Boolean);
  if (r.kept) {
    toast({
      title: `${r.kept === 1 ? "Un frame retocado a mano se conservó" : `${r.kept} frames retocados a mano se conservaron`}${notes.length ? ` (${notes.join("; ")})` : ""}`,
      kind: "info",
      action: { label: "Reemplazar", onClick: () => void generate(d, from, to, true) },
    });
  } else if (notes.length) {
    say(`Frames generados: ${notes.join("; ")}`);
  }
  return r;
}

const selectedOrFirst = (d: Doc) => {
  const r = readRig(d);
  if (!r) return null;
  const s = useRig.getState().selected;
  return r.bones.some((b) => b.id === s) ? s! : (r.bones[0]?.id ?? null);
};

/** Teclado: girar `dAngle` grados o mover `dx`, `dy` píxeles finos la pieza elegida. */
export function nudge(d: Doc, dAngle: number, dx: number, dy: number) {
  const r = readRig(d);
  const bone = selectedOrFirst(d);
  if (!r || bone === null) return;
  useRig.setState({ selected: bone, docId: d.id });
  if (d.frame === r.rest_frame) {
    if (!dx && !dy) return say("En la pose de reposo no se gira: ahí se mueven las articulaciones (⌥ + flechas)");
    const j = r.bones.find((b) => b.id === bone)!.joint;
    d.engine.rig_set_joint(bone, j[0] + dx, j[1] + dy);
    refresh(d.id);
    changed();
    return;
  }
  const l = poseOf(d, d.frame, bone);
  pose(d, bone, { angle: l.angle + dAngle, dx: l.dx + dx, dy: l.dy + dy });
  changed();
}

/** Tab / ⇧Tab: la pieza siguiente o la anterior. */
export function selectNext(d: Doc, dir: 1 | -1): boolean {
  const r = readRig(d);
  if (!r || !r.bones.length) return false;
  const i = r.bones.findIndex((b) => b.id === useRig.getState().selected);
  const n = r.bones.length;
  // Pasada la última (o antes de la primera) no da la vuelta: el foco sigue.
  if (i >= 0 && (dir === 1 ? i === n - 1 : i === 0)) return false;
  const next = r.bones[i < 0 ? (dir === 1 ? 0 : n - 1) : i + dir];
  useRig.setState({ selected: next.id, docId: d.id });
  const name = d.meta.layers.find((l) => l.id === next.layer)?.name ?? "";
  say(`Pieza elegida: ${name}`);
  changed();
  return true;
}

/** ⌫: quita la clave de la pieza elegida en este frame y lo genera de nuevo. */
export function removeKey(d: Doc) {
  const bone = selectedOrFirst(d);
  const r = readRig(d);
  if (bone === null || !r?.keys.some((k) => k.frame === d.frame && k.bone === bone)) return;
  oneStep(d, "quitar pose", () => {
    d.engine.rig_remove_key(d.frame, bone);
    generate(d, d.frame, d.frame);
  });
  changed();
}

/** Los píxeles del frame activo con el gesto en curso, o null si no hay gesto. */
export function rigPreview(d: Doc): Uint8ClampedArray<ArrayBuffer> | null {
  const { drag, docId } = useRig.getState();
  if (!drag || drag.rest || docId !== d.id || useApp.getState().tool !== "bones") return null;
  const px = d.engine.rig_preview(d.frame, drag.bone, drag.local.angle, Math.round(drag.local.dx), Math.round(drag.local.dy));
  return new Uint8ClampedArray(px.buffer as ArrayBuffer, px.byteOffset, px.length);
}

/** La pose local de una pieza en un frame (lo que se ve, con o sin clave ahí). */
export const poseAt = poseOf;

/** Un cambio de esqueleto con su error a la barra de estado. True si fue bien. */
function act(d: Doc, fn: () => void): boolean {
  try {
    fn();
  } catch (e) {
    say(String((e as Error).message ?? e));
    return false;
  }
  refresh(d.id);
  changed();
  return true;
}

export const setParent = (d: Doc, bone: number, parent: number | null) => act(d, () => d.engine.rig_set_parent(bone, parent ?? -1));
export const setJoint = (d: Doc, bone: number, x: number, y: number) => act(d, () => d.engine.rig_set_joint(bone, x, y));
export const setMethod = (d: Doc, m: RotateMethod) => act(d, () => d.engine.rig_set_method(m));

/** Cambia cómo sigue la clave de la pieza en este frame (si hay clave). */
export function setEase(d: Doc, bone: number, ease: Ease) {
  const keys = (readRig(d)?.keys ?? []).filter((x) => x.bone === bone).map((x) => x.frame);
  const k = readRig(d)?.keys.find((x) => x.frame === d.frame && x.bone === bone);
  if (!k) return;
  // Solo cambia el tramo entre la clave anterior y la siguiente de esta pieza.
  const from = Math.max(-1, ...keys.filter((f) => f < k.frame)) + 1 || k.frame;
  const next = keys.filter((f) => f > k.frame);
  const to = next.length ? Math.min(...next) : k.frame;
  oneStep(d, "cómo sigue", () => act(d, () => d.engine.rig_set_key(k.frame, bone, k.angle, k.dx, k.dy, ease)) && generate(d, Math.min(from, k.frame), to));
}

export function copyPose(d: Doc) {
  useRig.setState({ clipboard: JSON.parse(d.engine.rig_pose_at(d.frame)) });
  say(`Pose del frame ${d.frame + 1} copiada`);
}

export function pastePose(d: Doc) {
  const c = useRig.getState().clipboard;
  if (c) oneStep(d, "pegar pose", () => act(d, () => d.engine.rig_paste_pose(d.frame, JSON.stringify(c))) && generate(d, d.frame, d.frame));
}

/** Sin claves en este frame: vuelve a lo que dicen los frames vecinos (o al reposo). */
export function clearPose(d: Doc) {
  oneStep(d, "pose de reposo", () => act(d, () => d.engine.rig_clear_frame(d.frame)) && generate(d, d.frame, d.frame));
}

export function deleteRig(d: Doc) {
  if (act(d, () => d.engine.rig_delete())) {
    useRig.setState({ selected: null, drag: null });
    toast({ title: "Esqueleto borrado: los píxeles se quedan como están", kind: "info" });
  }
}

/** «Generar frames» del diálogo: escribe el tramo y cuenta qué pasó. */
export function generateRange(d: Doc, from: number, to: number, replace: boolean) {
  let r: GenReport;
  try {
    r = JSON.parse(d.engine.rig_generate(from, to, replace));
  } catch (e) {
    say(String((e as Error).message ?? e));
    return;
  }
  refresh(d.id);
  changed();
  const parts = [r.written === 1 ? "1 frame generado" : `${r.written} frames generados`];
  if (r.kept) parts.push(`${r.kept} con retoques se conservaron`);
  if (r.locked) parts.push(`${r.locked} en capas bloqueadas`);
  if (r.clipped) parts.push("Algo quedó fuera del lienzo");
  toast({ title: parts.join(" · "), kind: r.kept || r.locked || r.clipped ? "info" : "success" });
}

/** El tramo que propone el diálogo: la etiqueta del frame activo; si no, de la primera a la última clave. */
export function defaultRange(d: Doc): [number, number] {
  const last = d.meta.frames.length - 1;
  const tag = d.meta.tags.find((t) => t.from <= d.frame && d.frame <= t.to);
  if (tag) return [tag.from, tag.to];
  const frames = readRig(d)?.keys.map((k) => k.frame) ?? [];
  return frames.length ? [Math.min(...frames), Math.max(...frames)] : [0, last];
}

// Otro documento, otra herramienta o deshacer desde fuera: el gesto se pierde.
// Y si un cambio de frames movió el reposo, se avisa.
const restOf = new Map<string, number>();
useApp.subscribe((s, p) => {
  if (s.activeId !== p.activeId || s.tool !== p.tool) cancelDrag();
  const d = s.docs.find((x) => x.id === s.activeId);
  const before = p.docs.find((x) => x.id === s.activeId);
  if (!d || d.meta === before?.meta) return;
  const rest = readRig(d)?.rest_frame;
  const was = restOf.get(d.id);
  if (rest === undefined) restOf.delete(d.id);
  else restOf.set(d.id, rest);
  if (rest !== undefined && was !== undefined && rest !== was) {
    toast({ title: `La pose de reposo pasó al frame ${rest + 1}`, kind: "info" });
  }
});
