import { useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { clsx } from "clsx";
import { ArrowLeftRight, Blend, ChevronDown, ChevronRight, CornerLeftDown, Eye, EyeOff, Folder, Grid2x2, Image as ImageIcon, Link, Lock, LockOpen, Plus, Unlink, X } from "lucide-react";
import { ContextMenu, Popover } from "./overlays";
import { ColorPicker, swatchBackground } from "./color";
import { contextMenuKey, roving } from "./roving";

/* ───────────── Colores de demostración (propios, generados) ───────────── */

function hsl(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}

/** Paleta de demo: 4 rampas con desplazamiento de tono + grises. Nada copiado. */
export const demoPalette: string[] = [
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => hsl(0, 0, i / 7)),
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => hsl(10 + i * 6, 0.65, 0.18 + i * 0.09)),
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => hsl(150 - i * 8, 0.45, 0.16 + i * 0.09)),
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => hsl(235 - i * 5, 0.5, 0.18 + i * 0.09)),
];

/* ───────────── ColorSwatch ───────────── */

function ColorSwatch({
  color, index, role, linked, marked, small, current, onSelect,
}: {
  color: string;
  index: number;
  role?: "fg" | "bg";
  linked?: boolean;
  marked?: boolean;
  small?: boolean;
  current: boolean;
  onSelect: (button: "fg" | "bg", e: MouseEvent) => void;
}) {
  const which = role === "fg" ? ", color frontal" : role === "bg" ? ", color de fondo" : "";
  return (
    <button
      type="button"
      data-roving
      data-color={index}
      tabIndex={current ? 0 : -1}
      aria-label={`Color ${index}, ${color}${which}${marked ? ", en la rampa" : ""}`}
      onClick={(e) => onSelect(e.altKey ? "bg" : "fg", e)}
      onContextMenu={(e) => {
        e.preventDefault();
        onSelect("bg", e);
      }}
      style={{ background: swatchBackground(color, 6) }}
      className={clsx(
        "relative min-w-0 outline-none focus-visible:ring-swatch-focus",
        small ? "h-4.5" : "h-6",
        /* Negro + blanco: se ve sobre cualquier color de la paleta. */
        role === "fg" && "ring-swatch-fg",
        role === "bg" && "notch-swatch-bg",
        linked && "dot-swatch-linked",
        !role && "hover:ring-swatch-bg",
      )}
    >
      {marked && <span aria-hidden className="bar-swatch-ramp" />}
    </button>
  );
}

/**
 * FG/BG: el de fondo asoma detrás, abajo a la derecha. Sin `target`, el
 * frontal abre el selector en un popover. Con `target`, las dos muestras son
 * botones que eligen qué color edita el selector del panel.
 */
export function ColorPair({
  fg, bg, onSwap, onFgChange, target, onTarget,
}: { fg: string; bg: string; onSwap: () => void; onFgChange?: (hex: string) => void; target?: "fg" | "bg"; onTarget?: (t: "fg" | "bg") => void }) {
  if (target && onTarget) {
    const well = (which: "fg" | "bg", color: string, cls: string) => (
      <button
        type="button"
        aria-pressed={target === which}
        aria-label={`${which === "fg" ? "Color frontal" : "Color de fondo"} ${color}. Editarlo`}
        title={which === "fg" ? "Color frontal" : "Color de fondo"}
        onClick={() => onTarget(which)}
        className={clsx(
          "absolute rounded-xs shadow-[0_0_0_2px_var(--color-surface)] outline-offset-2",
          target === which ? "ring-2 ring-focus" : "ring-1 ring-border-input",
          cls,
        )}
        style={{ background: swatchBackground(color, 7) }}
      />
    );
    return (
      <div className="flex items-end gap-2">
        <div className="relative size-11">
          {well("bg", bg, "right-0 bottom-0 size-7")}
          {well("fg", fg, "top-0 left-0 z-10 size-7")}
        </div>
        <button
          type="button"
          aria-label="Intercambiar colores (X)"
          title="Intercambiar colores (X)"
          onClick={onSwap}
          className="inline-flex size-6 items-center justify-center rounded-sm text-text-muted hover:bg-surface-hover hover:text-text"
        >
          <ArrowLeftRight size={14} />
        </button>
      </div>
    );
  }
  return (
    <div className="flex items-end gap-2">
      <div className="relative size-11">
        <div className="absolute right-0 bottom-0 size-7 rounded-xs ring-1 ring-border-input" style={{ background: swatchBackground(bg, 7) }} aria-label={`Color de fondo ${bg}`} role="img" />
        <Popover
          title="Color frontal"
          side="left"
          trigger={
            <button
              type="button"
              aria-label={`Color frontal ${fg}. Editar`}
              className="absolute top-0 left-0 size-7 rounded-xs shadow-[0_0_0_2px_var(--color-surface)] ring-1 ring-border-input"
              style={{ background: swatchBackground(fg, 7) }}
            />
          }
        >
          <ColorPicker value={fg} onChange={(h) => onFgChange?.(h)} />
        </Popover>
      </div>
      <button
        type="button"
        aria-label="Intercambiar colores (X)"
        title="Intercambiar colores (X)"
        onClick={onSwap}
        className="inline-flex size-6 items-center justify-center rounded-sm text-text-muted hover:bg-surface-hover hover:text-text"
      >
        <ArrowLeftRight size={14} />
      </button>
    </div>
  );
}

