/**
 * Vista previa (S31): el sprite en pequeño, como se vería de lejos, mientras se
 * dibuja. Flota sobre el lienzo o va anclada bajo la paleta; se agranda, se
 * acerca y se aleja, reproduce la animación y puede verse en silueta.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GripVertical, Minus, PanelRight, Pause, PictureInPicture2, Play, Plus, X } from "lucide-react";
import { clsx } from "clsx";
import { IconButton } from "../ui/button";
import { Select } from "../ui/controls";
import { Silhouette } from "../ui/icons";
import { framePixels, shownSize, silhouettePixels } from "../engine/engine";
import { playOrder } from "../state/timeline";
import { useShortcuts } from "../commands/registry";
import { PREVIEW_ZOOMS, previewFit, previewZoom, setPreview } from "../state/preview";
import { useApp, type Doc } from "../state/store";

/** Lo mínimo que mide: que quepan los botones y se vea algo (px). */
const MIN = { w: 160, h: 72 };
/** Anclada, lo que se le deja a los colores (px). */
const COLORS = 240;
/** Paso de las flechas al moverla o cambiar su tamaño (px). */
const STEP = 16;

const clamp = (v: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, v)));
const arrow = (key: string) => ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[key];
/** «4×», «0,5×». */
const times = (k: number) => `${String(k).replace(".", ",")}×`;

/** Sigue el puntero hasta que se suelta. */
export function follow(e: React.PointerEvent<HTMLElement>, move: (dx: number, dy: number) => void) {
  if (e.button !== 0) return;
  const el = e.currentTarget;
  const [x, y] = [e.clientX, e.clientY];
  el.setPointerCapture(e.pointerId);
  el.onpointermove = (ev) => move(ev.clientX - x, ev.clientY - y);
  el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; };
}

