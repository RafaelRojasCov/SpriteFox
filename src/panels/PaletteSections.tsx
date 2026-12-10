/**
 * La paleta del documento, con sus grupos: plegarlos, nombrarlos, ordenarlos y
 * arrastrar colores de uno a otro.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Contrast, Ellipsis, FolderPlus, Plus, Replace, Settings2, Trash2 } from "lucide-react";
import { useShortcuts } from "../commands/registry";
import { Button, IconButton } from "../ui/button";
import { Segmented, TextField } from "../ui/controls";
import { PaletteGrid } from "../ui/editor";
import { Popover } from "../ui/overlays";
import { normColor, paletteSections, withAlpha, type PaletteSection } from "../engine/engine";
import { PaletteManager } from "./PaletteManager";
import { RampRow } from "./Shading";
import { chooseColors, chosenAt, rampOf, startShading } from "../state/shading";
import { addToPalette, patchDoc, run, setColor, useApp, type Doc } from "../state/store";

/** Un color de la paleta bajo el puntero, y su sección. */
const swatchAt = (el: Element | null) => el?.closest<HTMLElement>("[data-color]") ?? null;
const sectionAt = (el: Element | null) => el?.closest<HTMLElement>("[data-section]") ?? null;

type Drop = { section: number; pos: number; bar: { left: number; top: number; height: number } | null };