/* ───────────── PaletteGrid ───────────── */

/**
 * Los colores pegados unos a otros, como un mosaico que ocupa todo el ancho:
 * se ven como rampas y no como casillas sueltas. Es un grupo de botones con
 * foco itinerante: una sola parada de Tab y flechas en dos dimensiones.
 * Clic = color frontal; ⌥clic o clic derecho = de fondo.
 */
export function PaletteGrid({
  colors, fg, bg, linked = -1, marked, onPick, columns = colors.length > 64 ? 12 : 8, small = columns > 8, offset = 0, label = `Paleta, ${colors.length} colores`, empty = "Esta paleta está vacía. Añade un color con el botón +.",
  description = "Flechas para moverte. Clic o Intro: el color que editas. Opción y clic, o clic derecho: color de fondo. Mayúsculas o Comando y clic: los colores para sombrear.",
}: {
  colors: string[];
  fg: number;
  bg: number;
  /** El color que se está retocando (el de antes sigue en la paleta). */
  linked?: number;
  /** Posiciones de los colores de la rampa de sombreado. */
  marked?: number[];
  onPick: (i: number, as: "fg" | "bg", e: MouseEvent) => void;
  columns?: number;
  /** Colores más bajos, para que quepan muchos. */
  small?: boolean;
  /** Posición en la paleta del primer color (si es un grupo). */
  offset?: number;
  label?: string;
  empty?: string;
  /** Qué se puede hacer, para los lectores de pantalla. */
  description?: string;
}) {
  if (colors.length === 0) {
    return (
      <div className="rounded-sm border border-dashed border-border-input p-3 text-sm text-text-muted">
        {empty}
      </div>
    );
  }
  return (
    <div
      role="group"
      aria-label={label}
      aria-description={description}
      onKeyDown={(e) => roving(e, "grid", columns)}
      className="relative grid overflow-hidden rounded-sm bg-bg after:pointer-events-none after:absolute after:inset-0 after:rounded-sm after:ring-1 after:ring-text-muted/30 after:ring-inset"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {colors.map((c, i) => (
        <ColorSwatch
          key={i}
          color={c}
          index={offset + i}
          small={small}
          linked={i === linked}
          marked={marked?.includes(offset + i)}
          current={i === (fg >= 0 && fg < colors.length ? fg : 0)}
          role={i === fg ? "fg" : i === bg ? "bg" : undefined}
          onSelect={(as, e) => onPick(i, as, e)}
        />
      ))}
    </div>
  );
}

/* ───────────── DocumentTab ───────────── */

/**
 * Pestaña de documento. El botón de cerrar es hermano de la pestaña (no va
 * dentro). Con cambios sin guardar se ve un punto; al pasar el ratón o con
 * foco, el punto deja sitio a la ×.
 */
