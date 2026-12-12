/**
 * Panel del tileset (ver docs/tilemaps.md), en el panel derecho cuando la capa
 * activa es de tiles: los tiles en mosaico para elegir el del lápiz, el modo
 * (píxeles o tiles), cómo pasa lo pintado a los tiles, los volteos del tile
 * elegido y lo que se hace con los tiles. Se reordenan arrastrándolos.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clsx } from "clsx";
import { Copy, Ellipsis, FlipHorizontal2, FlipVertical2, Grid2x2, ListX, Plus, RotateCcwSquare, RotateCwSquare, Settings2, Trash2 } from "lucide-react";
import { ToggleGroup, Tooltip } from "radix-ui";
import { execute, useShortcuts } from "../commands/registry";
import { toggleTileMode } from "../commands/tiles";
import { TILE_FLIP_D, TILE_INDEX, tileIndex, type TilesetMeta } from "../engine/engine";
import { activeTileset, addTile, chooseTile, duplicateTile, moveTile, removeTile, setTilePixelMode, tileImage, tileNumber, tilesetImage, tileSource, transformTile } from "../state/tiles";
import { useApp, type Doc } from "../state/store";
import { Button, IconButton } from "../ui/button";
import { swatchBackground } from "../ui/color";
import { Segmented } from "../ui/controls";
import { startDrag } from "../ui/drag";
import { FlipDiagonal } from "../ui/icons";
import { Popover } from "../ui/overlays";
import { roving } from "../ui/roving";

/** Lo que mide un tile en el mosaico, más o menos (px). */
const CELL = 32;
/** Con tiles más grandes que esto, se enseñan a la mitad, a un tercio… (px). */
const BIG = 48;
/** Lo que mide la vista previa del tile elegido, más o menos (px). */
const PREVIEW = 40;

/** Escala entera para enseñar un tile de `side` píxeles finos cerca de `target`: 2×, 3×… o ½, ⅓… */
function scaleFor(side: number, target: number, big = target * 1.5) {
  return side > big ? 1 / Math.ceil(side / big) : Math.max(1, Math.round(target / side));
}

const flagsOf = (r: number) => (r & ~TILE_INDEX) >>> 0;
const turned = (op: "x" | "y" | "d" | "cw" | "ccw", r = 1) => transformTile(r, op, true);

/** Cómo se ve el tile elegido, por sus volteos. */
const ORIENTATION = new Map<number, string>([
  [0, "Tal cual"],
  [flagsOf(turned("x")), "Volteado en horizontal"],
  [flagsOf(turned("y")), "Volteado en vertical"],
  [flagsOf(turned("cw")), "Girado a la derecha"],
  [flagsOf(turned("ccw")), "Girado a la izquierda"],
  [flagsOf(turned("cw", turned("cw"))), "Girado 180°"],
  [flagsOf(turned("d")), "Volteado por la diagonal"],
  [flagsOf(turned("cw", turned("cw", turned("d")))), "Volteado por la otra diagonal"],
]);

/** Cómo pasa lo pintado en modo píxeles a los tiles. */
const PIXEL_MODES = [
  { value: "auto", label: "Automático", hint: "Cada celda que pintas busca un tile igual, también volteado; si no lo hay, crea uno. Si su tile solo está en esa celda, lo cambia." },
  { value: "manual", label: "Manual", hint: "Pintas dentro del tile de la celda, y cambia en todas las celdas que lo usan. Nunca crea tiles; en las celdas vacías no pinta." },
  { value: "stack", label: "Apilar", hint: "Cada celda que pintas recibe un tile nuevo, aunque ya haya otro igual." },
] as const;

export function TilesetPanel({ doc }: { doc: Doc }) {
  const ts = activeTileset(doc);
  if (!ts) return null;
  return <Tileset doc={doc} ts={ts} />;
}

/** Dónde caería el tile que se arrastra: delante del tile `gap`, y la raya que lo enseña. */
interface Drop { from: number; gap: number; bar: { left: number; top: number; height: number } }

