/** El panel derecho: su borde izquierdo se arrastra para ensancharlo o estrecharlo. */
import type { ReactNode } from "react";
import { PANEL, PANEL_ROOM, panelWidth, setPanelWidth, useMostPanel } from "../state/sidePanel";
import { useApp } from "../state/store";
import { follow } from "./Preview";

/** Paso de las flechas (px). */
const STEP = 16;

export function SidePanel({ children }: { children: ReactNode }) {
  const chosen = useApp((s) => s.panelWidth);
  const most = useMostPanel();
  const width = panelWidth(chosen, most);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const to = { ArrowLeft: width + STEP, ArrowRight: width - STEP, Home: PANEL.min, End: most, ArrowUp: width, ArrowDown: width }[e.key];
    if (to === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    // Si no se paran aquí, moverían la selección o cambiarían de frame.
    e.preventDefault();
    e.stopPropagation();
    if (to !== width) setPanelWidth(to);
  };

  return (
    // El tope va también en CSS: al encoger la ventana, cede en el mismo frame.
    <div id="side-panel" className="relative flex shrink-0 flex-col" style={{ width, maxWidth: `calc(100% - ${PANEL_ROOM}px)` }}>
      <div
        role="separator"
        tabIndex={0}
        aria-label="Ancho del panel derecho"
        aria-controls="side-panel"
        aria-orientation="vertical"
        aria-valuemin={PANEL.min}
        aria-valuemax={most}
        aria-valuenow={width}
        title="Arrastra para cambiar el ancho, o usa las flechas. Doble clic: el de siempre"
        onPointerDown={(e) => follow(e, (dx) => setPanelWidth(width - dx))}
        // Con el ratón no se lleva el foco: las flechas siguen moviendo lo seleccionado.
        onMouseDown={(e) => e.preventDefault()}
        onDoubleClick={() => setPanelWidth(PANEL.normal)}
        onKeyDown={onKeyDown}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-ew-resize touch-none hover:bg-surface-hover active:bg-surface-selected"
      />
      {children}
    </div>
  );
}
