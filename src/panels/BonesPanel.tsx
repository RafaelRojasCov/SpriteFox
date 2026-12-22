/**
 * El panel «Esqueleto» de la herramienta Huesos: las piezas y de qué cuelga
 * cada una, la pose de la elegida en este frame, el método de giro y lo que se
 * hace con el esqueleto entero.
 */
import { useState } from "react";
import { clsx } from "clsx";
import { Bone } from "lucide-react";
import type { Ease, RotateMethod } from "../engine/engine";
import { clearPose, copyPose, deleteRig, openRig, pastePose, pose, poseAt, readRig, setEase, setJoint, setMethod, setParent, useRig } from "../state/rig";
import { useApp, type Doc } from "../state/store";
import { Button } from "../ui/button";
import { NumberField, Segmented, Select } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";

/** «Nada» en el selector de padre: en el selector, un valor vacío quiere decir «sin elegir». */
const NO_PARENT = "none";

const METHODS: { value: RotateMethod; label: string }[] = [
  { value: "edges", label: "Líneas limpias" },
  { value: "rotsprite", label: "RotSprite" },
  { value: "shear", label: "Cizalla" },
  { value: "dominant", label: "Dominante" },
  { value: "nearest", label: "Rápido" },
];

const EASES: { value: Ease; label: string }[] = [
  { value: "smooth", label: "Suave" },
  { value: "linear", label: "Recta" },
  { value: "hold", label: "Se mantiene" },
];

/** Una medida con su nombre a la izquierda, como en el panel de Luz. */
function Field({ label, unit, value, min, max, onChange }: { label: string; unit?: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span aria-hidden className="min-w-0 truncate text-sm text-text-muted">{label}</span>
      <NumberField label={label} hideLabel unit={unit} size="sm" width="w-24" value={value} min={min} max={max} onChange={onChange} />
    </div>
  );
}