export function PaletteSections({ doc }: { doc: Doc }) {
  const k = useShortcuts();
  const fg = useApp((s) => s.fg);
  const bg = useApp((s) => s.bg);
  const sections = paletteSections(doc.meta);
  const colors = doc.meta.palette.map(normColor);
  const fgIndex = colors.indexOf(fg);
  const bgIndex = colors.indexOf(bg);
  const edits = useApp((s) => s.colorTarget);
  const color = edits === "fg" ? fg : bg;
  const index = edits === "fg" ? fgIndex : bgIndex;
  /** De qué color de la paleta salió el que se edita: mientras se retoca, se puede cambiar allí. */
  const [origin, setOrigin] = useState<{ edits: "fg" | "bg"; index: number; color: string } | null>(null);
  useEffect(() => { if (index >= 0) setOrigin({ edits, index, color }); }, [edits, index, color]);
  const linked = index < 0 && origin?.edits === edits && colors[origin.index] === origin.color ? origin.index : -1;
  const which = edits === "fg" ? "frontal" : "de fondo";
  const shading = useApp((s) => s.ink === "shade");
  const marked = shading ? rampOf(doc, fg).at : chosenAt(doc);
  /** Desde dónde va el tramo que elige ⇧ clic. */
  const anchor = useRef(-1);
  const choose = (i: number, range: boolean) => {
    const from = colors[anchor.current] ? anchor.current : fgIndex >= 0 ? fgIndex : i;
    const now = chosenAt(doc);
    if (range) return chooseColors(doc, colors.flatMap((_, k) => (k >= Math.min(from, i) && k <= Math.max(from, i) ? [k] : [])));
    anchor.current = i;
    chooseColors(doc, now.some((k) => colors[k] === colors[i]) ? now.filter((k) => colors[k] !== colors[i]) : [...now, i]);
  };
  const columns = colors.length > 64 ? 12 : 8;
  const grouped = sections.length > 1;
  const folded = doc.folded ?? [];
  const toggle = (id: number) => patchDoc(doc.id, { folded: folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id] });

  /* Arrastrar un color. */
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; x: number; y: number; on: boolean } | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const dragged = useRef(false);

  const target = (x: number, y: number): Drop | null => {
    const el = document.elementFromPoint(x, y);
    const sec = sectionAt(el);
    if (!sec || !root.current?.contains(sec)) return null;
    const s = Number(sec.dataset.section);
    const from = drag.current!.from;
    const start = sections[s].start;
    const box = root.current.getBoundingClientRect();
    const home = { left: box.left - root.current.scrollLeft, top: box.top - root.current.scrollTop };
    const last = [...sec.querySelectorAll<HTMLElement>("[data-color]")].pop() ?? null;
    const over = swatchAt(el) ?? last;
    if (!over) return { section: s, pos: 0, bar: null };
    const r = over.getBoundingClientRect();
    const after = !swatchAt(el) || x > r.left + r.width / 2;
    let pos = Number(over.dataset.color) - start + (after ? 1 : 0);
    // La posición se cuenta sin el color que se mueve.
    if (from >= start && from < start + pos) pos -= 1;
    return { section: s, pos, bar: { left: (after ? r.right : r.left) - home.left - 1, top: r.top - home.top - 1, height: r.height + 2 } };
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    dragged.current = false;
    const sw = swatchAt(e.target as Element);
    if (!sw || e.button !== 0 || e.altKey) return;
    drag.current = { from: Number(sw.dataset.color), x: e.clientX, y: e.clientY, on: false };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      d.on = true;
      root.current!.setPointerCapture(e.pointerId);
    }
    setDrop(target(e.clientX, e.clientY));
  };
  const end = (place: boolean) => {
    const d = drag.current;
    drag.current = null;
    setDrop(null);
    if (!d?.on) return;
    dragged.current = true; // el clic que sigue no elige color
    if (place && drop) run((x) => x.engine.palette_place(d.from, drop.section, drop.pos));
  };

  return (
    <div className="flex min-h-36 flex-1 flex-col gap-1.5">
      <div className="flex shrink-0 items-center justify-between gap-1">
        <PaletteManager doc={doc} />
        <span className="flex">
          <IconButton label={`Añadir el color ${which} a la paleta`} tooltipSide="left" disabled={index >= 0 || colors.length >= 256} onClick={addToPalette}>
            <Plus size={14} />
          </IconButton>
          <IconButton
            label={linked >= 0 ? `Actualizar el color ${linked} de la paleta con el ${which}` : "Actualizar el color de la paleta"}
            description={linked >= 0 ? undefined : "Elige un color de la paleta y retócalo"}
            tooltipSide="left"
            disabled={linked < 0}
            onClick={() => run((d) => d.engine.set_palette_entry(linked, withAlpha(color)))}
          >
            <Replace size={14} />
          </IconButton>
          <NewGroup doc={doc} fgIndex={fgIndex} />
          <IconButton label="Editar paleta" shortcut={k("palette.edit")} tooltipSide="left" onClick={() => useApp.setState({ dialog: { kind: "palette" } })}>
            <Settings2 size={14} />
          </IconButton>
        </span>
      </div>
      <RampRow doc={doc} />
      <div
        ref={root}
        className="relative flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => end(true)}
        onPointerCancel={() => end(false)}
        onClickCapture={(e) => { if (dragged.current) { e.stopPropagation(); dragged.current = false; } }}
      >
        {sections.map((s, i) => {
          if (s.id === null && grouped && s.colors.length === 0) return null;
          const open = s.id === null || !folded.includes(s.id);
          return (
            <section key={s.id ?? "none"} data-section={i} aria-label={s.id === null ? "Colores sin grupo" : `Grupo ${s.name}`} className={drop?.section === i && !drop.bar ? "rounded-sm ring-1 ring-focus" : undefined}>
              {s.id !== null && (
                <div className="mb-1 flex items-center">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => toggle(s.id!)}
                    className="flex h-6 min-w-0 flex-1 items-center gap-1 rounded-sm text-left text-sm hover:bg-surface-hover"
                  >
                    {open ? <ChevronDown size={12} aria-hidden className="shrink-0 text-text-muted" /> : <ChevronRight size={12} aria-hidden className="shrink-0 text-text-muted" />}
                    <span className="truncate">{s.name}</span>
                    <span className="ml-auto pr-1 text-xs text-text-muted tabular-nums">{s.colors.length}</span>
                  </button>
                  <GroupOptions doc={doc} section={s} index={i} count={sections.length} fg={fg} />
                </div>
              )}
              {open && (
                <PaletteGrid
                  colors={s.colors}
                  offset={s.start}
                  label={s.id === null ? undefined : `${s.name}, ${s.colors.length} colores`}
                  empty={s.id === null ? undefined : "Vacío. Arrastra aquí un color."}
                  columns={columns}
                  fg={fgIndex - s.start}
                  bg={bgIndex - s.start}
                  linked={linked - s.start}
                  marked={marked}
                  onPick={(k, as, e) => {
                    if (as === "fg" && (e.shiftKey || e.metaKey)) return choose(s.start + k, e.shiftKey);
                    anchor.current = s.start + k;
                    setColor(as === "bg" ? "bg" : edits, s.colors[k]);
                  }}
                />
              )}
            </section>
          );
        })}
        {drop?.bar && <span aria-hidden className="pointer-events-none absolute z-20 w-0.5 bg-focus" style={drop.bar} />}
      </div>
    </div>
  );
}