export function Preview({ doc }: { doc: Doc }) {
  const keys = useShortcuts();
  const preview = useApp((s) => s.preview);
  const playing = useApp((s) => s.previewPlaying);
  const { docked } = preview;
  const panel = useRef<HTMLElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  /** El asa va en la esquina que mira al centro del lienzo: hacia allí hay sitio. */
  const [corner, setCorner] = useState<{ x: -1 | 1; y: -1 | 1 }>({ x: -1, y: -1 });

  const m = doc.meta;
  const order = playOrder(doc);

  /* ───────────── Sitio y tamaño ───────────── */

  /** La cabecera y el zoom: lo que no es dibujo. */
  const chrome = () => panel.current!.offsetHeight - view.current!.offsetHeight;
  const area = () => panel.current!.parentElement!;

  /** Que no se salga del hueco del lienzo, ni tape los colores si está anclada. */
  const settle = () => {
    const p = useApp.getState().preview;
    if (p.docked) {
      setPreview({ dockH: clamp(p.dockH, MIN.h, Math.max(MIN.h, area().clientHeight - COLORS - chrome())) });
      return;
    }
    const [aw, ah] = [area().clientWidth, area().clientHeight];
    const w = clamp(p.w, MIN.w, Math.max(MIN.w, aw));
    const h = clamp(p.h, MIN.h, Math.max(MIN.h, ah - chrome()));
    const x = clamp(p.x, 0, Math.max(0, aw - w));
    const y = clamp(p.y, 0, Math.max(0, ah - h - chrome()));
    setPreview({ x, y, w, h });
    // Mientras se usa, el asa no cambia de esquina: las flechas pasarían a hacer lo contrario.
    if (document.activeElement === handle.current) return;
    const to = { x: x + w / 2 < aw / 2 ? -1 : 1, y: y + (h + chrome()) / 2 < ah / 2 ? -1 : 1 } as const;
    setCorner((c) => (c.x === to.x && c.y === to.y ? c : to));
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;

  // Si la ventana o la propia vista previa cambian de tamaño, que no quede fuera.
  useLayoutEffect(() => {
    // En el frame siguiente: moverla dentro del aviso lo volvería a disparar.
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => panel.current && settleRef.current());
    });
    ro.observe(panel.current!);
    ro.observe(area());
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [docked]);

  const moveTo = (x: number, y: number) => {
    setPreview({ x, y });
    settle();
  };
  /** Cambia el tamaño tirando de un lado: -1, el izquierdo o el de arriba; 1, el otro; 0, ninguno. */
  const resize = (from: typeof preview, hx: number, hy: number, dx: number, dy: number) => {
    const [aw, ah] = [area().clientWidth, area().clientHeight - chrome()];
    // Se mide desde la esquina de abajo a la derecha: tirar de esos lados también la mueve.
    const w = clamp(from.w + hx * dx, MIN.w, Math.max(MIN.w, hx < 0 ? aw - from.x : from.w + from.x));
    const h = clamp(from.h + hy * dy, MIN.h, Math.max(MIN.h, hy < 0 ? ah - from.y : from.h + from.y));
    setPreview({ w, h, x: hx > 0 ? from.x - (w - from.w) : from.x, y: hy > 0 ? from.y - (h - from.h) : from.y });
  };
  const pull = (hx: number, hy: number) => (e: React.PointerEvent<HTMLElement>) => {
    const from = useApp.getState().preview;
    follow(e, (dx, dy) => resize(from, hx, hy, dx, dy));
  };
  const dockTo = (h: number) => {
    setPreview({ dockH: h });
    settle();
  };
  /** Con las flechas; si no se paran, moverían la selección del dibujo. */
  const onArrows = (act: (dx: number, dy: number) => void) => (e: React.KeyboardEvent) => {
    const by = arrow(e.key);
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    act(by[0] * STEP, by[1] * STEP);
  };

  const [cx, cy] = [corner.x < 0 ? "left-0" : "right-0", corner.y < 0 ? "top-0" : "bottom-0"];

  return (
    <section
      ref={panel}
      aria-label="Vista previa"
      className={clsx("flex shrink-0 flex-col", docked ? "relative border-t border-l border-border bg-surface" : "absolute z-20 rounded-md bg-surface-raised shadow-pop")}
      style={docked ? undefined : { right: preview.x, bottom: preview.y, width: preview.w }}
    >
      <div className="flex h-8 shrink-0 items-center gap-0.5 px-1">
        {docked ? <h2 className="flex-1 pl-1 text-sm text-text">Vista previa</h2> : (
          <button
            type="button"
            aria-label="Mover la vista previa"
            title="Arrastra para moverla, o usa las flechas"
            onPointerDown={(e) => {
              const from = useApp.getState().preview;
              follow(e, (dx, dy) => moveTo(from.x - dx, from.y - dy));
            }}
            onKeyDown={onArrows((dx, dy) => moveTo(preview.x - dx, preview.y - dy))}
            className="flex h-6 flex-1 cursor-grab touch-none items-center rounded-xs pl-1 text-text-muted hover:bg-surface-hover hover:text-text active:cursor-grabbing"
          >
            <GripVertical size={14} />
          </button>
        )}
        <IconButton
          label={playing ? "Pausar la vista previa" : "Reproducir la vista previa"}
          shortcut={keys("view.previewPlay")}
          disabled={m.frames.length < 2}
          tooltipSide="top"
          onClick={() => useApp.setState({ previewPlaying: !playing })}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </IconButton>
        <IconButton label="Vista previa en silueta" description="Solo aquí: en el lienzo sigues viendo los colores" tooltipSide="top" toggle active={preview.silhouette} onClick={() => setPreview({ silhouette: !preview.silhouette })}>
          <Silhouette size={14} />
        </IconButton>
        <IconButton label={docked ? "Soltar la vista previa" : "Anclar la vista previa"} description={docked ? "Que flote sobre el lienzo" : "Fijarla a la derecha, bajo la paleta"} tooltipSide="top" onClick={() => setPreview({ docked: !docked })}>
          {docked ? <PictureInPicture2 size={14} /> : <PanelRight size={14} />}
        </IconButton>
        <IconButton label="Cerrar la vista previa" shortcut={keys("view.preview")} tooltipSide="top" onClick={() => setPreview({ open: false })}>
          <X size={14} />
        </IconButton>
      </div>

      <Picture doc={doc} order={order} playing={playing} view={view} height={docked ? preview.dockH : preview.h} />

      {/* Anclada, sigue la barra de reproducción: la misma altura y la misma línea. */}
      <div data-preview-zoom className={clsx("flex shrink-0 items-center justify-center gap-0.5", docked ? "h-9 border-t border-border" : "h-8")}>
        <IconButton label="Alejar la vista previa" tooltipSide="top" disabled={preview.scale === PREVIEW_ZOOMS[0]} onClick={() => previewZoom(-1)}><Minus size={14} /></IconButton>
        <Select
          label="Zoom de la vista previa"
          hideLabel
          size="sm"
          width="w-22"
          value={String(preview.scale)}
          onChange={(v) => setPreview({ scale: Number(v) })}
          options={[{ value: "0", label: "Ajustar" }, ...PREVIEW_ZOOMS.map((z) => ({ value: String(z), label: times(z) }))]}
        />
        <IconButton label="Acercar la vista previa" tooltipSide="top" disabled={preview.scale === PREVIEW_ZOOMS[PREVIEW_ZOOMS.length - 1]} onClick={() => previewZoom(1)}><Plus size={14} /></IconButton>
      </div>

      {docked ? (
        <div
          role="separator"
          tabIndex={0}
          aria-label="Alto de la vista previa"
          aria-orientation="horizontal"
          aria-valuemin={MIN.h}
          aria-valuenow={preview.dockH}
          title="Arrastra para cambiar el alto, o usa las flechas"
          onPointerDown={(e) => {
            const from = preview.dockH;
            follow(e, (_, dy) => dockTo(from - dy));
          }}
          onKeyDown={onArrows((_, dy) => dockTo(preview.dockH - dy))}
          className="absolute inset-x-0 -top-1 h-2 cursor-ns-resize touch-none hover:bg-surface-hover"
        />
      ) : (
        <>
          {/* Los cuatro lados y las cuatro esquinas; el asa visible, para el teclado y para que se sepa. */}
          {[-1, 1].map((s) => <div key={`x${s}`} aria-hidden onPointerDown={pull(s, 0)} className={clsx("absolute inset-y-2 w-1.5 cursor-ew-resize touch-none", s < 0 ? "-left-0.5" : "-right-0.5")} />)}
          {[-1, 1].map((s) => <div key={`y${s}`} aria-hidden onPointerDown={pull(0, s)} className={clsx("absolute inset-x-2 h-1.5 cursor-ns-resize touch-none", s < 0 ? "-top-0.5" : "-bottom-0.5")} />)}
          {[-1, 1].flatMap((sx) => [-1, 1].map((sy) => (
            <div key={`${sx}${sy}`} aria-hidden onPointerDown={pull(sx, sy)} className={clsx("absolute size-3 touch-none", sx < 0 ? "-left-0.5" : "-right-0.5", sy < 0 ? "-top-0.5" : "-bottom-0.5", sx === sy ? "cursor-nwse-resize" : "cursor-nesw-resize")} />
          )))}
          <button
            ref={handle}
            type="button"
            aria-label="Cambiar el tamaño de la vista previa"
            title="Arrastra para cambiar el tamaño, o usa las flechas"
            onPointerDown={pull(corner.x, corner.y)}
            onKeyDown={onArrows((dx, dy) => resize(preview, corner.x, corner.y, dx, dy))}
            className={clsx("absolute size-3 touch-none text-text-muted hover:text-text", cx, cy, corner.x === corner.y ? "cursor-nwse-resize" : "cursor-nesw-resize")}
          >
            <svg aria-hidden viewBox="0 0 12 12" className="size-3" style={{ transform: `scale(${-corner.x}, ${-corner.y})` }}>
              <path d="M2 10V4a2 2 0 0 1 2-2h6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </>
      )}
    </section>
  );
}

