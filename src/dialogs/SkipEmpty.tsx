/** «Saltar frames vacíos», para los diálogos de exportar. */
import { useMemo } from "react";
import type { Engine } from "../engine/engine";
import { Checkbox } from "../ui/controls";

/** De `span`, los frames que no enseñan nada. `on` apagado, ninguno: mirarlos cuesta. */
export function useEmptyFrames(on: boolean, engine: Engine, revision: number, span: number[], pixel: boolean, gif: boolean): number[] {
  const key = span.join();
  return useMemo(
    () => (on ? [...engine.empty_frames(new Uint32Array(span), pixel, gif)] : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `span` es nuevo en cada pintado: manda su contenido.
    [on, engine, revision, key, pixel, gif],
  );
}

export function SkipEmptyField({ checked, onChange, skipped, of }: { checked: boolean; onChange: (v: boolean) => void; skipped: number; of: number }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
      <Checkbox label="Saltar frames vacíos" checked={checked} onChange={onChange} />
      <p className="text-sm text-text-muted tabular-nums" aria-live="polite">
        {checked && (
          skipped === 0 ? "No hay ninguno vacío."
          : skipped === of ? (of === 1 ? "Está vacío: no hay nada que exportar." : "Todos están vacíos: no hay nada que exportar.")
          : skipped === 1 ? `Se saltará 1 de ${of}.`
          : `Se saltarán ${skipped} de ${of}.`
        )}
      </p>
    </div>
  );
}
