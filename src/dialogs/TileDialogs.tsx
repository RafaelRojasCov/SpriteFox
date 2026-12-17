/**
 * Diálogos de las capas de tiles (ver docs/tilemaps.md): capa de tiles nueva,
 * convertir una capa de imagen y propiedades del tileset.
 */
import { useState, type ReactNode } from "react";
import { Button } from "../ui/button";
import { NumberField, Segmented, Select, TextField } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { LinkSizeButton, useLinkedSize } from "./LinkedSize";
import { activeTileset, addPatternLayer, addTilemapLayer, patternDivisions, setTileset, toTilemap, type PatternMirror } from "../state/tiles";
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

/** Un grupo de opciones con una sola elegida, con radios nativos (teclado y lectores de pantalla sin más). */
function Choices<T extends string>({ label, name, value, onChange, items }: {
  label: string;
  name: string;
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: string; recommended?: boolean; extra?: ReactNode }[];
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-base">{label}</legend>
      {items.map((it) => (
        <label key={it.value} className={`flex cursor-pointer items-start gap-2 rounded-sm border px-2.5 py-1.5 text-base ${value === it.value ? "border-border-input bg-surface-selected" : "border-border hover:bg-surface-hover"}`}>
          <input type="radio" name={name} value={it.value} checked={value === it.value} onChange={() => onChange(it.value)} className="mt-1 accent-accent" />
          <span className="flex flex-1 flex-col gap-1">
            <span>{it.label}{it.recommended && <span className="ml-2 text-sm text-text-muted">Recomendado</span>}</span>
            {it.extra}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const MIRRORS: Record<PatternMirror, string> = {
  none: "Igual en todas",
  x: "Espejado de izquierda a derecha",
  y: "Espejado de arriba abajo",
  xy: "Espejado en las cuatro direcciones",
};

/** Las celdas con una «F» volteada como quedaría en cada una; se enseñan hasta 8×8. */
function MirrorPreview({ cols, rows, mirror, tw, th }: { cols: number; rows: number; mirror: PatternMirror; tw: number; th: number }) {
  const [c, r] = [Math.min(cols, 8), Math.min(rows, 8)];
  // Las celdas con la forma del tile: el lado largo, 1.75rem; el corto, al menos 1rem.
  const side = (a: number, b: number) => `${Math.max(1, (1.75 * a) / Math.max(a, b))}rem`;
  return (
    <div aria-hidden className="grid w-fit gap-px rounded-sm bg-border p-px" style={{ gridTemplateColumns: `repeat(${c}, ${side(tw, th)})`, gridAutoRows: side(th, tw) }}>
      {Array.from({ length: c * r }, (_, i) => {
        const [x, y] = [i % c, Math.floor(i / c)];
        const flip = `scale(${(mirror === "x" || mirror === "xy") && x % 2 ? -1 : 1}, ${(mirror === "y" || mirror === "xy") && y % 2 ? -1 : 1})`;
        return (
          <span key={i} className="flex items-center justify-center bg-surface text-sm font-semibold text-text">
            <span style={{ transform: flip }}>F</span>
          </span>
        );
      })}
    </div>
  );
}

/**
 * Tileset automático en tres pasos: en cuántas celdas se parte el lienzo, si
 * se repiten iguales o espejadas, y a dibujar (lo de una celda sale en todas).
 */
export function AutoTilemapDialog({ doc }: { doc: Doc }) {
  const [pw, ph] = [doc.meta.width / doc.meta.subdivision, doc.meta.height / doc.meta.subdivision];
  const divisions = patternDivisions(pw, ph);
  const key = (d: { cols: number; rows: number }) => `${d.cols}x${d.rows}`;
  const [step, setStep] = useState(1);
  const [split, setSplit] = useState(divisions[0] ? key(divisions[0]) : "other");
  const [other, setOther] = useState([2, 2]);
  const [otherOk, setOtherOk] = useState([true, true]);
  const [mirrorChoice, setMirrorChoice] = useState<PatternMirror>("none");

  const picked = divisions.find((d) => key(d) === split);
  const [cols, rows] = picked ? [picked.cols, picked.rows] : other;
  const [tw, th] = [Math.ceil(pw / cols), Math.ceil(ph / rows)];
  const splitOk = !!picked || (otherOk[0] && otherOk[1]);
  const mirrors: PatternMirror[] = ["none", ...(cols >= 2 ? ["x" as const] : []), ...(rows >= 2 ? ["y" as const] : []), ...(cols >= 2 && rows >= 2 ? ["xy" as const] : [])];
  // Si al volver atrás la opción ya no existe, vale «igual en todas».
  const mirror = mirrors.includes(mirrorChoice) ? mirrorChoice : "none";
  const cells = cols * rows;

  const next = () => {
    if (step < 3) { setStep(step + 1); return; }
    addPatternLayer(cols, rows, mirror);
    close();
  };
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Crear tileset automático"
      description="Un solo dibujo que se repite por todo el lienzo."
      size="sm"
      onSubmit={() => { if (splitOk) next(); }}
      actions={
        <>
          <DialogClose asChild><Button>Cancelar</Button></DialogClose>
          {step > 1 && <Button onClick={() => setStep(step - 1)}>Atrás</Button>}
          {step < 3
            ? <Button key="next" type="submit" variant="primary" disabled={!splitOk}>Siguiente</Button>
            : <Button key="create" type="submit" variant="primary">Crear y dibujar</Button>}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Arriba y no en el pie: con los tres botones del último paso no cabe. */}
        <p className="-mb-2 text-sm text-text-muted">Paso {step} de 3</p>
        {step === 1 && (
          <>
            <Choices
              label="¿En cuántas partes divides el lienzo?"
              name="pattern-split"
              value={split}
              onChange={setSplit}
              items={[
                ...divisions.map((d, i) => ({ value: key(d), label: `${d.cols * d.rows} partes · ${d.cols}×${d.rows} · tiles de ${pw / d.cols}×${ph / d.rows}`, recommended: i === 0 })),
                { value: "other", label: "Otra", recommended: divisions.length === 0 },
              ]}
            />
            {split === "other" && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-start gap-2">
                  <NumberField label="Columnas" value={other[0]} min={1} max={64} onChange={(v) => setOther((o) => [v, o[1]])} onValidityChange={(v) => setOtherOk((o) => [v, o[1]])} />
                  <NumberField label="Filas" value={other[1]} min={1} max={64} onChange={(v) => setOther((o) => [o[0], v])} onValidityChange={(v) => setOtherOk((o) => [o[0], v])} />
                </div>
                <p className="min-h-8 text-sm text-text-muted">{otherOk[0] && otherOk[1] && gridText(doc, tw, th)}</p>
              </div>
            )}
          </>
        )}
        {step === 2 && (
          <>
            <Choices
              label="¿Cómo se repite el dibujo?"
              name="pattern-mirror"
              value={mirror}
              onChange={setMirrorChoice}
              items={mirrors.map((m) => ({ value: m, label: MIRRORS[m], recommended: m === "none" }))}
            />
            <MirrorPreview cols={cols} rows={rows} mirror={mirror} tw={tw} th={th} />
          </>
        )}
        {step === 3 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-base font-medium">Listo para dibujar</h3>
            <p className="text-base">{cells} {cells === 1 ? "celda" : "celdas"} de {tw}×{th}. Lo que dibujes en una celda aparece en todas.</p>
            {mirror !== "none" && <p className="text-sm text-text-muted">{MIRRORS[mirror]}: las celdas vecinas salen volteadas.</p>}
            <p className="text-sm text-text-muted">Más adelante, cada celda se puede cambiar desde el panel del tileset, en modo Tiles.</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}
