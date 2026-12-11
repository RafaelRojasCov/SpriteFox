/**
 * Las paletas del sprite, una debajo de otra: la suya, con sus grupos, y las
 * que lleva al lado. Los colores se arrastran de una a otra o fuera, para
 * quitarlos, y las paletas, por su asa.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clsx } from "clsx";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Contrast, Ellipsis, FolderPlus, Minus, Plus, Replace, Settings2, Trash2 } from "lucide-react";
import { useShortcuts } from "../commands/registry";
import { Button, IconButton } from "../ui/button";
import { swatchBackground } from "../ui/color";
import { Segmented, TextField } from "../ui/controls";
import { startDrag } from "../ui/drag";
import { PaletteGrid } from "../ui/editor";
import { Popover } from "../ui/overlays";
import { normColor, paletteSections, SPRITE_PALETTE, withAlpha, type PaletteSection } from "../engine/engine";
import { AddPalette, ExtraPalette } from "./ExtraPalette";
import { PaletteHandle, type Place } from "./PaletteHandle";
import { PaletteManager } from "./PaletteManager";
import { RampRow } from "./Shading";
import { chooseColors, chosenAt, rampOf, startShading } from "../state/shading";
import { usePaletteShape } from "../state/sidePanel";
import { colorsOf, MAX_COLORS, moveColor, movePalette, removeColor } from "../state/spritePalettes";
import { activeDoc, addToPalette, patchDoc, run, setColor, useApp, type Doc } from "../state/store";

/** Un color bajo el puntero, su sección y su paleta. */
const swatchAt = (el: Element | null) => el?.closest<HTMLElement>("[data-color]") ?? null;
const sectionAt = (el: Element | null) => el?.closest<HTMLElement>("[data-section]") ?? null;
const paletteAt = (el: Element | null) => el?.closest<HTMLElement>("[data-palette]") ?? null;
const idOf = (palette: HTMLElement) => Number(palette.dataset.palette);

/** Hasta aquí, en px, lo soltado junto a una paleta no cuenta como fuera. */
const NEAR = 16;

/** Dónde caería un color: en un sitio de una paleta (sin `section`, en su cabecera), o fuera de todas. */
type Drop = { palette: number; section: number | null; pos: number; bar: { left: number; top: number; height: number } | null } | "remove" | null;

interface ColorDrag { palette: number; index: number; color: string; x: number; y: number; drop: Drop }
interface PaletteDrag { id: number; to: number; top: number | null }

