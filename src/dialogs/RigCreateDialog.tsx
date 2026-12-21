/** Crear el esqueleto: qué capas son piezas. El frame activo es la pose de reposo. */
import { useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { useApp, type Doc } from "../state/store";
import { createRig } from "../state/rig";

const close = () => useApp.setState({ dialog: null });

export function RigCreateDialog({ doc }: { doc: Doc }) {
  const layers = doc.meta.layers.filter((l) => l.kind === "image" && l.visible && l.normal_of == null).reverse();
  const group = doc.meta.layers.find((l) => l.id === doc.layer)?.parent ?? null;
  const inGroup = group === null ? [] : layers.filter((l) => l.parent === group);
  const [on, setOn] = useState<Set<number>>(() => new Set((inGroup.length >= 2 ? inGroup : layers).map((l) => l.id)));
  const toggle = (id: number, v: boolean) => setOn((s) => { const n = new Set(s); if (v) n.add(id); else n.delete(id); return n; });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title="Crear esqueleto"
      size="md"
      onSubmit={() => {
        close();
        // De abajo arriba, como en las capas: la primera pieza es la de más abajo.
        createRig(doc, doc.meta.layers.filter((l) => on.has(l.id)).map((l) => l.id));
      }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={on.size < 2}>Crear esqueleto</Button></>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-muted">
          Cada capa marcada es una pieza que se gira desde su articulación. El frame {doc.frame + 1} será la pose de reposo: de ahí sale el dibujo de cada pieza.
        </p>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Piezas</legend>
          {layers.map((l) => <Checkbox key={l.id} label={l.name} checked={on.has(l.id)} onChange={(v) => toggle(l.id, v)} />)}
        </fieldset>
        {on.size < 2 && <p className="text-xs text-text-muted">Marca al menos dos capas.</p>}
      </div>
    </Dialog>
  );
}
