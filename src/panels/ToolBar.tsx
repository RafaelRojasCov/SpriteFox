/** Barra de herramientas (S05): una parada de Tab, ↑ ↓ entre herramientas. Con poco alto, dos columnas. */
import { Bone, Circle, Eraser, Hand, Lasso, Lightbulb, Move, PaintBucket, Pencil, Pentagon, Pipette, Slash, Spline, Square, SquareDashed, WandSparkles, ZoomIn } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { IconButton } from "../ui/button";
import { Contour, Gradient } from "../ui/icons";
import { roving } from "../ui/roving";
import { useShortcuts } from "../commands/registry";
import { useApp, type ToolId } from "../state/store";

const tools: { id: ToolId; label: string; icon: ReactNode; description?: string; gap?: boolean }[] = [
  { id: "pencil", label: "Lápiz", icon: <Pencil size={18} /> },
  { id: "eraser", label: "Borrador", icon: <Eraser size={18} /> },
  { id: "pipette", label: "Cuentagotas", icon: <Pipette size={18} />, description: "Toma un color del lienzo. También: mantén ⌥ con el lápiz" },
  { id: "bucket", label: "Bote de pintura", icon: <PaintBucket size={18} />, description: "Rellena el área del mismo color" },
  { id: "gradient", label: "Degradado", icon: <Gradient size={18} />, description: "Arrastra del color frontal al de fondo. Con ⇧, en ángulos de 45°" },
  { id: "light", label: "Luz", icon: <Lightbulb size={18} />, description: "Un foco que se arrastra por el lienzo: aclara lo dibujado sin tocarlo hasta aplicar" },
  { id: "line", label: "Línea", icon: <Slash size={18} />, description: "Arrastra. Con ⇧, en ángulos de 45°", gap: true },
  { id: "curve", label: "Curva", icon: <Spline size={18} />, description: "Arrastra del inicio al final; mueve el ratón para doblarla y haz clic" },
  { id: "rectangle", label: "Rectángulo", icon: <Square size={18} />, description: "Arrastra. Con ⇧, un cuadrado" },
  { id: "ellipse", label: "Elipse", icon: <Circle size={18} />, description: "Arrastra. Con ⇧, un círculo" },
  { id: "contour", label: "Contorno", icon: <Contour size={18} />, description: "Dibuja a mano una forma; al soltar se cierra" },
  { id: "polygon", label: "Polígono", icon: <Pentagon size={18} />, description: "Clic en cada esquina; doble clic o ↩ lo cierra. Con ⇧, en ángulos de 45°" },
  { id: "marquee", label: "Selección rectangular", icon: <SquareDashed size={18} />, description: "Arrastra para seleccionar. Dentro, mueve lo seleccionado; las manijas escalan y giran", gap: true },
  { id: "lasso", label: "Lazo", icon: <Lasso size={18} />, description: "Rodea a mano lo que quieras seleccionar" },
  { id: "wand", label: "Varita mágica", icon: <WandSparkles size={18} />, description: "Selecciona los píxeles del mismo color" },
  { id: "move", label: "Mover", icon: <Move size={18} />, description: "Mueve lo seleccionado o, sin selección, la capa en este frame" },
  { id: "bones", label: "Huesos", icon: <Bone size={18} />, description: "Posa el esqueleto: arrastra una pieza para girarla desde su articulación; con ⌥, muévela" },
  { id: "hand", label: "Mano", icon: <Hand size={18} />, description: "Desplaza la vista. También: mantén Espacio" },
  { id: "zoom", label: "Zoom", icon: <ZoomIn size={18} />, description: "Clic acerca, ⌥clic aleja" },
];

/** Alto de la barra en una columna: botones de 32, separadores de 9 y 12 de margen. */
const FULL = tools.length * 32 + tools.filter((t) => t.gap).length * 9 + 12;

export function ToolBar() {
  const tool = useApp((s) => s.tool);
  const k = useShortcuts();
  const nav = useRef<HTMLElement>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = nav.current!;
    const ro = new ResizeObserver(() => setWide(el.clientHeight < FULL));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <nav
      ref={nav}
      aria-label="Herramientas"
      className={clsx("grid min-h-0 shrink-0 content-start justify-center overflow-y-auto bg-surface py-1.5", wide ? "w-20 grid-cols-[auto_auto]" : "w-11 grid-cols-[auto]")}
      onKeyDown={(e) => roving(e, "vertical")}
    >
      {tools.map((t) => (
        <div key={t.id} className="contents">
          {t.gap && <div aria-hidden className="col-span-full my-1 h-px w-6 justify-self-center bg-border" />}
          <IconButton
            label={t.label}
            shortcut={k(`tool.${t.id}`)}
            description={t.description}
            size="tool"
            active={tool === t.id}
            aria-current={tool === t.id || undefined}
            data-roving
            tabIndex={tool === t.id ? 0 : -1}
            onClick={() => useApp.setState({ tool: t.id })}
          >
            {t.icon}
          </IconButton>
        </div>
      ))}
    </nav>
  );
}
