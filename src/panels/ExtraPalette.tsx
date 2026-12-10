/** Una de las paletas que acompañan a la del sprite, y el botón para añadir otra. */
import { useState } from "react";
import { clsx } from "clsx";
import { BookmarkPlus, ChevronDown, ChevronRight, Copy, Download, Ellipsis, FilePlus2, FolderOpen, Minus, PaintBucket, Plus, Trash2 } from "lucide-react";
import { Button, IconButton } from "../ui/button";
import { TextField } from "../ui/controls";
import { PaletteGrid } from "../ui/editor";
import { Popover } from "../ui/overlays";
import { normColor, type Meta } from "../engine/engine";
import { exportPalette, savePaletteAs, type Palette } from "../state/palettes";
import { addColor, addCopy, addFromFile, addPalette, MAX_COLORS, MAX_PALETTES, putInSprite, removeColor, removePalette, renamePalette } from "../state/spritePalettes";
import { patchDoc, setColor, toast, useApp, type Doc } from "../state/store";
import { PaletteHandle, MoveButtons, type Place } from "./PaletteHandle";
import { PaletteList } from "./PaletteManager";

type Extra = Meta["palettes"][number];

/** Cuántos colores por fila: los de una paleta grande son más pequeños. */
export const columnsFor = (n: number) => (n > 64 ? 12 : 8);

export function ExtraPalette({ doc, palette, place, onPicked, over }: {
  doc: Doc;
  palette: Extra;
  place: Place;
  /** Se ha elegido este color para el que se edita. */
  onPicked: (color: string) => void;
  /** Se va a soltar aquí un color. */
  over: boolean;
}) {
  const { id, name } = palette;
  const fg = useApp((s) => s.fg);
  const bg = useApp((s) => s.bg);
  const edits = useApp((s) => s.colorTarget);
  const color = edits === "fg" ? fg : bg;
  const which = edits === "fg" ? "frontal" : "de fondo";
  const colors = palette.colors.map(normColor);
  const index = colors.indexOf(color);
  const folded = doc.folded ?? [];
  const open = !folded.includes(id);
  return (
    <section data-palette={id} aria-label={`Paleta ${name}`} className={clsx("flex flex-col gap-1", over && "rounded-sm ring-1 ring-focus")}>
      <div data-palette-head className="flex items-center">
        <PaletteHandle id={id} name={`la paleta ${name}`} place={place} />
        <button
          type="button"
          aria-expanded={open}
          title={name}
          onClick={() => patchDoc(doc.id, { folded: open ? [...folded, id] : folded.filter((x) => x !== id) })}
          className="flex h-6 min-w-0 flex-1 items-center gap-1 rounded-sm text-left text-sm hover:bg-surface-hover"
        >
          {open ? <ChevronDown size={12} aria-hidden className="shrink-0 text-text-muted" /> : <ChevronRight size={12} aria-hidden className="shrink-0 text-text-muted" />}
          <span className="truncate">{name}</span>
          <span className="ml-auto pr-1 text-xs text-text-muted tabular-nums">{colors.length}</span>
        </button>
        <IconButton label={`Añadir el color ${which} a ${name}`} tooltipSide="left" disabled={index >= 0 || colors.length >= MAX_COLORS} onClick={() => addColor(id, color)}>
          <Plus size={14} />
        </IconButton>
        <IconButton label={`Quitar el color ${which} de ${name}`} tooltipSide="left" disabled={index < 0} onClick={() => removeColor(id, index)}>
          <Minus size={14} />
        </IconButton>
        <ExtraOptions id={id} name={name} colors={colors} place={place} />
      </div>
      {open && (
        <div data-section={0}>
          <PaletteGrid
            colors={colors}
            label={`${name}, ${colors.length} colores`}
            empty="Vacía. Arrastra aquí un color, o añádelo con +."
            description="Flechas para moverte. Clic o Intro: el color que editas. Opción y clic, o clic derecho: color de fondo. Suprimir: quitarlo."
            columns={columnsFor(colors.length)}
            fg={colors.indexOf(fg)}
            bg={colors.indexOf(bg)}
            onPick={(i, as) => {
              const to = as === "bg" ? "bg" : edits;
              if (to === edits) onPicked(colors[i]);
              setColor(to, colors[i]);
            }}
          />
        </div>
      )}
    </section>
  );
}

