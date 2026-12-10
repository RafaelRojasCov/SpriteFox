/** El asa de una paleta: se arrastra para ordenarlas; con el teclado, ↑ y ↓, o Subir y Bajar. */
import { useState, type PointerEvent } from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { Button } from "../ui/button";
import { Popover } from "../ui/overlays";

/** Dónde está una paleta entre todas, y cómo moverla. */
export interface Place {
  index: number;
  count: number;
  /** Al puesto `to`, contado sin ella. */
  move: (to: number) => void;
  onDrag: (e: PointerEvent) => void;
}

export function MoveButtons({ place, className }: { place: Place; className: string }) {
  return (
    <>
      <Button variant="ghost" className={className} disabled={place.index === 0} onClick={() => place.move(place.index - 1)}><ArrowUp size={14} aria-hidden />Subir</Button>
      <Button variant="ghost" className={className} disabled={place.index === place.count - 1} onClick={() => place.move(place.index + 1)}><ArrowDown size={14} aria-hidden />Bajar</Button>
    </>
  );
}

/** `name`: «la paleta del sprite», «la paleta Piel»… Con una sola paleta no hay nada que ordenar. */
export function PaletteHandle({ id, name, place }: { id: number; name: string; place: Place }) {
  const [open, setOpen] = useState(false);
  if (place.count < 2) return null;
  return (
    <Popover
      title={`Mover ${name}`}
      side="left"
      width="w-48"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button
          type="button"
          data-handle={id}
          aria-label={`Mover ${name}`}
          aria-description="Arrástrala, o usa las flechas arriba y abajo."
          title="Arrástrala para ordenar las paletas"
          onPointerDown={place.onDrag}
          onKeyDown={(e) => {
            const to = place.index + (e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0);
            if (to === place.index) return;
            e.preventDefault();
            e.stopPropagation();
            if (to >= 0 && to < place.count) place.move(to);
          }}
          className="-ml-1 inline-flex h-6 w-4 shrink-0 cursor-grab items-center justify-center rounded-sm text-text-muted hover:bg-surface-hover hover:text-text"
        >
          <GripVertical size={12} aria-hidden />
        </button>
      }
    >
      <div className="flex flex-col"><MoveButtons place={place} className="w-full justify-start" /></div>
    </Popover>
  );
}