export function BonesPanel({ doc }: { doc: Doc }) {
  const on = useApp((s) => s.tool === "bones");
  const { selected, clipboard } = useRig();
  useRig((s) => s.drag);
  const [asking, setAsking] = useState(false);
  if (!on) return null;
  const rig = readRig(doc);
  const name = (layer: number) => doc.meta.layers.find((l) => l.id === layer)?.name ?? `Capa ${layer}`;
  const k = doc.meta.subdivision;

  if (!rig) {
    return (
      <section aria-label="Esqueleto" className="flex flex-col gap-2.5 border-t border-l border-border bg-surface p-2">
        <Header />
        <p className="text-sm text-text-muted">Este sprite no tiene esqueleto. Pon cada parte del personaje en su capa y crea uno: luego se posa arrastrando las piezas.</p>
        <Button size="sm" onClick={openRig}>Crear esqueleto…</Button>
      </section>
    );
  }

  const rest = doc.frame === rig.rest_frame;
  const bone = rig.bones.find((b) => b.id === selected) ?? rig.bones[0];
  const local = poseAt(doc, doc.frame, bone.id);
  const key = rig.keys.find((x) => x.frame === doc.frame && x.bone === bone.id);
  const set = (p: Partial<typeof local>) => pose(doc, bone.id, { ...local, ...p });

  return (
    <section aria-label="Esqueleto" className="flex max-h-[60%] shrink flex-col gap-2.5 overflow-y-auto border-t border-l border-border bg-surface p-2 *:shrink-0 [@media(max-height:700px)]:max-h-[85%]">
      <Header />
      <ul aria-label="Piezas" className="flex flex-col gap-1">
        {rig.bones.map((b) => (
          <li key={b.id} className="flex items-center gap-1.5">
            <button
              type="button"
              aria-pressed={b.id === bone.id}
              onClick={() => useRig.setState({ selected: b.id, docId: doc.id })}
              className={clsx("min-w-0 flex-1 truncate rounded-xs px-1.5 py-0.5 text-left text-sm", b.id === bone.id ? "bg-surface-selected ring-1 ring-border-input" : "hover:bg-surface-hover")}
            >
              {name(b.layer)}
            </button>
            <Select
              label={`${name(b.layer)} cuelga de`}
              hideLabel
              size="sm"
              width="w-28"
              value={b.parent === null ? NO_PARENT : String(b.parent)}
              onChange={(v) => setParent(doc, b.id, v === NO_PARENT ? null : Number(v))}
              options={[{ value: NO_PARENT, label: "Nada" }, ...rig.bones.filter((o) => o.id !== b.id).map((o) => ({ value: String(o.id), label: name(o.layer) }))]}
            />
          </li>
        ))}
      </ul>
      <p className="-mt-1 text-xs text-text-muted">A la derecha, de qué pieza cuelga cada una: al girar la de arriba, la sigue.</p>

      <div role="group" aria-label={`Pose de ${name(bone.layer)}`} className="flex flex-col gap-1.5">
        <h3 className="text-sm font-medium">{name(bone.layer)}{rest ? " · articulación" : key ? " · pose clave" : " · pose calculada"}</h3>
        {rest ? (
          <>
            <Field label="Articulación X" unit="px" value={bone.joint[0] / k} min={-4096} max={8192} onChange={(v) => setJoint(doc, bone.id, Math.round(v * k), bone.joint[1])} />
            <Field label="Articulación Y" unit="px" value={bone.joint[1] / k} min={-4096} max={8192} onChange={(v) => setJoint(doc, bone.id, bone.joint[0], Math.round(v * k))} />
          </>
        ) : (
          <>
            <Field label="Ángulo" unit="°" value={Math.round(local.angle)} min={-3600} max={3600} onChange={(v) => set({ angle: v })} />
            <Field label="X" unit="px" value={Math.round(local.dx / k)} min={-4096} max={4096} onChange={(v) => set({ dx: v * k })} />
            <Field label="Y" unit="px" value={Math.round(local.dy / k)} min={-4096} max={4096} onChange={(v) => set({ dy: v * k })} />
            <div className="flex items-center justify-between gap-2">
              <span aria-hidden className="text-sm text-text-muted">Cómo sigue</span>
              <Segmented label="Cómo sigue" size="sm" value={key?.ease ?? "smooth"} disabled={!key} title={key ? undefined : "Sin pose clave en este frame"} onChange={(v) => setEase(doc, bone.id, v)} items={EASES} />
            </div>
          </>
        )}
      </div>

      <Select label="Método de giro" size="sm" width="w-36" value={rig.method} onChange={(v) => setMethod(doc, v as RotateMethod)} options={METHODS} />

      <div className="flex flex-wrap gap-1">
        <Button size="sm" disabled={rest} onClick={() => copyPose(doc)}>Copiar pose</Button>
        <Button size="sm" disabled={rest || !clipboard} onClick={() => pastePose(doc)}>Pegar pose</Button>
        <Button size="sm" disabled={rest || !rig.keys.some((x) => x.frame === doc.frame)} onClick={() => clearPose(doc)}>Pose de reposo</Button>
      </div>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="primary" onClick={() => useApp.setState({ dialog: { kind: "rigGenerate" } })}>Generar frames…</Button>
        <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>Borrar esqueleto</Button>
      </div>

      {asking && (
        <Dialog
          open
          onOpenChange={(o) => !o && setAsking(false)}
          title="Borrar esqueleto"
          size="sm"
          onSubmit={() => {
            setAsking(false);
            deleteRig(doc);
          }}
          actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="danger">Borrar</Button></>}
        >
          <p className="text-sm">Se quitan las piezas y las poses. Los píxeles se quedan como están: los frames generados siguen ahí para retocarlos.</p>
        </Dialog>
      )}
    </section>
  );
}

function Header() {
  return (
    <header className="flex h-6 items-center gap-1.5">
      <Bone size={14} aria-hidden className="shrink-0 text-text-muted" />
      <h2 className="min-w-0 flex-1 truncate text-sm font-medium">Esqueleto</h2>
    </header>
  );
}