export function PaletteSections({ doc }: { doc: Doc }) {
  /** De qué color de la paleta del sprite salió el que se edita: mientras se retoca, se puede cambiar allí. */
  const [origin, setOrigin] = useState<Origin | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [colorDrag, setColorDrag] = useState<ColorDrag | null>(null);
  const [paletteDrag, setPaletteDrag] = useState<PaletteDrag | null>(null);

  const { palettes, palette_at: at } = doc.meta;
  const row = [...palettes.slice(0, at).map((p) => p.id), SPRITE_PALETTE, ...palettes.slice(at).map((p) => p.id)];

  /** Lo que recibe el foco al volver a pintar: lo primero que haya de esta lista. */
  const focusNext = useRef<string[]>([]);
  useEffect(() => {
    const selectors = focusNext.current;
    focusNext.current = [];
    for (const selector of selectors) {
      const el = root.current?.querySelector<HTMLElement>(selector);
      if (el) return el.focus({ focusVisible: true } as FocusOptions);
    }
  });
  /** La paleta que tiene que quedar a la vista. */
  const [show, setShow] = useState<number | null>(null);
  useEffect(() => {
    if (show === null) return;
    root.current?.querySelector(`[data-palette="${show}"]`)?.scrollIntoView({ block: "nearest" });
    setShow(null);
  }, [show]);

  /* Arrastrar un color. */
  const dropAt = (from: ColorDrag, x: number, y: number): Drop => {
    const box = root.current!;
    const el = document.elementFromPoint(x, y);
    const palette = el && box.contains(el) ? paletteAt(el) : null;
    const area = box.getBoundingClientRect();
    if (!palette) {
      const near = [...box.querySelectorAll("[data-palette]")].some((p) => {
        const r = p.getBoundingClientRect();
        const [top, bottom] = [Math.max(r.top, area.top), Math.min(r.bottom, area.bottom)];
        return top < bottom && Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(top - y, 0, y - bottom)) <= NEAR;
      });
      return near ? null : "remove";
    }
    const id = idOf(palette);
    const sec = sectionAt(el);
    if (!sec) return el?.closest("[data-palette-head]") && id !== from.palette ? { palette: id, section: null, pos: MAX_COLORS, bar: null } : null;
    const section = Number(sec.dataset.section);
    const start = id === SPRITE_PALETTE ? paletteSections(doc.meta)[section].start : 0;
    const over = swatchAt(el) ?? [...sec.querySelectorAll<HTMLElement>("[data-color]")].pop();
    if (!over) return { palette: id, section, pos: 0, bar: null };
    const r = over.getBoundingClientRect();
    const after = !swatchAt(el) || x > r.left + r.width / 2;
    let pos = Number(over.dataset.color) - start + (after ? 1 : 0);
    // En su misma paleta, la posición se cuenta sin el color que se mueve.
    if (id === from.palette && from.index >= start && from.index < start + pos) pos -= 1;
    return { palette: id, section, pos, bar: { left: (after ? r.right : r.left) - area.left + box.scrollLeft - 1, top: r.top - area.top + box.scrollTop - 1, height: r.height + 2 } };
  };
  const onPointerDown = (e: PointerEvent) => {
    const el = e.target as Element;
    const swatch = swatchAt(el);
    const palette = paletteAt(el);
    if (!swatch || !palette || e.altKey) return;
    const from = { palette: idOf(palette), index: Number(swatch.dataset.color) };
    const color = colorsOf(doc.meta, from.palette)[from.index];
    let last: ColorDrag | null = null;
    startDrag(e, root.current!, {
      onMove: (x, y) => {
        const drag = { ...from, color, x, y, drop: null };
        last = { ...drag, drop: dropAt(drag, x, y) };
        setColorDrag(last);
      },
      onEnd: (done) => {
        setColorDrag(null);
        const drop = last?.drop;
        // Si entretanto ha cambiado la paleta (Claude, por ejemplo), ya no es ese color.
        const now = activeDoc();
        if (!done || !drop || now?.id !== doc.id || colorsOf(now.meta, from.palette)[from.index] !== color) return;
        if (drop === "remove") removeColor(from.palette, from.index);
        else moveColor(from.palette, from.index, drop.palette, drop.section ?? 0, drop.pos);
      },
    });
  };

  /* Arrastrar una paleta por su asa. */
  const dragPalette = (e: PointerEvent, id: number) => {
    const box = root.current!;
    let last: PaletteDrag | null = null;
    startDrag(e, box, {
      onMove: (_, y) => {
        const area = box.getBoundingClientRect();
        const rects = [...box.querySelectorAll<HTMLElement>("[data-palette]")].map((p) => p.getBoundingClientRect());
        const own = row.indexOf(id);
        const gap = rects.filter((r) => r.top + r.height / 2 < y).length;
        const to = gap > own ? gap - 1 : gap;
        const edge = gap < rects.length ? rects[gap].top - 7 : rects[gap - 1].bottom + 5;
        last = { id, to, top: to === own ? null : Math.max(0, edge - area.top + box.scrollTop) };
        setPaletteDrag(last);
      },
      onEnd: (done) => {
        setPaletteDrag(null);
        if (done && last && last.top !== null && activeDoc()?.id === doc.id) movePalette(id, last.to);
      },
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    // Lo de las ventanitas también llega hasta aquí, pero es suyo.
    if (!/^(Backspace|Delete)$/.test(e.key) || e.metaKey || e.ctrlKey || e.altKey || !root.current?.contains(el)) return;
    // En las paletas, esas teclas nunca borran el dibujo.
    e.preventDefault();
    e.stopPropagation();
    const swatch = swatchAt(el);
    const palette = paletteAt(el);
    if (!swatch || !palette || e.repeat) return;
    const id = idOf(palette);
    const i = Number(swatch.dataset.color);
    if (!removeColor(id, i)) return;
    const left = colorsOf(activeDoc()!.meta, id).length;
    const inside = `[data-palette="${id}"]`;
    focusNext.current = [`${inside} [data-color="${Math.min(i, left - 1)}"]`, `${inside} [data-color]`, `${inside} button:not(:disabled)`];
  };

  const placeOf = (id: number): Place => ({
    index: row.indexOf(id),
    count: row.length,
    move: (to) => {
      if (document.activeElement?.matches(`[data-handle="${id}"]`)) focusNext.current = [`[data-handle="${id}"]`];
      setShow(id);
      movePalette(id, to);
    },
    onDrag: (e) => dragPalette(e, id),
  });
  const drop = colorDrag?.drop ?? null;
  const over = drop !== "remove" ? drop : null;

  return (
    <div
      ref={root}
      // El margen de dentro deja sitio al anillo del foco, que aquí se recorta.
      className={clsx("relative -mx-1 -mt-1 flex min-h-36 flex-1 flex-col gap-3 overflow-y-auto px-1 pt-1 pb-0.5", (colorDrag || paletteDrag) && "cursor-grabbing")}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    >
      {row.map((id) => {
        const here = over?.palette === id ? over : null;
        const extra = palettes.find((p) => p.id === id);
        return (
          <div key={id} className={paletteDrag?.id === id ? "opacity-50" : undefined}>
            {extra ? (
              <ExtraPalette doc={doc} palette={extra} place={placeOf(id)} over={!!here && !here.bar} onPicked={(c) => { if (!colorsOf(doc.meta, SPRITE_PALETTE).includes(c)) setOrigin(null); }} />
            ) : (
              <SpritePalette doc={doc} place={placeOf(id)} over={here && !here.bar ? here : null} origin={origin} setOrigin={setOrigin} />
            )}
          </div>
        );
      })}
      <AddPalette doc={doc} onAdded={setShow} />
      {over?.bar && <span aria-hidden className="pointer-events-none absolute z-20 w-0.5 bg-focus" style={over.bar} />}
      {paletteDrag?.top != null && <span aria-hidden className="pointer-events-none absolute inset-x-1 z-20 h-0.5 bg-focus" style={{ top: paletteDrag.top }} />}
      {colorDrag && <Ghost drag={colorDrag} />}
    </div>
  );
}

/** El color que se arrastra, junto al puntero. */
function Ghost({ drag }: { drag: ColorDrag }) {
  const remove = drag.drop === "remove";
  // Pegado al borde derecho, por el otro lado: si no, no se vería.
  const flip = drag.x > window.innerWidth - 112;
  return (
    <div
      aria-hidden
      data-ghost={remove ? "remove" : "move"}
      className={clsx("pointer-events-none fixed z-50 flex items-center gap-1", flip && "flex-row-reverse")}
      style={{ top: drag.y + 12, ...(flip ? { right: window.innerWidth - drag.x + 8 } : { left: drag.x + 12 }) }}
    >
      <span className="size-6 rounded-sm shadow-pop" style={{ background: swatchBackground(drag.color, 6) }} />
      {remove && (
        <span className="inline-flex h-6 items-center gap-1 rounded-sm bg-surface-raised px-1.5 text-sm font-medium text-danger shadow-pop">
          <Trash2 size={13} />Quitar
        </span>
      )}
    </div>
  );
}

interface Origin { edits: "fg" | "bg"; index: number; color: string }

/** La paleta del sprite, con sus grupos: plegarlos, nombrarlos y ordenarlos. */
function SpritePalette({ doc, place, over, origin, setOrigin }: {
  doc: Doc;
  place: Place;
  /** Se va a soltar un color aquí, en esta sección o en la cabecera. */
  over: { section: number | null } | null;
  origin: Origin | null;
  setOrigin: (o: Origin | null) => void;
}) {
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
  useEffect(() => { if (index >= 0) setOrigin({ edits, index, color }); }, [edits, index, color]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const grouped = sections.length > 1;
  const shape = usePaletteShape(colors.length);
  const folded = doc.folded ?? [];
  const toggle = (id: number) => patchDoc(doc.id, { folded: folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id] });

  return (
    <div data-palette={SPRITE_PALETTE} className={clsx("flex flex-col gap-1.5", over?.section === null && "rounded-sm ring-1 ring-focus")}>
      <div data-palette-head className="flex items-center justify-between">
        <PaletteHandle id={SPRITE_PALETTE} name="la paleta del sprite" place={place} />
        <PaletteManager doc={doc} />
        <IconButton label={`Añadir el color ${which} a la paleta`} tooltipSide="left" disabled={index >= 0 || colors.length >= MAX_COLORS} onClick={addToPalette}>
          <Plus size={14} />
        </IconButton>
        <IconButton label={`Quitar el color ${which} de la paleta`} tooltipSide="left" disabled={index < 0} onClick={() => removeColor(SPRITE_PALETTE, index)}>
          <Minus size={14} />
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
      </div>
      <RampRow doc={doc} />
      <div className="flex flex-col gap-2">
        {sections.map((s, i) => {
          if (s.id === null && grouped && s.colors.length === 0) return null;
          const open = s.id === null || !folded.includes(s.id);
          return (
            <section key={s.id ?? "none"} data-section={i} aria-label={s.id === null ? "Colores sin grupo" : `Grupo ${s.name}`} className={over?.section === i ? "rounded-sm ring-1 ring-focus" : undefined}>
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
                  description="Flechas para moverte. Clic o Intro: el color que editas. Opción y clic, o clic derecho: color de fondo. Mayúsculas o Comando y clic: los colores para sombrear. Suprimir: quitarlo."
                  {...shape}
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
