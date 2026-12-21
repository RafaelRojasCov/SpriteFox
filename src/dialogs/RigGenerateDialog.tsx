/** «Generar frames»: escribe la pose de cada pieza en el tramo, sin pisar retoques salvo que se pida. */
import { useState } from "react";
import { Button } from "../ui/button";
import { NumberField, Segmented } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { useApp, type Doc } from "../state/store";
import { defaultRange, generateRange, readRig } from "../state/rig";

const close = () => useApp.setState({ dialog: null });

export function RigGenerateDialog({ doc }: { doc: Doc }) {
  const n = doc.meta.frames.length;
  const [a0, b0] = defaultRange(doc);
  const [from, setFrom] = useState(a0 + 1);
  const [to, setTo] = useState(b0 + 1);
  const [keep, setKeep] = useState<"keep" | "replace">("keep");
  const [lo, hi] = [Math.min(from, to) - 1, Math.max(from, to) - 1];
  const touched = Array.from(doc.engine.rig_touched(lo, hi));
  const rest = readRig(doc)?.rest_frame ?? 0;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title="Generar frames"
      size="sm"
      onSubmit={() => {
        close();
        generateRange(doc, lo, hi, touched.length > 0 && keep === "replace");
      }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary">Generar</Button></>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-muted">
          Dibuja cada pieza con su pose en cada frame del tramo, salvo el de reposo (el {rest + 1}). Se deshace de una vez.
        </p>
        <div className="flex flex-wrap gap-4">
          <NumberField label="Desde el frame" value={from} min={1} max={n} onChange={setFrom} />
          <NumberField label="Hasta el frame" value={to} min={1} max={n} onChange={setTo} />
        </div>
        {touched.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-sm">{touched.length === 1 ? "1 frame tiene retoques a mano" : `${touched.length} frames tienen retoques a mano`} ({touched.map((f) => f + 1).join(", ")}).</p>
            <Segmented label="Retoques a mano" value={keep} onChange={setKeep} items={[{ value: "keep", label: "Conservar retoques" }, { value: "replace", label: "Reemplazar" }]} />
          </div>
        )}
      </div>
    </Dialog>
  );
}