export function DocumentTab({
  id, name, active, dirty, panelId, onSelect, onClose,
}: {
  id: string;
  name: string;
  active?: boolean;
  dirty?: boolean;
  panelId: string;
  onSelect?: () => void;
  onClose?: () => void;
}) {
  return (
    <div
      role="presentation"
      className={clsx(
        "group relative flex h-7 max-w-52 items-center rounded-t-sm text-sm",
        active ? "step-corner bg-surface text-text" : "text-text-muted hover:bg-surface/50 hover:text-text",
      )}
    >
      <div
        role="tab"
        id={id}
        data-roving
        aria-selected={!!active}
        aria-controls={panelId}
        aria-label={dirty ? `${name}, cambios sin guardar` : name}
        aria-keyshortcuts="Delete"
        tabIndex={active ? 0 : -1}
        onClick={onSelect}
        onFocus={onSelect}
        onKeyDown={(e) => {
          // Suprimir cierra la pestaña con el foco (el botón × es solo para el ratón).
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            onClose?.();
          }
        }}
        className="flex h-full min-w-0 items-center pr-7 pl-3 focus-visible:-outline-offset-2"
      >
        <span className="truncate">{name}</span>
      </div>
      <span className="absolute right-0.5 inline-flex size-6 items-center justify-center">
        {dirty && (
          <span
            aria-hidden
            className="size-1.5 rounded-pill bg-current transition-opacity group-focus-within:opacity-0 group-hover:opacity-0"
          />
        )}
        {/* Fuera del árbol accesible: dentro de un tablist solo puede haber pestañas. Con teclado: Suprimir o ⌘W. */}
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          title={`Cerrar ${name}`}
          onClick={(e) => {
            e.stopPropagation();
            onClose?.();
          }}
          className="absolute inset-0 inline-flex items-center justify-center rounded-xs opacity-0 transition-opacity group-hover:opacity-100 hover:bg-surface-hover focus-visible:opacity-100"
        >
          <X size={12} />
        </button>
      </span>
    </div>
  );
}

/* ───────────── LayerList + TimelineGrid ───────────── */

/** Lado de una celda de la timeline sin miniaturas, y alto de sus cabeceras (px). */
const COL = 24;

export interface DemoLayer {
  id: string;
  name: string;
  kind: "image" | "group" | "background" | "reference" | "tilemap";
  depth?: number;
  visible: boolean;
  locked: boolean;
  continuous?: boolean;
  collapsed?: boolean;
  /** Recortada a la capa de abajo. */
  clip?: boolean;
  /** No aparece en el papel cebolla. */
  onionIgnore?: boolean;
  /** Nombre del modo de fusión, si no es el normal. */
  blend?: string;
  /** Por frame: 0 vacío, 1 contenido, 2 vinculado al anterior. */
  cels: (0 | 1 | 2)[];
  /** Por frame: opacidad del cel, en %. */
  opacity?: number[];
}

/** Línea inferior de las filas sin restar altura: filas exactas en capas y celdas. */
const rowLine = "shadow-[inset_0_-1px_0_var(--color-border)]";

/** Interruptor de fila. El estado lo cuenta el icono (ojo / ojo tachado), no un gris más tenue. */
function RowToggle({ on, label, title, onIcon, offIcon, onClick }: { on: boolean; label: string; title?: string; onIcon: ReactNode; offIcon: ReactNode; onClick: (alt: boolean) => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={title}
      onClick={(e) => { e.stopPropagation(); onClick(e.altKey); }}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-xs text-text-muted hover:bg-surface-hover hover:text-text"
    >
      {on ? onIcon : offIcon}
    </button>
  );
}

