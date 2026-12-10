/** Vista previa (S31): la animación en pequeño, en marcha, mientras se dibuja. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GripVertical, Pause, Play, X } from "lucide-react";
import { IconButton } from "../ui/button";
import { Select } from "../ui/controls";
import { framePixels } from "../engine/engine";
import { playOrder } from "../state/timeline";
import { useShortcuts } from "../commands/registry";
import { useApp, type Doc } from "../state/store";

/** Lado mayor del dibujo con «Ajustar», y máximo de lo que se ve (px). */
const FIT = 128;
const VIEW = { w: 320, h: 240 };
/** Paso de las flechas al moverla (px). */
const STEP = 16;

function scaleOf(zoom: number, w: number, h: number) {
  if (zoom) return zoom;
  const k = FIT / Math.max(w, h);
  return k >= 1 ? Math.floor(k) : k;
}

export function Preview({ doc }: { doc: Doc }) {
  const keys = useShortcuts();
  const preview = useApp((s) => s.preview);
  const playing = useApp((s) => s.previewPlaying);
  const checker = useApp((s) => s.checker);
  const panel = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [at, setAt] = useState(0);

  const m = doc.meta;
  const order = playOrder(doc);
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
    cv.getContext("2d")!.putImageData(new ImageData(framePixels(doc.engine, frame), m.width, m.height), 0, 0);
  });

  /** La distancia a la esquina de abajo a la derecha, sin salirse del hueco del lienzo. */
  const place = (x: number, y: number) => {
    const el = panel.current!;
    const area = el.parentElement!;
    const clamp = (v: number, max: number) => Math.round(Math.max(0, Math.min(max, v)));
    const to = { x: clamp(x, area.clientWidth - el.offsetWidth), y: clamp(y, area.clientHeight - el.offsetHeight) };
    const p = useApp.getState().preview;
    if (p.x !== to.x || p.y !== to.y) useApp.setState({ preview: { ...p, ...to } });
  };
  // Si la ventana o la propia vista previa cambian de tamaño, que no quede fuera.
  useLayoutEffect(() => {
    // En el frame siguiente: moverla dentro del aviso lo volvería a disparar.
    let raf = 0;
    const fit = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const p = useApp.getState().preview;
        if (panel.current) place(p.x, p.y);
      });
    };
    const ro = new ResizeObserver(fit);
    ro.observe(panel.current!);
    ro.observe(panel.current!.parentElement!);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const drag = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const grip = e.currentTarget;
    const from = { ...useApp.getState().preview, px: e.clientX, py: e.clientY };
    grip.setPointerCapture(e.pointerId);
    grip.onpointermove = (ev) => place(from.x - (ev.clientX - from.px), from.y - (ev.clientY - from.py));
    grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = grip.onpointerup = grip.onpointercancel = null; };
  };
  const nudge = (e: React.KeyboardEvent) => {
    const by = ({ ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[e.key];
    if (!by) return;
    // Si no, las flechas moverían la selección del dibujo.
    e.preventDefault();
    e.stopPropagation();
    place(preview.x + by[0] * STEP, preview.y + by[1] * STEP);
  };

  const [w, h] = [m.width / m.subdivision, m.height / m.subdivision];
  const k = scaleOf(preview.zoom, w, h);
  const [ca, cb] = checker.colors === "custom" ? [checker.a, checker.b]
    : checker.colors === "theme" ? ["var(--px-checker-a)", "var(--px-checker-b)"]
    : [`var(--px-checker-${checker.colors}-a)`, `var(--px-checker-${checker.colors}-b)`];

  return (
    <section
      ref={panel}
      aria-label="Vista previa"
      className="absolute z-20 flex flex-col rounded-md bg-surface-raised shadow-pop"
      style={{ right: preview.x, bottom: preview.y }}
    >
      <div className="flex h-8 items-center gap-0.5 px-1">
        <button
          type="button"
          aria-label="Mover la vista previa"
          title="Arrastra para moverla, o usa las flechas"
          onPointerDown={drag}
          onKeyDown={nudge}
          className="flex h-6 flex-1 cursor-grab touch-none items-center rounded-xs text-text-muted hover:bg-surface-hover hover:text-text active:cursor-grabbing"
        >
          <GripVertical size={14} />
        </button>
        <IconButton
          label={playing ? "Pausar la vista previa" : "Reproducir la vista previa"}
          shortcut={keys("view.previewPlay")}
          disabled={m.frames.length < 2}
          onClick={() => useApp.setState({ previewPlaying: !playing })}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </IconButton>
        <Select
          label="Tamaño de la vista previa"
          hideLabel
          size="sm"
          width="w-22"
          value={String(preview.zoom)}
          onChange={(v) => useApp.setState((s) => ({ preview: { ...s.preview, zoom: Number(v) } }))}
          options={[{ value: "0", label: "Ajustar" }, ...[1, 2, 3, 4, 6, 8].map((z) => ({ value: String(z), label: `${z}×` }))]}
        />
        <IconButton label="Cerrar la vista previa" shortcut={keys("view.preview")} onClick={() => useApp.setState((s) => ({ preview: { ...s.preview, open: false } }))}>
          <X size={14} />
        </IconButton>
      </div>
      <div className="mx-auto mb-1.5 overflow-auto" style={{ maxWidth: VIEW.w, maxHeight: VIEW.h }}>
        <canvas
          ref={canvas}
          role="img"
          aria-label={`Vista previa de ${doc.name}, frame ${frame + 1} de ${m.frames.length}`}
          className="block"
          style={{
            width: w * k, height: h * k, imageRendering: "pixelated",
            background: `repeating-conic-gradient(${ca} 0 25%, ${cb} 0 50%) 0 0 / 16px 16px`,
          }}
        />
      </div>
    </section>
  );
}
