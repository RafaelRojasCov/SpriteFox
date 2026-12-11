/** Barra de reproducción (F63): al pie del lienzo y encima de la línea de tiempo. */
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useShortcuts } from "../commands/registry";
import { setFrame, useApp, type Doc } from "../state/store";
import { IconButton } from "../ui/button";

export function Playback({ doc }: { doc: Doc }) {
  const k = useShortcuts();
  const playing = useApp((s) => s.playing);
  const n = doc.meta.frames.length;
  return (
    <div role="group" aria-label="Reproducción" data-guide="playback" className="flex h-9 shrink-0 items-center gap-0.5 border-t border-l border-border bg-surface px-2">
      <IconButton label="Primer frame" shortcut={k("frame.first")} tooltipSide="top" onClick={() => setFrame(0)}><ChevronFirst size={14} /></IconButton>
      <IconButton label="Frame anterior" shortcut={k("frame.prev")} tooltipSide="top" onClick={() => setFrame(doc.frame - 1)}><ChevronLeft size={14} /></IconButton>
      <IconButton label={playing ? "Detener" : "Reproducir"} shortcut={k("frame.play")} tooltipSide="top" toggle active={playing} disabled={n < 2} onClick={() => useApp.setState({ playing: !playing })}>
        {playing ? <Pause size={14} /> : <Play size={14} />}
      </IconButton>
      <IconButton label="Frame siguiente" shortcut={k("frame.next")} tooltipSide="top" onClick={() => setFrame(doc.frame + 1)}><ChevronRight size={14} /></IconButton>
      <IconButton label="Último frame" shortcut={k("frame.last")} tooltipSide="top" onClick={() => setFrame(n - 1)}><ChevronLast size={14} /></IconButton>
    </div>
  );
}
