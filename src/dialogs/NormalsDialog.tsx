/** Crear mapa de normales: ajustes y vista previa en vivo sobre el lienzo. */
import { useEffect, useState } from "react";
import { Button } from "../ui/button";
import { Checkbox, NumberField, Select } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { useApp, type Doc } from "../state/store";
import { baseLayer, createNormals, normalPresets, setNormals, type NormalParams } from "../state/normals";

const close = () => useApp.setState({ dialog: null });

export function NormalsDialog({ doc }: { doc: Doc }) {
  const presets = normalPresets();
  const [preset, setPreset] = useState(presets[0].id);
  const [p, setP] = useState<NormalParams>(presets[0].params);
  const [all, setAll] = useState(false);
  const layer = baseLayer(doc);
  const name = doc.meta.layers.find((l) => l.id === layer)?.name ?? "";
  const frames = doc.meta.frames.length;
  const hasMap = doc.meta.layers.some((l) => l.normal_of === layer);
  const change = (patch: Partial<NormalParams>) => setP((s) => ({ ...s, ...patch }));

  // La vista previa se ve en el lienzo mientras el diálogo está abierto.
  useEffect(() => {
    setNormals({ preview: { layer, params: p } });
  }, [layer, p]);
  useEffect(() => () => setNormals({ preview: null }), []);

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title="Crear mapa de normales"
      size="md"
      onSubmit={() => {
        const f = doc.frame;
        close();
        createNormals(layer, all ? 0 : f, all ? frames - 1 : f, p);
      }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary">{hasMap ? "Rehacer el mapa" : "Crear"}</Button></>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-muted">
          Calcula hacia dónde mira cada píxel de «{name}» según su forma y su luminosidad. Se ve sobre el lienzo mientras ajustas.
          {hasMap && " Esta capa ya tiene un mapa: se sustituye."}
        </p>
        <Select
          label="Ajuste preparado"
          value={preset}
          width="w-52"
          onChange={(id) => {
            setPreset(id);
            setP(presets.find((x) => x.id === id)!.params);
          }}
          options={presets.map((x) => ({ value: x.id, label: x.name }))}
        />
        <div className="flex flex-wrap items-start gap-4">
          <NumberField label="Fuerza de la forma" value={Math.round(p.shape * 100)} min={0} max={200} unit="%" width="w-20" onChange={(v) => change({ shape: v / 100 })} />
          <NumberField label="Fuerza del detalle" value={Math.round(p.detail * 100)} min={0} max={200} unit="%" width="w-20" onChange={(v) => change({ detail: v / 100 })} />
          <NumberField label="Ancho del borde" value={p.edge} min={1} max={16} unit="px" onChange={(v) => change({ edge: v })} />
          <NumberField label="Facetas" value={p.facets} min={0} max={16} onChange={(v) => change({ facets: v === 1 ? 0 : v })} />
        </div>
        <p className="-mt-2 text-xs text-text-muted">Facetas: agrupa las inclinaciones en esa cantidad de direcciones (0 = sin agrupar).</p>
        <div className="flex flex-col gap-2">
          <Checkbox label="Unir contornos: las líneas oscuras toman la normal de su vecino interior" checked={p.join} onChange={(v) => change({ join: v })} />
          <Checkbox label="Invertir X" checked={p.invert_x} onChange={(v) => change({ invert_x: v })} />
          <Checkbox label="Invertir Y (estilo DirectX)" checked={p.invert_y} onChange={(v) => change({ invert_y: v })} />
          {frames > 1 && <Checkbox label={`Todos los frames de la capa (${frames})`} checked={all} onChange={setAll} />}
        </div>
      </div>
    </Dialog>
  );
}