export function LayerRow({
  layer, active, chosen, onSelect, onToggleChoice, onChange, onFold, onOpenProperties, onSelectPixels, onSolo, height = COL,
}: {
  /** Alto de la fila (px). */
  height?: number;
  /** Plegar o desplegar un grupo (también con ← y →). */
  onFold?: (folded: boolean) => void;
  /** Elegida junto con otras (⇧ + clic) para combinarlas. */
  chosen?: boolean;
  /** ⇧ + clic en el nombre: añadirla a las elegidas o quitarla. */
  onToggleChoice?: () => void;
  /** ⌥ + clic en el ojo: ver solo esta capa (o todas otra vez). */
  onSolo?: () => void;
  layer: DemoLayer;
  active: boolean;
  onSelect: () => void;
  /** ⌘ + clic en el nombre: selecciona los píxeles de la capa. */
  onSelectPixels?: () => void;
  onChange: (l: DemoLayer) => void;
  /** Doble clic en el nombre: propiedades (nombre, opacidad). */
  onOpenProperties?: () => void;
}) {
  return (
    <div
      role="listitem"
      // Sobre una de las elegidas, el menú es de todas: no se sueltan.
      onContextMenu={() => chosen || onSelect()}
      className={clsx(
        "flex items-center pr-1", rowLine,
        active ? "step-corner bg-surface-selected" : chosen ? "bg-surface-selected/60" : "hover:bg-surface-hover/60",
      )}
      style={{ height }}
    >
      <RowToggle
        on={layer.visible}
        label={`${layer.visible ? "Ocultar" : "Mostrar"} ${layer.name}`}
        onIcon={<Eye size={13} />}
        offIcon={<EyeOff size={13} />}
        title={onSolo ? "⌥ + clic: ver solo esta capa" : undefined}
        onClick={(alt) => (alt && onSolo ? onSolo() : onChange({ ...layer, visible: !layer.visible }))}
      />
      <RowToggle
        on={!layer.locked}
        label={`${layer.locked ? "Desbloquear" : "Bloquear"} ${layer.name}`}
        onIcon={<LockOpen size={13} />}
        offIcon={<Lock size={13} />}
        onClick={() => onChange({ ...layer, locked: !layer.locked })}
      />
      {layer.kind === "image" || layer.kind === "tilemap" ? (
        <RowToggle
          on={!!layer.continuous}
          label={`${layer.continuous ? "Desactivar" : "Activar"} capa continua en ${layer.name}`}
          onIcon={<Link size={13} />}
          offIcon={<Unlink size={13} />}
          onClick={() => onChange({ ...layer, continuous: !layer.continuous })}
        />
      ) : (
        <span className="size-6 shrink-0" />
      )}
      <span aria-hidden className="shrink-0" style={{ width: (layer.depth ?? 0) * 12 }} />
      {layer.kind === "group" && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`${layer.collapsed ? "Desplegar" : "Plegar"} ${layer.name}`}
          aria-expanded={!layer.collapsed}
          onClick={(e) => { e.stopPropagation(); onFold?.(!layer.collapsed); }}
          className="inline-flex h-6 w-4 shrink-0 items-center justify-center rounded-xs text-text-muted hover:bg-surface-hover hover:text-text"
        >
          {layer.collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
        </button>
      )}
      <button
        type="button"
        data-roving
        tabIndex={active ? 0 : -1}
        aria-current={active || undefined}
        aria-description={[!layer.visible && "oculta", chosen && !active && "elegida", layer.kind === "group" && (layer.collapsed ? "grupo plegado" : "grupo"), layer.kind === "reference" && "imagen de referencia", layer.kind === "tilemap" && "capa de tiles", layer.clip && "recortada a la capa de abajo", layer.blend && `modo ${layer.blend}`, layer.onionIgnore && "fuera del papel cebolla"].filter(Boolean).join(", ") || undefined}
        aria-selected={chosen || undefined}
        onClick={(e) => (onToggleChoice && e.shiftKey ? onToggleChoice() : onSelectPixels && (e.metaKey || e.ctrlKey) ? onSelectPixels() : onSelect())}
        onDoubleClick={onOpenProperties}
        onKeyDown={(e) => {
          if (layer.kind === "group" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
            e.preventDefault();
            onFold?.(e.key === "ArrowLeft");
          } else contextMenuKey(e);
        }}
        className={clsx(
          "flex h-6 min-w-0 flex-1 items-center gap-1 pl-1 text-left focus-visible:-outline-offset-2",
          layer.visible ? "text-text" : "text-text-muted italic",
        )}
      >
        {layer.kind === "group" && <Folder size={13} className="shrink-0 text-text-muted" />}
        {layer.kind === "reference" && <ImageIcon size={13} aria-hidden className="shrink-0 text-text-muted" />}
        {layer.kind === "tilemap" && <Grid2x2 size={13} aria-hidden className="shrink-0 text-text-muted" />}
        {layer.clip && <CornerLeftDown size={12} aria-hidden className="shrink-0 text-text-muted" />}
        <span className={clsx("truncate text-sm", layer.kind === "background" && "italic")}>{layer.name}</span>
        {layer.blend && <Blend size={12} aria-hidden className="ml-auto shrink-0 text-text-muted" />}
      </button>
    </div>
  );
}