function Tileset({ doc, ts }: { doc: Doc; ts: TilesetMeta }) {
  const k = useShortcuts();
  const tile = useApp((s) => s.tile);
  const mode = useApp((s) => s.tileMode);
  const pixelMode = useApp((s) => s.tilePixelMode);
  const chosen = tileIndex(tile);
  const real = chosen >= 1 && chosen < ts.count;
  const square = ts.tile_w === ts.tile_h;
  const sub = doc.meta.subdivision;
  const [fw, fh] = [ts.tile_w * sub, ts.tile_h * sub];
  const k1 = scaleFor(Math.max(fw, fh), CELL, BIG);
  const [cw, ch] = [Math.max(1, Math.round(fw * k1)), Math.max(1, Math.round(fh * k1))];

  /* Los tiles, de una vez, en un lienzo aparte: cada celda copia el suyo. */
  const strip = useMemo(() => {
    const img = tilesetImage(doc, ts.id);
    if (!img) return null;
    const c = document.createElement("canvas");
    [c.width, c.height] = [img.width, img.height];
    c.getContext("2d")!.putImageData(img, 0, 0);
    return c;
  }, [doc, ts.id, ts.count]); // eslint-disable-line react-hooks/exhaustive-deps

  const grid = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<Drop | null>(null);

  // El elegido, a la vista (al añadir uno, al borrar…).
  useEffect(() => {
    grid.current?.querySelector(`[data-tile="${chosen}"]`)?.scrollIntoView({ block: "nearest" });
  }, [chosen, ts.count]);

  /** Cuántos tiles caben en una fila del mosaico. */
  const columns = () => {
    const items = [...(grid.current?.querySelectorAll<HTMLElement>("[data-tile]") ?? [])];
    return Math.max(1, items.filter((x) => x.offsetTop === items[0]?.offsetTop).length);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      e.stopPropagation();
      const to = chosen + (e.key === "ArrowLeft" ? -1 : 1);
      if (real && to >= 1 && to < ts.count) moveTile(chosen, to);
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      // Si no se para aquí, también borraría lo seleccionado en el lienzo.
      e.preventDefault();
      e.stopPropagation();
      if (real && !e.repeat) removeTile();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const n = roving(e, "grid", columns());
    if (n >= 0) chooseTile(n);
  };

  /* Arrastrar un tile para cambiarlo de sitio. */
  const dropAt = (from: number, x: number, y: number): Drop | null => {
    const box = grid.current!;
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-tile]");
    if (!el || !box.contains(el)) return null;
    const j = Number(el.dataset.tile);
    const r = el.getBoundingClientRect();
    const after = x > r.left + r.width / 2;
    const gap = Math.max(1, after ? j + 1 : j);
    const area = box.getBoundingClientRect();
    const edge = gap === j ? r.left : r.right;
    return { from, gap, bar: { left: edge - area.left + box.scrollLeft - 2, top: r.top - area.top + box.scrollTop, height: r.height } };
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-tile]");
    const from = Number(el?.dataset.tile ?? 0);
    if (!el || from === 0) return;
    let last: Drop | null = null;
    startDrag(e, grid.current!, {
      onMove: (x, y) => {
        last = dropAt(from, x, y);
        setDrop(last);
      },
      onEnd: (ok) => {
        setDrop(null);
        if (!ok || !last) return;
        // `to` se cuenta sin el que se mueve.
        const to = Math.min(ts.count - 1, last.gap > from ? last.gap - 1 : last.gap);
        if (to !== from) moveTile(from, to);
      },
    });
  };
  // Quieto delante o detrás de sí mismo no se mueve: sin raya.
  const bar = drop && drop.gap !== drop.from && drop.gap !== drop.from + 1 ? drop.bar : null;

  return (
        // Como mucho, algo más de la mitad del panel. Si no cabe (con la vista previa anclada, en una ventana baja), cede
        // él y se encoge el mosaico, que se desplaza: los colores tienen su mínimo (ver ColorBar).
    <section aria-label="Tileset" className="flex max-h-[55%] shrink flex-col gap-2 border-t border-l border-border bg-surface p-2 *:shrink-0">
      <header className="flex h-6 items-center gap-1.5">
        <Grid2x2 size={14} aria-hidden className="shrink-0 text-text-muted" />
        <h2 className="min-w-0 truncate text-sm font-medium" title={ts.name}>{ts.name}</h2>
        <span className="shrink-0 text-xs text-text-muted">{ts.tile_w}×{ts.tile_h}</span>
        <span className="flex-1" />
        <IconButton label="Añadir tile" description="Un tile vacío detrás del elegido" tooltipSide="left" onClick={addTile}><Plus size={14} /></IconButton>
        <TilesetMenu real={real} />
      </header>

      <div className="flex items-center justify-between gap-2">
        <Segmented
          size="sm"
          label="Qué ponen las herramientas"
          title={`Píxeles: se dibuja dentro de los tiles. Tiles: el lápiz pone el tile elegido. ${k("tiles.mode") ? `Cambiar: ${k("tiles.mode")}` : ""}`.trim()}
          value={mode}
          onChange={(v) => v !== mode && toggleTileMode()}
          items={[{ value: "pixels", label: "Píxeles" }, { value: "tiles", label: "Tiles" }]}
        />
        <span className="truncate text-xs text-text-muted">{ts.count - 1} {ts.count === 2 ? "tile" : "tiles"}</span>
      </div>

      <div className="flex flex-col gap-1">
        <span id="tile-pixel-mode" className="text-xs text-text-muted">Al pintar píxeles</span>
        <PixelMode value={pixelMode} />
      </div>

      <div
        ref={grid}
        role="listbox"
        aria-label={`Tiles de ${ts.name}`}
        aria-description="Flechas: elegir. Opción y ← →: mover el tile elegido. Borrar: quitarlo. También se ordenan arrastrándolos."
        aria-orientation="horizontal"
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        className={clsx("relative -mx-0.5 flex max-h-40 min-h-14 shrink! flex-wrap content-start gap-1 overflow-y-auto p-0.5", drop && "cursor-grabbing")}
      >
        {Array.from({ length: ts.count }, (_, i) => (
          <TileOption key={i} index={i} ts={ts} strip={strip} size={[fw, fh]} shown={[cw, ch]} chosen={i === chosen} />
        ))}
        {bar && <span aria-hidden className="pointer-events-none absolute z-10 w-0.5 rounded-pill bg-focus" style={bar} />}
      </div>

      <ChosenTile doc={doc} ts={ts} tile={tile} real={real} square={square} />
    </section>
  );
}

