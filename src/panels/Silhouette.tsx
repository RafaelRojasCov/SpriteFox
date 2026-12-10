/** Silueta: sobre el lienzo mientras está encendida, para saber que lo está, elegir de qué y quitarla. */
import { X } from "lucide-react";
import { useShortcuts } from "../commands/registry";
import { IconButton } from "../ui/button";
import { Segmented } from "../ui/controls";
import { useApp } from "../state/store";

export function SilhouetteBar() {
  const k = useShortcuts();
  const on = useApp((s) => s.silhouette);
  const layer = useApp((s) => s.silhouetteLayer);
  if (!on) return null;
  return (
    <div role="group" aria-label="Silueta" className="absolute top-2 left-1/2 z-10 flex h-8 -translate-x-1/2 items-center gap-2 rounded-md bg-surface-raised pr-1 pl-2.5 whitespace-nowrap shadow-pop">
      <span className="text-sm text-text-muted">Silueta</span>
      <Segmented
        size="sm"
        label="De qué es la silueta"
        value={layer ? "layer" : "all"}
        onChange={(v) => useApp.setState({ silhouetteLayer: v === "layer" })}
        items={[{ value: "all", label: "Todo el dibujo" }, { value: "layer", label: "Solo la capa" }]}
      />
      <IconButton label="Quitar la silueta" shortcut={k("view.silhouette")} tooltipSide="bottom" onClick={() => useApp.setState({ silhouette: false })}>
        <X size={14} />
      </IconButton>
    </div>
  );
}
