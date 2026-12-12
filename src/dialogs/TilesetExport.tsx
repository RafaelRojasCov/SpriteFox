/** Exportar el tileset: un PNG con sus tiles y, si se quiere, el TileSet de Godot 4. */
import { useMemo, useState } from "react";
import { Button } from "../ui/button";
import { Checkbox, NumberField, Segmented, Select } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { platform, stripExt } from "../platform";
import { readText } from "../state/save";
import { toast, useApp, type Doc } from "../state/store";
import { RatioField } from "./SpriteProperties";
import { ExportProgress, ResolutionField, useExport } from "./exporting";

const close = () => useApp.setState({ dialog: null });

export function TilesetExportDialog({ doc }: { doc: Doc }) {
  const sets = doc.meta.tilesets;
  // El de la capa activa, si es de tiles; si no, el primero.
  const active = doc.meta.layers.find((l) => l.id === doc.layer)?.tileset;
  const [id, setId] = useState(String(sets.find((t) => t.id === active)?.id ?? sets[0]?.id ?? 0));
  const [layout, setLayout] = useState<"row" | "grid">("row");
  const [columns, setColumns] = useState(8);
  const [empty, setEmpty] = useState(false);
  const [godot, setGodot] = useState(false);
  const [scale, setScale] = useState(1);
  const [res, setRes] = useState<"pixel" | "subpixel">("subpixel");
  const [ratio, setRatio] = useState(true);
  const { busy, at, start, onOpenChange } = useExport(close);
  const ts = sets.find((t) => String(t.id) === id) ?? sets[0];
  const cols = layout === "row" ? 0 : columns;

  // Cuánto mide la imagen, o por qué no se puede.
  const size = useMemo(() => {
    if (!ts) return { error: "El sprite no tiene ningún tileset." };
    try {
      const [w, h, tw, th] = doc.engine.tileset_export_size(ts.id, cols, empty, scale, res === "pixel", ratio);
      return { w, h, tw, th };
    } catch (e) {
      return { error: String((e as Error)?.message ?? e) };
    }
  }, [doc.engine, doc.meta.revision, ts, cols, empty, scale, res, ratio]);

  const go = () => start(async (_each, check) => {
    if (!ts) return;
    const t = await platform.pickSave(`${stripExt(doc.name)}-${ts.name}.png`, "png", (name) => [name, ...(godot ? [`${stripExt(name)}.tres`] : [])]);
    if (!t) return;
    const tres = platform.sibling(t, `${stripExt(t.name)}.tres`);
    const old = godot ? await readText(tres) : undefined;
    const png = doc.engine.export_tileset_png(ts.id, cols, empty, scale, res === "pixel", ratio);
    const resource = godot ? doc.engine.export_tileset_godot(ts.id, cols, empty, scale, res === "pixel", ratio, t.name, old) : null;
    await check();
    await platform.write(t, png);
    if (resource !== null) await platform.write(tres, new TextEncoder().encode(resource));
    close();
    toast({
      kind: "success",
      title: `Tileset exportado (PNG${godot ? " + TRES" : ""})`,
      action: platform.native && t.path ? { label: "Mostrar en Finder", onClick: () => void platform.reveal(t.path!) } : undefined,
    });
  });

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Exportar tileset"
      keepOpen={busy}
      size="md"
      onSubmit={() => { if (!("error" in size)) void go(); }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" loading={busy} disabled={"error" in size}>Exportar…</Button></>}
    >
      <div inert={busy} className={busy ? "flex flex-col gap-4 opacity-60" : "flex flex-col gap-4"}>
        {sets.length > 1 && (
          <Select label="Tileset" value={id} onChange={setId} width="w-48" options={sets.map((t) => ({ value: String(t.id), label: `${t.name} (${t.tile_w}×${t.tile_h})` }))} />
        )}
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-text-muted">Disposición</span>
          <Segmented label="Disposición" value={layout} onChange={setLayout} items={[{ value: "row", label: "En fila" }, { value: "grid", label: "En rejilla" }]} />
        </div>
        <div className="flex items-end gap-4">
          {layout === "grid" && <NumberField label="Columnas" value={columns} min={1} max={256} onChange={setColumns} />}
          <NumberField label="Escala" value={scale} min={1} max={64} unit="×" onChange={setScale} />
        </div>
        <Checkbox label="Incluir el tile 0 (el vacío)" checked={empty} onChange={setEmpty} />
        <Checkbox label="Añadir el TileSet para Godot 4 (.tres)" checked={godot} onChange={setGodot} />
        <ResolutionField doc={doc} value={res} onChange={setRes} />
        <RatioField doc={doc} value={ratio} onChange={setRatio} />
        {/* Alto fijo: si el texto cambia al salir de un campo, el botón se mueve y el clic se pierde. */}
        <p className="min-h-[3lh] text-sm text-text-muted tabular-nums" aria-live="polite">
          {"error" in size
            ? size.error
            : `Tiles de ${size.tw}×${size.th}: la imagen mide ${size.w}×${size.h}.${godot ? " Junto a ella se guarda el TileSet de Godot, con cada tile en su sitio." : ""}`}
        </p>
      </div>
      <ExportProgress at={at} />
    </Dialog>
  );
}