/** Un tile del mosaico, con su número. */
function TileOption({ index, ts, strip, size: [fw, fh], shown: [cw, ch], chosen }: {
  index: number;
  ts: TilesetMeta;
  strip: HTMLCanvasElement | null;
  size: [number, number];
  shown: [number, number];
  chosen: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, fw, fh);
    if (strip) ctx.drawImage(strip, index * fw, 0, fw, fh, 0, 0, fw, fh);
  }, [strip, index, fw, fh]);
  const n = tileNumber(ts, index);
  return (
    <div
      role="option"
      data-tile={index}
      data-roving
      tabIndex={chosen ? 0 : -1}
      aria-selected={chosen}
      aria-label={n === null ? "Tile vacío" : `Tile ${n}`}
      title={n === null ? "El vacío: con él, el lápiz borra" : `Tile ${n}`}
      onClick={() => chooseTile(index)}
      className={clsx(
        "flex min-w-9 flex-col items-center gap-0.5 rounded-xs p-0.5 outline-none focus-visible:outline-2 focus-visible:outline-focus",
        chosen ? "step-corner bg-surface-selected text-text" : "text-text-muted hover:bg-surface-hover hover:text-text",
      )}
    >
      <canvas
        ref={canvas}
        width={fw}
        height={fh}
        aria-hidden
        className={clsx("block", chosen ? "ring-2 ring-text" : "ring-1 ring-border-input/50")}
        style={{ width: cw, height: ch, imageRendering: "pixelated", background: swatchBackground("transparent", 6) }}
      />
      <span className="text-xs leading-3.5 tabular-nums">{n ?? "vacío"}</span>
    </div>
  );
}

/** Automático, manual o apilar, cada uno con lo que hace en su explicación. */
function PixelMode({ value }: { value: (typeof PIXEL_MODES)[number]["value"] }) {
  return (
    <ToggleGroup.Root
      type="single"
      aria-labelledby="tile-pixel-mode"
      value={value}
      onValueChange={(v) => v && setTilePixelMode(v as typeof value)}
      className="inline-flex h-6 w-fit items-center gap-0.5 rounded-sm bg-bg p-0.5"
    >
      {PIXEL_MODES.map((m) => (
        <Tooltip.Root key={m.value}>
          <Tooltip.Trigger asChild>
            <ToggleGroup.Item
              value={m.value}
              aria-description={m.hint}
              className={clsx(
                "inline-flex h-5 items-center rounded-xs px-2 text-sm text-text-muted",
                "hover:text-text data-[state=on]:step-corner data-[state=on]:bg-surface-selected data-[state=on]:text-text",
                "data-[state=on]:ring-1 data-[state=on]:ring-border-input data-[state=on]:ring-inset",
              )}
            >
              {m.label}
            </ToggleGroup.Item>
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content side="left" sideOffset={6} className="z-50 max-w-60 rounded-sm bg-text px-2 py-1 text-xs text-bg">
              <span className="block">{m.label}</span>
              <span className="mt-0.5 block opacity-75">{m.hint}</span>
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      ))}
    </ToggleGroup.Root>
  );
}

