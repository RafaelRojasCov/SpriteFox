/**
 * Diálogos de las capas de tiles (ver docs/tilemaps.md): capa de tiles nueva,
 * convertir una capa de imagen y propiedades del tileset.
 */
import { useState } from "react";
import { Button } from "../ui/button";
import { NumberField, Segmented, Select, TextField } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { LinkSizeButton, useLinkedSize } from "./LinkedSize";
import { activeTileset, addTilemapLayer, setTileset, toTilemap } from "../state/tiles";
import { useApp, type Doc } from "../state/store";
import type { TilesetMeta } from "../engine/engine";

const close = () => useApp.setState({ dialog: null });
const onOpenChange = (o: boolean) => { if (!o) close(); };

/** El tile más grande que acepta el motor (px). */
const MAX_TILE = 1024;

/** «Tileset 1 · 16×16, 5 tiles». */
export const tilesetLabel = (t: TilesetMeta) => `${t.name} · ${t.tile_w}×${t.tile_h}, ${t.count - 1} ${t.count === 2 ? "tile" : "tiles"}`;

/** En cuántas celdas queda el lienzo con tiles de w×h. */
function gridText(doc: Doc, w: number, h: number) {
  // Las medidas del motor van en sub-píxeles.
  const [pw, ph] = [doc.meta.width / doc.meta.subdivision, doc.meta.height / doc.meta.subdivision];
  const cols = Math.ceil(pw / w);
  const rows = Math.ceil(ph / h);
  const exact = pw % w === 0 && ph % h === 0;
  return `El lienzo de ${pw}×${ph} queda en ${cols}×${rows} ${cols * rows === 1 ? "celda" : "celdas"}${exact ? "." : "; las del borde, cortadas."}`;
}

/** Ancho y alto del tile, enlazados como los del sprite. */
function TileSize({ size, onValid }: { size: ReturnType<typeof useLinkedSize>; onValid: (side: 0 | 1, v: boolean) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-text-muted">Tamaño del tile</span>
      <div className="flex items-start gap-2">
        <NumberField label="Ancho" value={size.w} min={1} max={MAX_TILE} unit="px" onChange={size.setW} onValidityChange={(v) => onValid(0, v)} />
        <LinkSizeButton linked={size.linked} onToggle={size.toggle} />
        <NumberField label="Alto" value={size.h} min={1} max={MAX_TILE} unit="px" onChange={size.setH} onValidityChange={(v) => onValid(1, v)} />
      </div>
    </div>
  );
}

function useValid() {
  const [valid, setValid] = useState([true, true]);
  return { ok: valid[0] && valid[1], set: (side: 0 | 1, v: boolean) => setValid((s) => (side === 0 ? [v, s[1]] : [s[0], v])) };
}

/** Capa de tiles nueva, con un tileset nuevo o con uno que ya existe. */
export function NewTilemapDialog({ doc }: { doc: Doc }) {
  const sets = doc.meta.tilesets;
  const size = useLinkedSize([16, 16], MAX_TILE);
  const valid = useValid();
  const [from, setFrom] = useState<"new" | "existing">("new");
  const [chosen, setChosen] = useState(String(activeTileset(doc)?.id ?? sets[0]?.id ?? ""));
  const existing = from === "existing" ? sets.find((t) => String(t.id) === chosen) : undefined;
  const [w, h] = existing ? [existing.tile_w, existing.tile_h] : [size.w, size.h];
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Nueva capa de tiles"
      description="Se dibuja en una cuadrícula: cada celda enseña un tile del tileset, y cambiar un tile lo cambia en todas sus celdas."
      size="sm"
      onSubmit={() => { addTilemapLayer(w, h, existing?.id); close(); }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={!existing && !valid.ok}>Crear</Button></>}
    >
      <div className="flex flex-col gap-4">
        {sets.length > 0 && (
          <div className="flex flex-col items-start gap-1.5">
            <span className="text-sm text-text-muted">Tileset</span>
            <Segmented label="Tileset" value={from} onChange={setFrom} items={[{ value: "new", label: "Uno nuevo" }, { value: "existing", label: "Uno que ya existe" }]} />
          </div>
        )}
        {from === "existing" ? (
          <div className="flex flex-col gap-1.5">
            <Select label="Usar el tileset" hideLabel value={chosen} onChange={setChosen} width="w-full" options={sets.map((t) => ({ value: String(t.id), label: tilesetLabel(t) }))} />
            <p className="text-sm text-text-muted">Las dos capas comparten sus tiles: lo que pintes en uno se ve en ambas.</p>
          </div>
        ) : (
          <TileSize size={size} onValid={valid.set} />
        )}
        {/* Siempre dos líneas de alto: si el texto cambia al escribir, los botones no se mueven bajo el puntero. */}
        <p className="min-h-8 text-sm text-text-muted">{(existing || valid.ok) && gridText(doc, w, h)}</p>
      </div>
    </Dialog>
  );
}

/** La capa activa pasa a ser de tiles. */
export function ToTilemapDialog({ doc }: { doc: Doc }) {
  const size = useLinkedSize([16, 16], MAX_TILE);
  const valid = useValid();
  const layer = doc.meta.layers.find((l) => l.id === doc.layer);
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Convertir en capa de tiles"
      description={layer ? `${layer.name}: cada celda distinta de sus frames pasa a ser un tile. Las que se repiten, también volteadas o giradas, comparten el suyo.` : undefined}
      size="sm"
      onSubmit={() => { toTilemap(size.w, size.h); close(); }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={!valid.ok}>Convertir</Button></>}
    >
      <div className="flex flex-col gap-4">
        <TileSize size={size} onValid={valid.set} />
        <p className="min-h-8 text-sm text-text-muted">{valid.ok && gridText(doc, size.w, size.h)}</p>
      </div>
    </Dialog>
  );
}

/** Nombre del tileset de la capa activa y número de su primer tile. */
export function TilesetDialog({ doc }: { doc: Doc }) {
  const ts = activeTileset(doc);
  const [name, setName] = useState(ts?.name ?? "");
  const [base, setBase] = useState(ts?.base_index ?? 1);
  const [valid, setValid] = useState(true);
  if (!ts) return null;
  const users = doc.meta.layers.filter((l) => l.tileset === ts.id).length;
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Propiedades del tileset"
      description={`Tiles de ${ts.tile_w}×${ts.tile_h} píxeles. ${ts.count - 1} ${ts.count === 2 ? "tile" : "tiles"} más el vacío${users > 1 ? `, en ${users} capas` : ""}.`}
      size="sm"
      onSubmit={() => { setTileset(ts.id, { name: name.trim() || ts.name, base_index: base }); close(); }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={!valid}>Aplicar</Button></>}
    >
      <div className="flex flex-col gap-4">
        <TextField label="Nombre" value={name} onChange={setName} maxLength={256} autoFocus />
        <div className="flex flex-col gap-1.5">
          <NumberField label="Número del primer tile" value={base} min={-65536} max={65536} width="w-20" onChange={setBase} onValidityChange={setValid} />
          <p className="text-sm text-text-muted">Con qué número se enseña el primer tile después del vacío. Solo cambia cómo se ven los números.</p>
        </div>
      </div>
    </Dialog>
  );
}