function NewGroup({ doc, fgIndex }: { doc: Doc; fgIndex: number }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [how, setHow] = useState<"split" | "empty">("split");
  const inPalette = fgIndex >= 0;
  const split = inPalette && how === "split";
  const create = () => {
    if (!name.trim()) return;
    if (run((d) => d.engine.palette_group_add(name, split ? fgIndex : undefined)) !== undefined) setOpen(false);
  };
  return (
    <Popover
      title="Nuevo grupo de colores"
      side="left"
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setName(`Grupo ${doc.meta.palette_groups.length + 1}`);
          setHow("split");
        }
      }}
      trigger={<IconButton label="Nuevo grupo de colores" tooltipSide="left" hasMenu><FolderPlus size={14} /></IconButton>}
    >
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <TextField label="Nombre" value={name} onChange={setName} maxLength={64} autoFocus />
        {inPalette && (
          <Segmented size="sm" label="Colores del grupo" value={how} onChange={setHow} items={[{ value: "split", label: "Desde el frontal" }, { value: "empty", label: "Vacío" }]} />
        )}
        <p className="text-xs text-text-muted">
          {split ? "Se lleva el color frontal y los que le siguen." : "Se crea al final; arrastra colores dentro."}
        </p>
        <Button type="submit" variant="primary" disabled={!name.trim()}>Crear grupo</Button>
      </form>
    </Popover>
  );
}

function GroupOptions({ doc, section, index, count, fg }: { doc: Doc; section: PaletteSection; index: number; count: number; fg: string }) {
  const id = section.id!;
  const [name, setName] = useState(section.name);
  const rename = () => {
    if (name.trim() && name.trim() !== section.name) run((d) => d.engine.palette_group_rename(id, name));
    else setName(section.name);
  };
  const action = "w-full justify-start";
  return (
    <Popover
      title={`Grupo ${section.name}`}
      side="left"
      onOpenChange={(o) => (o ? setName(section.name) : rename())}
      trigger={<IconButton label={`Opciones del grupo ${section.name}`} tooltipSide="left"><Ellipsis size={14} /></IconButton>}
    >
      <form className="mb-2" onSubmit={(e) => { e.preventDefault(); rename(); }}>
        <TextField label="Nombre" value={name} onChange={setName} maxLength={64} />
      </form>
      <div className="flex flex-col">
        <Button variant="ghost" className={action} onClick={() => run((d) => d.engine.palette_add(withAlpha(fg), index))}><Plus size={14} aria-hidden />Añadir el color frontal</Button>
        <Button variant="ghost" className={action} disabled={section.colors.length < 2} onClick={() => { chooseColors(doc, section.colors.map((_, k) => section.start + k)); startShading(); }}><Contrast size={14} aria-hidden />Sombrear con sus colores</Button>
        <Button variant="ghost" className={action} disabled={index <= 1} onClick={() => run((d) => d.engine.palette_group_move(id, -1))}><ArrowUp size={14} aria-hidden />Subir</Button>
        <Button variant="ghost" className={action} disabled={index >= count - 1} onClick={() => run((d) => d.engine.palette_group_move(id, 1))}><ArrowDown size={14} aria-hidden />Bajar</Button>
        <Button variant="danger" className={action} onClick={() => run((d) => d.engine.palette_group_remove(id))}><Trash2 size={14} aria-hidden />Quitar el grupo</Button>
        <p className="mt-1 px-1 text-xs text-text-muted">Al quitarlo, sus colores se quedan en la paleta.</p>
      </div>
    </Popover>
  );
}
