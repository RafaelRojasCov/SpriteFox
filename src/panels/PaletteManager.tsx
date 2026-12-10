/**
 * El gestor de paletas: se abre desde el nombre de la paleta. Arriba las mías,
 * que sirven para todos los sprites, y debajo las incluidas. Pasar por una la
 * enseña entera; un clic y el sprite la usa.
 */
import { useState, type ReactNode } from "react";
import { ArrowLeft, Blend, Check, ChevronDown, Copy, Download, Ellipsis, FolderOpen, Pencil, Pipette, Plus, RotateCcw, Save, Search, Trash2 } from "lucide-react";
import { Button, IconButton } from "../ui/button";
import { NumberField, TextField } from "../ui/controls";
import { swatchBackground } from "../ui/color";
import { Popover } from "../ui/overlays";
import { roving } from "../ui/roving";
import { normColor } from "../engine/engine";
import {
  addColors, BUILT_IN, colorCount, deletePalette, docPalette, drawnPalette, exportPalette, freeName, importPalettes, knownName, overwritePalette, ramp, renamePalette, sameColors, savePaletteAs, usePalette, type Palette, type SavedPalette,
} from "../state/palettes";
import { resetPalette } from "../state/spritePalettes";
import { useApp, type Doc } from "../state/store";

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function PaletteManager({ doc }: { doc: Doc }) {
  const view = useApp((s) => s.paletteManager);
  const mine = useApp((s) => s.palettes);
  const colors = doc.meta.palette.map(normColor);
  const name = knownName(colors, mine);
  const label = name ?? `Paleta · ${colors.length}`;
  /** Lo que se está a punto de guardar, a falta de nombre. */
  const [saving, setSaving] = useState<Palette | null>(null);
  const show = (v: "list" | "ramp" | null) => {
    setSaving(null);
    useApp.setState({ paletteManager: v });
  };
  return (
    <Popover
      title={saving ? "Guardar en mis paletas" : view === "ramp" ? "Rampa entre dos colores" : "Paletas"}
      side="left"
      width="w-76"
      open={view !== null}
      onOpenChange={(o) => show(o ? "list" : null)}
      trigger={
        <button
          type="button"
          aria-label={`Paletas. ${label}`}
          title={`Paletas. Ahora: ${name ? `${name}, ${colorCount(colors.length)}` : "una propia de este sprite"}`}
          className="flex h-6 min-w-0 flex-1 items-center gap-1 rounded-sm px-1 -ml-1 text-left text-sm hover:bg-surface-hover data-[state=open]:bg-surface-selected"
        >
          <span className="truncate">{label}</span>
          <ChevronDown size={12} aria-hidden className="shrink-0 text-text-muted" />
        </button>
      }
    >
      {saving ? (
        <SaveForm palette={saving} onDone={() => setSaving(null)} />
      ) : view === "ramp" ? (
        <RampForm doc={doc} onBack={() => show("list")} onDone={() => show(null)} />
      ) : (
        <List doc={doc} colors={colors} mine={mine} onUsed={() => show(null)} onSave={setSaving} onRamp={() => show("ramp")} />
      )}
    </Popover>
  );
}

/** Los colores seguidos, en una tira redondeada. */
function Strip({ colors, className }: { colors: string[]; className: string }) {
  const every = Math.ceil(colors.length / 32);
  return (
    <span aria-hidden className={`flex overflow-hidden ring-1 ring-border ${className}`}>
      {colors.filter((_, i) => i % every === 0).map((c, i) => <span key={i} className="flex-1" style={{ background: swatchBackground(c, 6) }} />)}
    </span>
  );
}

/** La paleta entera, siempre del mismo alto para que nada se mueva. */
function Preview({ colors }: { colors: string[] }) {
  const columns = colors.length > 128 ? 32 : colors.length > 32 ? 16 : Math.min(8, colors.length);
  return (
    <div aria-hidden className="relative grid h-16 auto-rows-fr overflow-hidden rounded-sm bg-bg after:absolute after:inset-0 after:rounded-sm after:ring-1 after:ring-text-muted/30 after:ring-inset" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {colors.map((c, i) => <span key={i} style={{ background: swatchBackground(c, 6) }} />)}
    </div>
  );
}