/** Lista de capas: una parada de Tab, ↑ ↓ para moverse, ⇧F10 para el menú contextual. */
export function LayerList({ children }: { children: ReactNode }) {
  return (
    <div role="list" aria-label="Capas" onKeyDown={(e) => roving(e, "vertical")}>
      {children}
    </div>
  );
}

type MenuItems = ComponentProps<typeof ContextMenu>["items"];

/** Filas de etiquetas como mucho: con más, la lista de capas se quedaría sin sitio. */
const MAX_LANES = 3;

/** En qué fila va cada etiqueta para que las que comparten frames no se tapen: las más largas, arriba. */
export function tagLanes(tags: { from: number; to: number }[]): { of: number[]; count: number } {
  const of: number[] = [];
  const lanes: { from: number; to: number }[][] = [];
  const order = tags.map((_, i) => i).sort((a, b) => tags[b].to - tags[b].from - (tags[a].to - tags[a].from) || a - b);
  for (const i of order) {
    const t = tags[i];
    const free = lanes.findIndex((l) => l.every((o) => o.to < t.from || o.from > t.to));
    of[i] = Math.min(free < 0 ? lanes.length : free, MAX_LANES - 1);
    (lanes[of[i]] ??= []).push(t);
  }
  return { of, count: Math.max(1, lanes.length) };
}

