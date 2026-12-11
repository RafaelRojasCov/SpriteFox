/** Botón «Ajustar al lienzo» de la barra, mientras algo flota. Si con su nombre la barra no cabe entera, solo el icono. */
import { Fullscreen } from "lucide-react";
import { Button } from "../ui/button";
import { fitCanvas } from "../state/fitCanvas";

export function FitCanvas({ sub }: { sub: number }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="shrink-0"
      aria-label="Ajustar al lienzo"
      title="Ajustar al lienzo: el mayor tamaño que cabe entero, centrado"
      onClick={() => {
        fitCanvas();
        // Con el teclado en el botón, ↩ lo volvería a pulsar en vez de aplicar.
        document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
      }}
    >
      <Fullscreen size={14} aria-hidden />
      {/* Con sub-píxeles, la barra lleva además el paso. */}
      <span className={`hidden ${sub > 1 ? "@min-[80rem]/bar:inline" : "@min-[68rem]/bar:inline"}`}>Ajustar al lienzo</span>
    </Button>
  );
}