/** El dibujo: el frame que toca, a su zoom, con desplazamiento si no cabe. */
function Picture({ doc, order, playing, view, height }: { doc: Doc; order: number[]; playing: boolean; view: React.RefObject<HTMLDivElement | null>; height: number }) {
  const { scale, silhouette } = useApp((s) => s.preview);
  const checker = useApp((s) => s.checker);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [at, setAt] = useState(0);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const m = doc.meta;
  const moving = playing && order.length > 1;
  const frame = moving ? order[at % order.length] : doc.frame;

  useEffect(() => {
    if (!moving) return;
    const t = setTimeout(() => setAt((i) => (i + 1) % order.length), m.frames[frame]?.duration_ms ?? 100);
    return () => clearTimeout(t);
  }, [moving, at, frame, order.length, m.frames]);

  // Sin lista de dependencias: mientras se reproduce también se ve el trazo a medias.
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || frame >= m.frames.length) return;
    if (cv.width !== m.width || cv.height !== m.height) {
      cv.width = m.width;
      cv.height = m.height;
    }
    const px = silhouette ? silhouettePixels(doc.engine, frame) : framePixels(doc.engine, frame);
    cv.getContext("2d")!.putImageData(new ImageData(px, m.width, m.height), 0, 0);
  });

  useLayoutEffect(() => {
    const el = view.current!;
    const read = () => setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view]);

  const [w, h] = shownSize(m);
  const k = scale || previewFit(w, h, box.w, box.h);
  useEffect(() => previewZoom.shown(k), [k]);

  /* Al acercar o alejar, lo del centro sigue en el centro. */
  const center = useRef({ x: 0.5, y: 0.5 });
  useLayoutEffect(() => {
    const el = view.current!;
    el.scrollLeft = center.current.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = center.current.y * el.scrollHeight - el.clientHeight / 2;
  }, [k, w, h, box, view]);
  const onScroll = () => {
    const el = view.current!;
    center.current = { x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight };
  };

  // Pellizcar, o ⌘ y la rueda. A mano: React no deja parar el zoom de la página.
  useEffect(() => {
    const el = view.current!;
    let acc = 0;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && !useApp.getState().wheelZooms) return;
      e.preventDefault();
      // Un pellizco manda muchos avisos pequeños; la rueda, pocos y grandes.
      acc += e.deltaY * (e.ctrlKey ? 4 : 1);
      if (Math.abs(acc) < 40) return;
      previewZoom(acc < 0 ? 1 : -1);
      acc = 0;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [view]);

  const over = w * k > box.w || h * k > box.h;
  const [ca, cb] = checker.colors === "custom" ? [checker.a, checker.b]
    : checker.colors === "theme" ? ["var(--px-checker-a)", "var(--px-checker-b)"]
    : [`var(--px-checker-${checker.colors}-a)`, `var(--px-checker-${checker.colors}-b)`];
  // Más pequeño que un punto de pantalla, suavizado: sin eso se perderían píxeles enteros.
  const tiny = (k / m.subdivision) * (window.devicePixelRatio || 1) < 1;

  return (
    <div
      ref={view}
      role="group"
      aria-label="Dibujo de la vista previa"
      tabIndex={over ? 0 : -1}
      onScroll={onScroll}
      onKeyDown={(e) => {
        // Las flechas la desplazan; no mueven la selección del dibujo.
        if (arrow(e.key)) e.stopPropagation();
      }}
      onPointerDown={(e) => {
        const el = view.current!;
        const [l, t] = [el.scrollLeft, el.scrollTop];
        follow(e, (dx, dy) => el.scrollTo(l - dx, t - dy));
      }}
      className={clsx("shrink-0 touch-none overflow-auto bg-canvas-backdrop focus-visible:-outline-offset-2", over && "cursor-grab active:cursor-grabbing")}
      style={{ height }}
    >
      <div className="grid min-h-full w-max min-w-full place-items-center">
        <canvas
          ref={canvas}
          role="img"
          aria-label={`Vista previa de ${doc.name}, frame ${frame + 1} de ${m.frames.length}${silhouette ? ", en silueta" : ""}`}
          className="block"
          style={{
            width: w * k, height: h * k, imageRendering: tiny ? "auto" : "pixelated",
            background: silhouette ? "var(--px-checker-light-b)" : `repeating-conic-gradient(${ca} 0 25%, ${cb} 0 50%) 0 0 / 16px 16px`,
          }}
        />
      </div>
    </div>
  );
}
