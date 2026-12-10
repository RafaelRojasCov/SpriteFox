/** Presión del lápiz de una tableta: qué cambia y desde qué mínimo (barra de contexto). */
import { PenLine } from "lucide-react";
import { usePen } from "../state/pen";
import { useApp, type Doc } from "../state/store";
import { IconButton } from "../ui/button";
import { NumberField, Switch } from "../ui/controls";
import { Popover } from "../ui/overlays";

export function PenPopover({ doc, unit }: { doc: Doc; unit: string }) {
  const pen = useApp((s) => s.pressure);
  const size = useApp((s) => s.brushSize);
  const opacity = useApp((s) => s.toolOpacity);
  const drawn = useApp((s) => !!s.brushImage);
  const range = usePen((s) => s.range);
  const set = (p: Partial<typeof pen>) => useApp.setState((s) => ({ pressure: { ...s.pressure, ...p } }));
  const on = pen.size || pen.opacity;
  const what = [pen.size && "tamaño", pen.opacity && "opacidad"].filter(Boolean).join(" y ");
  const pct = (p: number) => `${Math.round(p * 100)} %`;

  // Por qué no se nota, si no se va a notar.
  const sizeHint = drawn
    ? "Un pincel con dibujo no cambia de tamaño"
    : pen.size && size <= pen.minSize
      ? "Para notarlo, elige un pincel mayor que el mínimo"
      : "Más grueso cuanto más aprietas, hasta el tamaño del pincel";
  const opacityHint = doc.meta.color_mode === "indexed"
    ? "Un sprite indexado no tiene transparencias: aquí no cambia"
    : pen.opacity && Math.round((opacity / 255) * 100) <= pen.minOpacity
      ? "Para notarlo, elige una opacidad mayor que la mínima"
      : "Más opaco cuanto más aprietas, hasta la opacidad elegida";

  return (
    <Popover
      title="Presión del lápiz"
      trigger={<IconButton label={`Presión del lápiz: ${what || "apagada"}`} description="Para tabletas gráficas" tooltipSide="bottom" active={on} toggle><PenLine size={15} /></IconButton>}
    >
      <div className="flex flex-col gap-3">
        <Switch label="Tamaño" description={sizeHint} checked={pen.size} onChange={(v) => set({ size: v })} />
        {pen.size && <NumberField label="Tamaño mínimo" value={pen.minSize} min={1} max={64} unit={unit === "pixel" ? "px" : "sub"} size="sm" onChange={(v) => set({ minSize: v })} />}
        <div className="h-px bg-border" />
        <Switch label="Opacidad" description={opacityHint} checked={pen.opacity} onChange={(v) => set({ opacity: v })} />
        {pen.opacity && <NumberField label="Opacidad mínima" value={pen.minOpacity} min={1} max={100} unit="%" size="sm" onChange={(v) => set({ minOpacity: v })} />}
        <div className="h-px bg-border" />
        <p className="text-sm text-text-muted" aria-live="polite">
          {!on ? "Con ratón o trackpad, todo sigue igual." : range ? `Último trazo con lápiz: presión del ${pct(range[0])} al ${pct(range[1])}.` : "Aún no ha llegado la presión de ningún lápiz. Dibuja con él y vuelve a mirar aquí."}
        </p>
      </div>
    </Popover>
  );
}
