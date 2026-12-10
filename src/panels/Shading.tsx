/** La rampa de la tinta de sombreado: qué colores son y cómo se cambian. */
import { ArrowLeft, ArrowRight, Contrast, TriangleAlert, X } from "lucide-react";
import { clsx } from "clsx";
import { Button, IconButton } from "../ui/button";
import { swatchBackground } from "../ui/color";
import { Popover } from "../ui/overlays";
import { chooseColors, chosenAt, rampName, rampOf, startShading } from "../state/shading";
import { useApp, type Doc } from "../state/store";

/** Los colores seguidos, en el orden en que avanzan. */
function Strip({ colors, className }: { colors: string[]; className: string }) {
  return (
    <span aria-hidden className={clsx("flex overflow-hidden rounded-xs ring-1 ring-border-input", className)}>
      {colors.map((c) => <span key={c} className="h-full min-w-0 flex-1" style={{ background: swatchBackground(c, 4) }} />)}
    </span>
  );
}

const HOW = "En la paleta, ⇧ clic elige un tramo y ⌘ clic, colores sueltos. Sin ninguno elegido, vale el grupo del color frontal.";

/** Dentro del menú de tinta: la rampa en uso y cómo cambiarla. */
export function RampPanel({ doc }: { doc: Doc }) {
  const fg = useApp((s) => s.fg);
  const r = rampOf(doc, fg);
  const ready = r.colors.length >= 2;
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-2.5">
      {ready ? (
        <>
          <p className="text-sm">{rampName(r)}</p>
          <Strip colors={r.colors} className="h-5 w-full" />
          <p aria-hidden className="flex justify-between text-xs text-text-muted">
            <span className="inline-flex items-center gap-1"><ArrowLeft size={12} />Clic derecho</span>
            <span className="inline-flex items-center gap-1">Clic<ArrowRight size={12} /></span>
          </p>
        </>
      ) : (
        <p className="flex items-start gap-1.5 text-sm">
          <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0 text-warning" />
          {r.from === "none" ? "Aún no hay rampa." : r.from === "group" ? `El grupo ${r.group} no llega a dos colores.` : "Con un color no basta: elige otro."}
        </p>
      )}
      <p className="text-xs text-text-muted">{HOW}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => chooseColors(doc, doc.meta.palette.map((_, i) => i))}>Toda la paleta</Button>
        {chosenAt(doc).length > 0 && <Button size="sm" variant="ghost" onClick={() => chooseColors(doc, [])}>Quitar los elegidos</Button>}
      </div>
    </div>
  );
}

/** En la barra de opciones: con qué rampa se está sombreando. */
export function RampChip({ doc }: { doc: Doc }) {
  const fg = useApp((s) => s.fg);
  const r = rampOf(doc, fg);
  const ready = r.colors.length >= 2;
  return (
    <Popover
      title="Rampa de sombreado"
      trigger={
        <button
          type="button"
          aria-label={`Rampa de sombreado: ${ready ? rampName(r) : "falta elegirla"}`}
          className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-sm px-1.5 text-sm whitespace-nowrap hover:bg-surface-hover"
        >
          {ready ? (
            <><Strip colors={r.colors} className="h-3.5 w-20" /><span className="max-w-32 truncate text-text-muted">{rampName(r)}</span></>
          ) : (
            <><TriangleAlert size={14} aria-hidden className="text-warning" />Elige la rampa</>
          )}
        </button>
      }
    >
      <RampPanel doc={doc} />
    </Popover>
  );
}

/** Sobre los colores de la paleta: los elegidos, o cómo elegirlos. */
export function RampRow({ doc }: { doc: Doc }) {
  const fg = useApp((s) => s.fg);
  const on = useApp((s) => s.ink === "shade");
  const r = rampOf(doc, fg);
  if (r.from === "chosen") {
    return (
      <div className="flex h-6 shrink-0 items-center gap-1 text-sm">
        <span className="min-w-0 flex-1 truncate">{rampName(r)}</span>
        {!on && <Button size="sm" variant="ghost" onClick={startShading}><Contrast size={13} aria-hidden />Sombrear</Button>}
        <IconButton label="Quitar los colores elegidos" tooltipSide="left" onClick={() => chooseColors(doc, [])}><X size={13} /></IconButton>
      </div>
    );
  }
  if (on && r.colors.length < 2) return <p className="shrink-0 text-xs text-text-muted">Para sombrear, elige la rampa: ⇧ clic, un tramo; ⌘ clic, colores sueltos.</p>;
  return null;
}
