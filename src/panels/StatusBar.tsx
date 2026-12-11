/** Barra de estado (S09): datos reales del documento y avisos breves (3 s). */
import { useEffect } from "react";
import { FlipHorizontal2, Minus, Plus } from "lucide-react";
import { useShortcuts } from "../commands/registry";
import { IconButton } from "../ui/button";
import { NumberField } from "../ui/controls";
import { Popover } from "../ui/overlays";
import { cellInfo } from "./tileOverlay";
import { activeTileset } from "../state/tiles";
import { flipView, run, useApp, zoomStep, ZOOM_STEPS, type Doc } from "../state/store";

export function StatusBar({ doc }: { doc: Doc }) {
  const k = useShortcuts();
  const hover = useApp((s) => s.hover);
  const status = useApp((s) => s.status);
  const unit = useApp((s) => s.unit);
  const m = doc.meta;
  const sub = m.subdivision;
  const duration = m.frames[doc.frame]?.duration_ms ?? 100;

  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => useApp.setState({ status: null }), 3000);
    return () => clearTimeout(t);
  }, [status]);

  const pos = hover
    ? `${Math.floor(hover.x / sub)}, ${Math.floor(hover.y / sub)}` + (sub > 1 && unit === "subpixel" ? ` · sub-píxel ${hover.x % sub}, ${hover.y % sub}` : "")
    : "Fuera del lienzo";

  // Capa de tiles: la celda y el tile bajo el puntero.
  const cell = hover && activeTileset(doc) ? cellInfo(doc, hover) : null;
  const tileText = cell && `Celda ${cell.col}, ${cell.row} · ${cell.tile === null ? "tile vacío" : `tile ${cell.tile}`}${cell.flips.length ? ` (volteado ${cell.flips.join(" + ")})` : ""}`;

  return (
    <div role="group" aria-label="Estado" className="flex h-6 shrink-0 items-center gap-4 border-t border-border bg-surface px-3 text-xs text-text-muted">
      <span className="w-44 truncate tabular-nums">{pos}</span>
      {tileText && <span className="truncate tabular-nums">{tileText}</span>}
      <span className="tabular-nums">{m.width / sub}×{m.height / sub} píxeles{sub > 1 && ` · ${sub}×${sub} sub-píxeles`}{m.color_mode !== "rgba" && ` · ${m.color_mode === "indexed" ? "indexado" : "escala de grises"}`}</span>
      <span className="flex items-center tabular-nums">
        Frame {doc.frame + 1} de {m.frames.length} ·
        <Popover title="Duración del frame" side="top" trigger={<button type="button" className="ml-1 h-5 rounded-xs px-1 text-text hover:bg-surface-hover" aria-label={`Duración del frame: ${duration} ms. Cambiar`}>{duration} ms</button>}>
          <NumberField label="Duración" value={duration} min={1} max={65535} unit="ms" onChange={(v) => run((d) => d.engine.frame_set_duration(d.frame, v))} />
        </Popover>
      </span>
      <span className="flex-1 truncate text-text" role="status">{status}</span>
      <IconButton label="Vista en espejo" shortcut={k("view.flip")} description="Da la vuelta a la vista para revisar el dibujo, sin cambiarlo" tooltipSide="top" toggle active={!!doc.flipped} onClick={flipView}><FlipHorizontal2 size={13} /></IconButton>
      <IconButton label="Alejar" shortcut={k("view.zoomOut")} tooltipSide="top" onClick={() => zoomStep(-1)} disabled={doc.zoom <= ZOOM_STEPS[0]}><Minus size={12} /></IconButton>
      <span className="w-12 text-center text-text tabular-nums" aria-label={`Zoom ${doc.zoom * 100} %, relativo al píxel`}>{doc.zoom * 100} %</span>
      <IconButton label="Acercar" shortcut={k("view.zoomIn")} tooltipSide="top" onClick={() => zoomStep(1)} disabled={doc.zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}><Plus size={12} /></IconButton>
    </div>
  );
}