/** Las paletas que hay, mías e incluidas, con su buscador. Al elegir una, `onPick`. */
export function PaletteList({ mine, now, hint, onPick, onOver, options }: {
  mine: SavedPalette[];
  /** Los colores de la que está en uso, para marcarla. */
  now?: string[];
  /** Qué pasa al elegir una. */
  hint: string;
  onPick: (p: Palette, inUse: boolean) => void;
  onOver?: (p: Palette | null) => void;
  /** Lo que va al final de cada fila. */
  options?: (p: Palette, id: string | undefined, inUse: boolean) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const found = (p: Palette) => plain(p.name).includes(plain(query.trim()));
  const row = (p: Palette, id?: string) => {
    const inUse = !!now && sameColors(p.colors, now);
    return (
      <li key={id ?? p.name} className="flex items-center rounded-sm hover:bg-surface-hover focus-within:bg-surface-hover" onPointerEnter={() => onOver?.(p)}>
        <button
          type="button"
          data-roving
          aria-label={`${p.name}, ${colorCount(p.colors.length)}. ${inUse ? "Es la de este sprite" : hint}`}
          onFocus={() => onOver?.(p)}
          onClick={() => onPick(p, inUse)}
          className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-sm px-1.5 text-left"
        >
          <span className="truncate text-sm">{p.name}</span>
          {inUse && <Check size={12} aria-hidden className="shrink-0" />}
          <span className="ml-auto shrink-0 text-xs text-text-muted tabular-nums">{p.colors.length}</span>
          <Strip colors={p.colors} className="h-3 w-20 shrink-0 rounded-pill" />
        </button>
        {options?.(p, id, inUse)}
      </li>
    );
  };
  const own = mine.filter(found);
  const included = BUILT_IN.filter(found);
  const list = "flex flex-col";
  const head = "px-1.5 pt-1.5 pb-0.5 text-xs text-text-muted";
  return (
    <>
      <label className="relative flex items-center">
        <Search size={13} aria-hidden className="pointer-events-none absolute left-2 text-text-muted" />
        <input
          type="search"
          aria-label="Buscar paleta"
          placeholder="Buscar paleta"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown") return;
            e.preventDefault();
            e.currentTarget.closest("div")?.querySelector<HTMLElement>("[data-roving]")?.focus();
          }}
          className="h-7 w-full rounded-sm border border-border-input bg-bg pr-2 pl-7 text-sm outline-none placeholder:text-text-muted hover:border-text-muted focus-visible:border-focus focus-visible:ring-1 focus-visible:ring-focus [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
      <div className="-mx-1 max-h-58 overflow-y-auto px-1" onKeyDown={(e) => roving(e, "vertical")} onPointerLeave={() => onOver?.(null)}>
        {own.length + included.length === 0 && <p className="p-1.5 text-sm text-text-muted">Ninguna paleta se llama así.</p>}
        {(own.length > 0 || !query) && (
          <section aria-label="Mis paletas">
            <p className={head}>Mías</p>
            {own.length ? <ul className={list}>{own.map((p) => row(p, p.id))}</ul> : <p className="px-1.5 pb-1 text-sm text-text-muted">Guarda la de este sprite y la tendrás en todos.</p>}
          </section>
        )}
        {included.length > 0 && (
          <section aria-label="Paletas incluidas">
            <p className={head}>Incluidas</p>
            <ul className={list}>{included.map((p) => row(p))}</ul>
          </section>
        )}
      </div>
    </>
  );
}

function List({ doc, colors, mine, onUsed, onSave, onRamp }: {
  doc: Doc; colors: string[]; mine: SavedPalette[]; onUsed: () => void; onSave: (p: Palette) => void; onRamp: () => void;
}) {
  const [over, setOver] = useState<Palette | null>(null);
  const shown = over ?? { ...docPalette(doc), name: knownName(colors, mine) ?? "La de este sprite" };
  return (
    <div className="flex flex-col gap-2.5">
      <PaletteList
        mine={mine}
        now={colors}
        hint="Usarla en este sprite"
        onOver={setOver}
        onPick={(p, inUse) => { if (!inUse) usePalette(p); onUsed(); }}
        options={(p, id, inUse) => <Options palette={p} id={id} canOverwrite={!inUse && colors.length > 0} onUsed={onUsed} />}
      />
      <div className="flex flex-col gap-1">
        <Preview colors={shown.colors} />
        <p className="truncate text-xs text-text-muted">
          {shown.name} · {colorCount(shown.colors.length)}
        </p>
        {doc.meta.color_mode === "indexed" && <p className="text-xs text-text-muted">Sprite indexado: al cambiarla, cada píxel pasa al color más parecido.</p>}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Button size="sm" className="text-sm" disabled={colors.length === 0} title="Guarda la paleta de este sprite en las mías" onClick={() => onSave(docPalette(doc))}><Save size={13} aria-hidden />Guardar esta</Button>
        <Button size="sm" className="text-sm" title="De un archivo .gpl, .pal o .hex, o los colores de una PNG" onClick={() => void importPalettes()}><FolderOpen size={13} aria-hidden />Importar…</Button>
        <Button size="sm" className="text-sm" title="Una paleta con los colores que ya hay en el dibujo" onClick={() => { const p = drawnPalette(); if (p) onSave(p); }}><Pipette size={13} aria-hidden />Del dibujo…</Button>
        <Button size="sm" className="text-sm" title="Los pasos intermedios entre el color frontal y el de fondo" onClick={onRamp}><Blend size={13} aria-hidden />Rampa…</Button>
        <Button size="sm" className="col-span-2 text-sm" title="La que trae un sprite nuevo, sin grupos" onClick={() => { resetPalette(); onUsed(); }}><RotateCcw size={13} aria-hidden />Restablecer la paleta por defecto</Button>
      </div>
    </div>
  );
}