function ExtraOptions({ id, name: current, colors, place }: { id: number; name: string; colors: string[]; place: Place }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(current);
  const rename = () => {
    if (name.trim() && name.trim() !== current) renamePalette(id, name);
  };
  const palette: Palette = { name: current, colors, groups: [] };
  const empty = colors.length === 0;
  const action = "w-full justify-start";
  const then = (fn: () => void) => () => { setOpen(false); fn(); };
  return (
    <Popover
      title={`Paleta ${current}`}
      side="left"
      open={open}
      onOpenChange={(o) => { if (o) setName(current); else rename(); setOpen(o); }}
      trigger={<IconButton label={`Opciones de la paleta ${current}`} tooltipSide="left"><Ellipsis size={14} /></IconButton>}
    >
      <form className="mb-2" onSubmit={(e) => { e.preventDefault(); rename(); setOpen(false); }}>
        <TextField label="Nombre" value={name} onChange={setName} maxLength={64} />
      </form>
      <div className="flex flex-col">
        <Button variant="ghost" className={action} disabled={empty} onClick={then(() => putInSprite(id))}><PaintBucket size={14} aria-hidden />Usarla en el sprite</Button>
        <Button
          variant="ghost"
          className={action}
          disabled={empty}
          onClick={then(() => { const s = savePaletteAs(palette); if (s) toast({ kind: "success", title: `${s.name} está en tus paletas` }); })}
        >
          <BookmarkPlus size={14} aria-hidden />Guardar en mis paletas
        </Button>
        <Button variant="ghost" className={action} disabled={empty} onClick={then(() => void exportPalette(palette))}><Download size={14} aria-hidden />Exportar…</Button>
        <MoveButtons place={place} className={action} />
        <Button variant="danger" className={action} onClick={then(() => removePalette(id))}><Trash2 size={14} aria-hidden />Quitar la paleta</Button>
      </div>
    </Popover>
  );
}

/** Debajo de las paletas, a lo ancho: añade otra al lado. */
export function AddPalette({ doc, onAdded }: { doc: Doc; onAdded: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  const mine = useApp((s) => s.palettes);
  const full = doc.meta.palettes.length >= MAX_PALETTES;
  const added = (id: number | undefined) => {
    if (id === undefined) return;
    setOpen(false);
    onAdded(id);
  };
  return (
    <Popover
      title="Añadir una paleta"
      side="left"
      width="w-76"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button aria-label="Añadir paleta" className="w-full shrink-0 text-sm" disabled={full} title={full ? `Caben ${MAX_PALETTES} paletas, además de la del sprite` : undefined}>
          <Plus size={14} aria-hidden />Añadir paleta
        </Button>
      }
    >
      <div className="flex flex-col gap-2.5">
        <div className="grid grid-cols-[2fr_3fr] gap-1.5">
          <Button size="sm" className="text-sm" onClick={() => added(addPalette("Paleta", []))}><FilePlus2 size={13} aria-hidden />Vacía</Button>
          <Button size="sm" className="text-sm" title="Una copia de la paleta del sprite" onClick={() => added(addCopy())}><Copy size={13} aria-hidden />Copiar la del sprite</Button>
          <Button size="sm" className="col-span-2 text-sm" title="Un archivo .gpl, .pal o .hex, o los colores de una PNG" onClick={() => void addFromFile().then(added)}><FolderOpen size={13} aria-hidden />Desde un archivo…</Button>
        </div>
        <PaletteList mine={mine} hint="Añadirla" onPick={(p) => added(addPalette(p.name, p.colors))} />
      </div>
    </Popover>
  );
}