export function TimelineGrid({
  layers, frames, currentFrame, activeLayer, onPick, tags, onAddFrame,
  range, onFrameClick, frameMenu, celMenu, onMoveFrames, onTagOpen, tagMenu, durations, addFrameKeys, side = COL, onCelOpen, marks,
}: {
  /** Marca bajo el número de un frame: pose clave o pose de reposo del esqueleto. */
  marks?: ("key" | "rest" | null)[];
  /** Lado de cada celda (px). Con más de 24, las celdas llevan miniatura: un `canvas[data-thumb]` que pinta quien use la rejilla. */
  side?: number;
  /** Doble clic en una celda con contenido. */
  onCelOpen?: (layer: string, frame: number) => void;
  layers: DemoLayer[];
  frames: number;
  currentFrame: number;
  activeLayer: string;
  onPick: (layer: string, frame: number) => void;
  tags: { name: string; from: number; to: number; color: string }[];
  onAddFrame: () => void;
  /** Frames seleccionados (ambos incluidos). */
  range?: [number, number] | null;
  /** Clic en el número de un frame; con ⇧ amplía la selección. */
  onFrameClick?: (frame: number, extend: boolean) => void;
  frameMenu?: (frame: number) => MenuItems;
  celMenu?: (layer: string, frame: number) => MenuItems;
  /** Arrastrar números de frame: mueve `from..=to` delante de `before`. */
  onMoveFrames?: (from: number, to: number, before: number) => void;
  onTagOpen?: (index: number) => void;
  tagMenu?: (index: number) => MenuItems;
  durations?: number[];
  /** Atajo de «Nuevo frame», para enseñarlo. */
  addFrameKeys?: string;
}) {
  const newFrame = addFrameKeys ? `Nuevo frame (${addFrameKeys})` : "Nuevo frame";
  const head = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const press = useRef<{ x: number; f: number; dragging: boolean } | null>(null);
  /** Celda sobre la que se abrió el menú. */
  const [cell, setCell] = useState<{ layer: string; frame: number } | null>(null);
  const lanes = tagLanes(tags);
  const inRange = (f: number) => !!range && f >= range[0] && f <= range[1];

  const startPress = (e: React.PointerEvent, f: number) => {
    if (e.button !== 0 || !onMoveFrames) return;
    press.current = { x: e.clientX, f, dragging: false };
    const span: [number, number] = inRange(f) && range ? range : [f, f];
    const gap = (ev: PointerEvent) => {
      const r = head.current!.getBoundingClientRect();
      return Math.max(0, Math.min(frames, Math.round((ev.clientX - r.left) / side)));
    };
    const move = (ev: PointerEvent) => {
      const p = press.current;
      if (!p) return;
      if (!p.dragging && Math.abs(ev.clientX - p.x) > 4) p.dragging = true;
      if (p.dragging) setDrop(gap(ev));
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const p = press.current;
      press.current = null;
      setDrop(null);
      if (!p?.dragging) return;
      // El clic que sigue a soltar no es una selección.
      window.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
      onMoveFrames(span[0], span[1], gap(ev));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const frameButton = (f: number) => {
    const sel = inRange(f);
    const btn = (
      <button
        type="button"
        key={f}
        data-roving
        data-frame
        tabIndex={f === currentFrame ? 0 : -1}
        aria-label={`Frame ${f + 1}${durations ? `, ${durations[f]} ms` : ""}${marks?.[f] === "key" ? ", pose clave" : marks?.[f] === "rest" ? ", pose de reposo" : ""}`}
        aria-current={f === currentFrame || undefined}
        aria-pressed={onFrameClick ? sel : undefined}
        title={durations ? `${durations[f]} ms · ⇧ clic para elegir varios, arrastra para moverlos` : undefined}
        onPointerDown={(e) => startPress(e, f)}
        onClick={(e) => onFrameClick?.(f, e.shiftKey)}
        onKeyDown={contextMenuKey}
        className={clsx(
          "relative flex items-center justify-center text-xs focus-visible:-outline-offset-2",
          f === currentFrame ? "font-semibold text-text" : "text-text-muted",
          sel ? "bg-surface-selected" : onFrameClick && "hover:bg-surface-hover",
        )}
        style={{ width: side }}
      >
        {f + 1}
        {marks?.[f] === "key" && <span aria-hidden title="Pose clave" className="absolute bottom-0.5 left-1/2 size-1.5 -translate-x-1/2 rotate-45 bg-accent" />}
        {marks?.[f] === "rest" && <span aria-hidden title="Pose de reposo" className="absolute bottom-0.5 left-1/2 h-1 w-2.5 -translate-x-1/2 rounded-pill bg-text-muted" />}
      </button>
    );
    return frameMenu ? <ContextMenu key={f} items={frameMenu(f)}>{btn}</ContextMenu> : btn;
  };

  const tagButton = (t: { name: string; from: number; to: number; color: string }, i: number) => {
    const btn = (
      <button
        type="button"
        key={`${i}-${t.name}`}
        aria-label={`Etiqueta ${t.name}, frames ${t.from + 1} a ${t.to + 1}${onTagOpen ? ". Editar" : ""}`}
        onClick={() => onTagOpen?.(i)}
        onKeyDown={contextMenuKey}
        className="absolute flex h-6 flex-col justify-center gap-0.5 rounded-xs px-0.5 text-left hover:bg-surface-hover"
        style={{ top: lanes.of[i] * COL, left: t.from * side, width: (t.to - t.from + 1) * side }}
      >
        <span className="truncate text-xs leading-none text-text-muted">{t.name}</span>
        <span aria-hidden className="h-1 w-full rounded-pill" style={{ background: t.color }} />
      </button>
    );
    return tagMenu ? <ContextMenu key={`${i}-${t.name}`} items={tagMenu(i)}>{btn}</ContextMenu> : btn;
  };

  const cells = (
    <div
      role="grid"
      aria-label="Celdas: capas por frames"
      aria-rowcount={layers.length}
      aria-colcount={frames}
      onKeyDown={(e) => roving(e, "grid", frames)}
      onContextMenuCapture={(e) => {
        // Un solo menú para todas las celdas: aquí se apunta cuál es.
        const at = (e.target as HTMLElement).closest<HTMLElement>("[data-layer]")?.dataset;
        if (at) setCell({ layer: at.layer!, frame: Number(at.frame) });
        else e.preventDefault();
      }}
    >
      {layers.map((l) => (
        <div role="row" key={l.id} className="flex">
          {Array.from({ length: frames }, (_, f) => {
            const c = l.cels[f] ?? 0;
            const isCurrent = f === currentFrame && l.id === activeLayer;
            const linkedNext = (l.cels[f + 1] ?? 0) === 2;
            const opacity = c === 0 ? 100 : l.opacity?.[f] ?? 100;
            const thumb = side > COL && c !== 0 && l.kind !== "group";
            const line = clsx("absolute h-px bg-text-muted", thumb && "bottom-px z-10");
            return (
              <button
                type="button"
                key={f}
                role="gridcell"
                data-roving
                data-layer={l.id}
                data-frame={f}
                tabIndex={isCurrent ? 0 : -1}
                aria-label={`${l.name}, frame ${f + 1}, ${l.kind === "reference" ? "imagen de referencia" : c === 0 ? "vacío" : c === 2 ? "vinculado" : "con contenido"}${opacity < 100 ? `, opacidad ${opacity} %` : ""}`}
                aria-selected={isCurrent}
                onClick={() => onPick(l.id, f)}
                onDoubleClick={c === 0 ? undefined : () => onCelOpen?.(l.id, f)}
                onKeyDown={contextMenuKey}
                className={clsx(
                  "relative flex items-center justify-center focus-visible:-outline-offset-2", rowLine,
                  (f === currentFrame || inRange(f)) && "bg-surface-selected/60",
                  isCurrent && "step-corner ring-1 ring-text ring-inset",
                  !l.visible && "opacity-40",
                  "hover:bg-surface-hover",
                )}
                style={{ width: side, height: side }}
              >
                {c === 2 && <span aria-hidden className={clsx(line, "right-1/2 left-0")} />}
                {linkedNext && <span aria-hidden className={clsx(line, "right-0 left-1/2")} />}
                {thumb
                  ? <canvas aria-hidden data-thumb="" className="size-0" style={{ background: "repeating-conic-gradient(var(--px-checker-a) 0 25%, var(--px-checker-b) 0 50%) 0 0 / 8px 8px" }} />
                  : c !== 0 && <span aria-hidden className={clsx("relative size-1.5 rounded-pill", opacity < 100 ? "bg-surface ring-1 ring-text" : c === 2 ? "bg-text-muted" : "bg-text")} />}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );

  return (
    <div className="relative w-fit">
      {/* Cabecera: etiquetas con nombre y números de frame, más la columna para añadir uno. */}
      <div className={clsx("relative", rowLine)} style={{ height: lanes.count * COL }}>{tags.map(tagButton)}</div>
      <div className={clsx("flex h-6", rowLine)}>
        <div ref={head} role="toolbar" aria-label="Frames" className="flex" onKeyDown={(e) => roving(e, "horizontal")}>
          {Array.from({ length: frames }, (_, f) => frameButton(f))}
        </div>
        <button
          type="button"
          aria-label={newFrame}
          title={newFrame}
          onClick={onAddFrame}
          className="inline-flex size-6 items-center justify-center rounded-xs text-text-muted hover:bg-surface-hover hover:text-text"
        >
          <Plus size={13} />
        </button>
      </div>
      {drop !== null && (
        <span aria-hidden className="pointer-events-none absolute bottom-0 z-10 w-0.5 -translate-x-1/2 bg-focus" style={{ top: lanes.count * COL, left: drop * side }} />
      )}

      {celMenu ? <ContextMenu items={cell ? celMenu(cell.layer, cell.frame) : []}>{cells}</ContextMenu> : cells}
    </div>
  );
}

/* ───────────── ProgressBar ───────────── */

export function ProgressBar({ value, label }: { value: number | null; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value ?? undefined}
      className="h-1 w-full overflow-hidden rounded-pill bg-surface-hover"
    >
      <div
        className={clsx("h-full rounded-pill bg-accent", value === null && "w-1/3 animate-[indeterminate_1.2s_ease-in-out_infinite]")}
        style={value !== null ? { width: `${value}%` } : undefined}
      />
    </div>
  );
}