/** Lo que se puede hacer con una paleta. */
function Options({ palette: p, id, canOverwrite, onUsed }: { palette: Palette; id?: string; canOverwrite: boolean; onUsed: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(p.name);
  const rename = () => {
    if (id && name.trim() && name.trim() !== p.name) renamePalette(id, name);
  };
  const item = (icon: ReactNode, label: string, run: () => void, danger = false) => (
    <Button variant={danger ? "danger" : "ghost"} className="w-full justify-start" onClick={() => { setOpen(false); run(); }}>{icon}{label}</Button>
  );
  return (
    <Popover
      title={p.name}
      side="left"
      width="w-60"
      // Al lado del gestor, sin taparlo.
      offset={290}
      open={open}
      onOpenChange={(o) => { if (o) setName(p.name); else rename(); setOpen(o); }}
      trigger={<IconButton label={`Opciones de ${p.name}`} tooltipSide="left"><Ellipsis size={14} /></IconButton>}
    >
      {id && (
        <form className="mb-2" onSubmit={(e) => { e.preventDefault(); rename(); setOpen(false); }}>
          <TextField label="Nombre" value={name} onChange={setName} maxLength={64} />
        </form>
      )}
      <div className="flex flex-col">
        {item(<Plus size={14} aria-hidden />, "Añadir sus colores al sprite", () => { addColors(p.colors); onUsed(); })}
        {id && canOverwrite && item(<Pencil size={14} aria-hidden />, "Poner los colores del sprite", () => overwritePalette(id))}
        {item(<Copy size={14} aria-hidden />, id ? "Duplicar" : "Copiar a las mías", () => savePaletteAs(p))}
        {item(<Download size={14} aria-hidden />, "Exportar…", () => void exportPalette(p))}
        {id && item(<Trash2 size={14} aria-hidden />, "Borrar", () => deletePalette(id), true)}
      </div>
    </Popover>
  );
}

function SaveForm({ palette, onDone }: { palette: Palette; onDone: () => void }) {
  const [name, setName] = useState(() => freeName(palette.name));
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && savePaletteAs({ ...palette, name })) onDone();
      }}
    >
      <div className="flex flex-col gap-1">
        <Preview colors={palette.colors} />
        <p className="text-xs text-text-muted">{colorCount(palette.colors.length)}</p>
      </div>
      <TextField label="Nombre" value={name} onChange={setName} maxLength={64} autoFocus />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>Cancelar</Button>
        <Button type="submit" variant="primary" disabled={!name.trim()}>Guardar paleta</Button>
      </div>
    </form>
  );
}

function RampForm({ doc, onBack, onDone }: { doc: Doc; onBack: () => void; onDone: () => void }) {
  const fg = useApp((s) => s.fg);
  const bg = useApp((s) => s.bg);
  const [steps, setSteps] = useState(5);
  const same = fg === bg;
  const colors = ramp(fg, bg, steps);
  const at = doc.meta.palette.map(normColor).indexOf(fg);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!same && addColors(colors, at >= 0 ? at : undefined) !== undefined) onDone();
      }}
    >
      <div className="flex flex-col gap-1">
        <div role="img" aria-label={`Rampa: ${colors.join(", ")}`} className="flex h-10 overflow-hidden rounded-sm">
          {colors.map((c, i) => <span key={i} className="flex-1" style={{ background: swatchBackground(c, 6) }} />)}
        </div>
        <div aria-hidden className="flex justify-between text-xs text-text-muted"><span>Frontal</span><span>Fondo</span></div>
      </div>
      <NumberField label="Colores, con los dos extremos" size="sm" width="w-12" value={steps} min={3} max={16} onChange={setSteps} />
      <p className="text-xs text-text-muted">
        {same ? "El frontal y el de fondo son iguales: cambia uno de los dos." : at >= 0 ? "Se añaden a la paleta detrás del color frontal." : "Se añaden al final de la paleta."}
      </p>
      <div className="flex justify-between gap-2">
        <Button variant="ghost" onClick={onBack}><ArrowLeft size={14} aria-hidden />Paletas</Button>
        <Button type="submit" variant="primary" disabled={same}>Añadir a la paleta</Button>
      </div>
    </form>
  );
}
