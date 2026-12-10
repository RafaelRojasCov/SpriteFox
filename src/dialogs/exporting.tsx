/** Lo que comparten los diálogos que sacan archivos: la resolución, y cómo va y cómo se cancela. */
import { useEffect, useRef, useState } from "react";
import { Segmented } from "../ui/controls";
import { ProgressBar } from "../ui/editor";
import { toast, type Doc } from "../state/store";

export function ResolutionField({ doc, value, onChange }: { doc: Doc; value: "pixel" | "subpixel"; onChange: (v: "pixel" | "subpixel") => void }) {
  const sub = doc.meta.subdivision;
  if (sub === 1) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-text-muted">Resolución</span>
      <Segmented label="Resolución" value={value} onChange={onChange} items={[{ value: "subpixel", label: `Sub-píxel (${sub}×)` }, { value: "pixel", label: "Píxel" }]} />
      <p className="text-sm text-text-muted">{value === "pixel" ? "Un píxel de salida por píxel: cada bloque toma su color mayoritario." : "Conserva el detalle fino: cada sub-píxel es un píxel de salida."}</p>
    </div>
  );
}

/** Deja que la interfaz responda. Con la ventana oculta, los temporizadores van a uno por segundo. */
const breathe = (ms = 0) => new Promise<void>((done) => {
  if (!document.hidden) return void setTimeout(done, ms);
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => done();
  port2.postMessage(null);
});

class Cancelled extends Error {}

/** Recorre los frames. `saved` dice qué queda guardado si se cancela con `n` hechos. */
export type Each = (frames: number[], step: (frame: number, i: number) => void | Promise<void>, saved?: (n: number) => string) => Promise<void>;

/** Para justo antes de escribir: se para si se ha cancelado. */
export type Check = () => Promise<void>;

/** Una exportación en curso: cómo va y cómo cancelarla (entre un frame y el siguiente). `close` cierra su diálogo. */
export function useExport(close: () => void, failed: (message: string) => void = (m) => toast({ kind: "error", title: `No se pudo exportar. ${m}` })) {
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<{ n: number; of: number } | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const start = async (job: (each: Each, check: Check) => Promise<void>) => {
    if (running.current) return;
    const { signal } = (running.current = new AbortController());
    setBusy(true);
    await breathe();
    try {
      await job(async (frames, step, saved) => {
        const began = performance.now();
        let last = -Infinity;
        for (const [i, f] of frames.entries()) {
          if (performance.now() - last > 30) {
            // Si va a ser cosa de un momento, la barra solo molestaría.
            if (performance.now() - began > 300) setAt({ n: i, of: frames.length });
            await breathe();
            last = performance.now();
          }
          if (signal.aborted) throw new Cancelled(saved?.(i));
          await step(f, i);
        }
      }, async () => {
        // Por si se ha cancelado mientras se montaba el archivo: con la ventana
        // ocupada, lo pulsado tarda un momento en llegar.
        await breathe(document.hidden ? 0 : 50);
        if (signal.aborted) throw new Cancelled();
      });
    } catch (e) {
      if (e instanceof Cancelled) toast({ kind: "info", title: `Exportación cancelada. ${e.message || "No se ha guardado nada."}` });
      else failed(String((e as Error)?.message ?? e));
    } finally {
      running.current = null;
      setBusy(false);
      setAt(null);
    }
  };
  /** Cerrar el diálogo a media exportación la cancela, y el diálogo se queda. */
  const onOpenChange = (o: boolean) => {
    if (o) return;
    if (running.current) running.current.abort();
    else close();
  };
  return { busy, at, start, onOpenChange };
}

export function ExportProgress({ at }: { at: { n: number; of: number } | null }) {
  if (!at) return null;
  return (
    <div className="mt-4 flex flex-col gap-1.5">
      <p className="text-sm text-text-muted tabular-nums">Frame {at.n + 1} de {at.of}</p>
      <ProgressBar label="Exportando los frames" value={Math.round((at.n / at.of) * 100)} />
    </div>
  );
}
