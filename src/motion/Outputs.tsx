/** Llevar un movimiento fuera: a Godot, a Unity, a JSON, o cocido en frames. */
import { useState } from "react";
import { Button } from "../ui/button";
import { NumberField, Segmented, TextField } from "../ui/controls";
import { Popover } from "../ui/overlays";
import { platform, stripExt } from "../platform";
import { readText } from "../state/save";
import { run, setFrame, toast, type Doc } from "../state/store";
import { DecimalField } from "./DecimalField";
import type { Motion } from "./curves";

type Target = "godot" | "unity" | "json";
const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "movimiento";
const text = (s: string) => new TextEncoder().encode(s);

export function ExportMotion({ doc, index, motion }: { doc: Doc; index: number; motion: Motion }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Target>("godot");
  const [node, setNode] = useState(".");
  const [origin, setOrigin] = useState<[number, number]>([0, 0]);
  const [ppu, setPpu] = useState(100);
  const [busy, setBusy] = useState(false);

  const go = async () => {
    setBusy(true);
    try {
      const base = `${stripExt(doc.name)}-${slug(motion.name)}`;
      const e = doc.engine;
      if (target === "godot") {
        const t = await platform.pickSave(`${base}.tres`, "tres");
        if (!t) return;
        const old = await readText(t);
        await platform.write(t, text(e.motion_export_godot(index, node, origin[0], origin[1], old)));
      } else if (target === "unity") {
        const t = await platform.pickSave(`${base}.anim`, "anim", (n) => [n, `${n}.meta`]);
        if (!t) return;
        const meta = platform.sibling(t, `${t.name}.meta`);
        const old = await readText(meta);
        await platform.write(t, text(e.motion_export_unity(index, ppu)));
        await platform.write(meta, text(e.motion_export_unity_meta(index, old)));
      } else {
        const t = await platform.pickSave(`${base}.json`, "json");
        if (!t) return;
        await platform.write(t, text(e.motion_export_json(index)));
      }
      setOpen(false);
      toast({ kind: "success", title: `Movimiento «${motion.name}» exportado para ${target === "godot" ? "Godot 4" : target === "unity" ? "Unity" : "JSON"}` });
    } catch (err) {
      toast({ kind: "error", title: `No se pudo exportar. ${String((err as Error)?.message ?? err)}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      title="Exportar movimiento"
      width="w-80"
      side="top"
      trigger={<Button>Exportar…</Button>}
    >
      <div className="flex flex-col gap-3">
        <Segmented<Target> label="Destino" value={target} onChange={setTarget} items={[{ value: "godot", label: "Godot 4" }, { value: "unity", label: "Unity" }, { value: "json", label: "JSON" }]} />
        {target === "godot" && (
          <>
            <TextField label="Nodo animado" value={node} onChange={setNode} maxLength={128} />
            <div className="flex gap-3">
              <DecimalField label="X" unit="px" value={origin[0]} onChange={(v) => setOrigin([v, origin[1]])} width="w-24" />
              <DecimalField label="Y" unit="px" value={origin[1]} onChange={(v) => setOrigin([origin[0], v])} width="w-24" />
            </div>
            <p className="text-sm text-text-muted">Un .tres de Animation con pistas Bézier. «Nodo animado» es la ruta desde el nodo raíz del AnimationPlayer (el punto es el propio nodo); X e Y, dónde está el nodo en reposo. En Godot, Y crece hacia abajo.</p>
          </>
        )}
        {target === "unity" && (
          <>
            <NumberField label="Píxeles por unidad" value={ppu} min={1} max={10000} width="w-20" onChange={setPpu} />
            <Segmented label="Sugerencias" value={String(ppu)} onChange={(v) => setPpu(Number(v))} items={[{ value: "16", label: "16" }, { value: "32", label: "32" }, { value: "100", label: "100" }]} />
            <p className="text-sm text-text-muted">Un .anim con su .meta; el guid no cambia entre exportaciones. Usa el mismo valor que en la importación de la imagen (100 es el de Unity; 16 o 32 son habituales en pixel art). En Unity, Y crece hacia arriba.</p>
          </>
        )}
        {target === "json" && <p className="text-sm text-text-muted">Las claves y sus tangentes, con las unidades escritas en el archivo (docs/movimiento.md).</p>}
        <div className="flex justify-end">
          <Button variant="primary" loading={busy} onClick={() => void go()}>Exportar…</Button>
        </div>
      </div>
    </Popover>
  );
}

export function BakeMotion({ doc, index, motion }: { doc: Doc; index: number; motion: Motion }) {
  const [open, setOpen] = useState(false);
  const avg = doc.meta.frames.reduce((a, f) => a + f.duration_ms, 0) / doc.meta.frames.length;
  const [fps, setFps] = useState(Math.min(60, Math.max(1, Math.round(1000 / avg))));
  const n = Math.max(1, Math.round(motion.duration * fps));
  const go = () => {
    const r = run((d) => d.engine.motion_bake(index, d.frame, fps));
    if (!r) return;
    setOpen(false);
    setFrame(r[0]);
    toast({ kind: "success", title: `${r[1]} frames nuevos, del ${r[0] + 1} al ${r[0] + r[1]}, con la etiqueta «${motion.name}»` });
  };
  return (
    <Popover open={open} onOpenChange={setOpen} title="Convertir en frames" width="w-80" side="top" trigger={<Button>Convertir en frames…</Button>}>
      <div className="flex flex-col gap-3">
        <NumberField label="Frames por segundo" value={fps} min={1} max={120} width="w-16" onChange={setFps} />
        <p className="text-sm text-text-muted" aria-live="polite">
          {`Se añadirán ${n} ${n === 1 ? "frame" : "frames"} al final (${motion.duration} s a ${fps} por segundo), a partir del frame ${doc.frame + 1}, en una capa nueva y con la etiqueta «${motion.name}». Las posiciones se redondean a píxel entero y el lienzo crece si hace falta. Se deshace de una vez.`}
        </p>
        <div className="flex justify-end">
          <Button variant="primary" onClick={go}>Convertir</Button>
        </div>
      </div>
    </Popover>
  );
}