/** El tile elegido como lo pondrá el lápiz, y sus volteos y giros. */
function ChosenTile({ doc, ts, tile, real, square }: { doc: Doc; ts: TilesetMeta; tile: number; real: boolean; square: boolean }) {
  const k = useShortcuts();
  const canvas = useRef<HTMLCanvasElement>(null);
  const i = tileIndex(tile);
  const flags = flagsOf(tile);
  const sub = doc.meta.subdivision;
  const [fw, fh] = [ts.tile_w * sub, ts.tile_h * sub];
  // Volteado por la diagonal, el ancho y el alto se cambian (solo pasa en los cuadrados).
  const swap = (flags & TILE_FLIP_D) !== 0;
  const [w, h] = swap ? [fh, fw] : [fw, fh];
  const s = scaleFor(Math.max(w, h), PREVIEW, PREVIEW * 2);
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const img = i < ts.count ? tileImage(doc, ts.id, i) : null;
    if (!img) return;
    const out = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [sx, sy] = tileSource(flags, x, y, w, h);
        const a = (sy * img.width + sx) * 4;
        out.data.set(img.data.subarray(a, a + 4), (y * w + x) * 4);
      }
    }
    ctx.putImageData(out, 0, 0);
  }, [doc, ts.id, ts.count, i, flags, w, h]);
  const n = tileNumber(ts, i);
  const onlySquare = square ? undefined : "Solo con tiles cuadrados";
  return (
    <div className="flex items-center gap-2 border-t border-border pt-2">
      <div className="flex size-12 shrink-0 items-center justify-center rounded-xs bg-bg">
        <canvas
          ref={canvas}
          width={w}
          height={h}
          role="img"
          aria-label={n === null ? "El tile vacío" : `Tile ${n}, ${ORIENTATION.get(flags)?.toLowerCase() ?? "volteado"}`}
          className="ring-1 ring-border-input/50"
          style={{ width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)), imageRendering: "pixelated", background: swatchBackground("transparent", 6) }}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="truncate text-xs text-text-muted" aria-live="polite">
          <span className="text-text">{n === null ? "Vacío" : `Tile ${n}`}</span>
          {n !== null && ` · ${ORIENTATION.get(flags) ?? "Volteado"}`}
        </p>
        <div role="toolbar" aria-label="Voltear o girar el tile elegido" className="flex">
          <IconButton label="Voltear en horizontal" shortcut={k("tiles.flipH")} tooltipSide="top" disabled={!real} onClick={() => execute("tiles.flipH")}><FlipHorizontal2 size={14} /></IconButton>
          <IconButton label="Voltear en vertical" shortcut={k("tiles.flipV")} tooltipSide="top" disabled={!real} onClick={() => execute("tiles.flipV")}><FlipVertical2 size={14} /></IconButton>
          <IconButton label="Voltear por la diagonal" description={onlySquare} shortcut={k("tiles.flipD")} tooltipSide="top" disabled={!real || !square} onClick={() => execute("tiles.flipD")}><FlipDiagonal size={14} /></IconButton>
          <IconButton label="Girar a la izquierda" description={onlySquare} shortcut={k("tiles.rotateCCW")} tooltipSide="top" disabled={!real || !square} onClick={() => execute("tiles.rotateCCW")}><RotateCcwSquare size={14} /></IconButton>
          <IconButton label="Girar a la derecha" description={onlySquare} shortcut={k("tiles.rotateCW")} tooltipSide="top" disabled={!real || !square} onClick={() => execute("tiles.rotateCW")}><RotateCwSquare size={14} /></IconButton>
        </div>
      </div>
    </div>
  );
}

/** Lo que se hace con los tiles y el tileset. */
function TilesetMenu({ real }: { real: boolean }) {
  const [open, setOpen] = useState(false);
  const act = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const row = "w-full justify-start";
  return (
    <Popover
      title="Tileset"
      side="left"
      align="start"
      width="w-60"
      open={open}
      onOpenChange={setOpen}
      trigger={<IconButton label="Opciones del tileset" tooltipSide="left" hasMenu><Ellipsis size={14} /></IconButton>}
    >
      <div className="flex flex-col">
        <Button variant="ghost" className={row} onClick={act(addTile)}><Plus size={14} aria-hidden />Añadir tile</Button>
        <Button variant="ghost" className={row} disabled={!real} onClick={act(duplicateTile)}><Copy size={14} aria-hidden />Duplicar el tile elegido</Button>
        <Button variant="danger" className={row} disabled={!real} onClick={act(removeTile)}><Trash2 size={14} aria-hidden />Borrar el tile elegido</Button>
        <Button variant="ghost" className={row} onClick={act(() => execute("tiles.removeUnused"))}><ListX size={14} aria-hidden />Borrar los que no se usan</Button>
        <span aria-hidden className="mx-1 my-1 h-px bg-border" />
        <Button variant="ghost" className={row} onClick={act(() => execute("tiles.properties"))}><Settings2 size={14} aria-hidden />Propiedades del tileset…</Button>
        <p className="mt-1 px-1 text-xs text-text-muted">Al borrar un tile, sus celdas quedan vacías.</p>
      </div>
    </Popover>
  );
}
