/**
 * Primeros pasos: tres tarjetas la primera vez que se abre un sprite. No tapan
 * ni bloquean nada: se puede dibujar con la guía a la vista.
 */
import { useEffect, useLayoutEffect, useState } from "react";
import { X } from "lucide-react";
import { Button, IconButton } from "../ui/button";
import { useShortcuts } from "../commands/registry";
import { useApp } from "../state/store";

const stepsWith = (k: (id: string) => string) => [
  {
    title: "Dibuja",
    text: `Elige una herramienta aquí y un color a la derecha, y arrastra sobre el lienzo. ${[k("tool.pencil") && `${k("tool.pencil")} es el lápiz`, k("tool.eraser") && `${k("tool.eraser")} el borrador`].filter(Boolean).join(", ")}${k("tool.pencil") || k("tool.eraser") ? " y " : ""}${k("edit.undo") || "Edición › Deshacer"} deshace.`,
    target: "nav[aria-label=Herramientas]",
    at: "top-28 left-16",
  },
  {
    title: "Anima",
    text: `Abajo, cada fila es una capa y cada columna, un frame. ${k("frame.new") || "El botón +"} añade un frame y ${k("frame.play") || "el botón ▷, justo encima,"} reproduce la animación.`,
    target: "[data-guide=timeline]",
    at: "left-16",
    // Encima de la barra de reproducción, que no la tape.
    above: "[data-guide=playback]",
  },
  {
    title: "Encuentra lo demás",
    text: `Pulsa ${k("view.palette") || "⌃Espacio"} y escribe qué quieres hacer, en español o en inglés. Lo hace por ti y te dice dónde está.`,
    target: null,
    at: "top-28 left-1/2 -translate-x-1/2",
  },
];

const finish = () => useApp.setState({ guide: null, guideSeen: true });

export function Guide() {
  const steps = stepsWith(useShortcuts());
  const step = useApp((s) => s.guide);
  const seen = useApp((s) => s.guideSeen);
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [bottom, setBottom] = useState<number>();
  const target = step === null ? null : steps[step].target;
  const above = step === null ? undefined : steps[step].above;
  // Con miniaturas grandes la timeline es más alta: se vuelve a medir.
  const cells = useApp((s) => s.cells);

  useEffect(() => {
    if (!seen && useApp.getState().guide === null) useApp.setState({ guide: 0 });
  }, [seen]);

  useLayoutEffect(() => {
    const measure = () => {
      const r = target && document.querySelector(target)?.getBoundingClientRect();
      setBox(r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null);
      const over = above && document.querySelector(above)?.getBoundingClientRect();
      setBottom(over ? window.innerHeight - over.top + 20 : undefined);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [target, above, cells]);

  if (step === null) return null;
  const s = steps[step];
  const last = step === steps.length - 1;
  return (
    <>
      {box && <div aria-hidden className="pointer-events-none fixed z-30 rounded-sm ring-2 ring-focus ring-inset" style={box} />}
      <section aria-label="Primeros pasos" className={`fixed z-30 w-72 rounded-md bg-surface-raised p-3 shadow-pop ${s.at}`} style={{ bottom }}>
        <div aria-live="polite">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-lg">{s.title}</h2>
            <IconButton label="Cerrar la guía" tooltipSide="left" onClick={finish}><X size={14} /></IconButton>
          </div>
          <p className="mt-1 text-base text-text-muted">{s.text}</p>
        </div>
        <div className="mt-3 flex items-center justify-between">
          <span className="text-xs text-text-muted tabular-nums">Paso {step + 1} de {steps.length}</span>
          <span className="flex gap-2">
            {step > 0 && <Button size="sm" variant="ghost" onClick={() => useApp.setState({ guide: step - 1 })}>Atrás</Button>}
            {last ? (
              <Button size="sm" variant="primary" onClick={() => { finish(); useApp.setState({ palette: true }); }}>Probar la búsqueda</Button>
            ) : (
              <Button size="sm" variant="primary" onClick={() => useApp.setState({ guide: step + 1 })}>Siguiente</Button>
            )}
          </span>
        </div>
      </section>
    </>
  );
}
