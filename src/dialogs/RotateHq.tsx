/** «Girar sin perder calidad…»: ángulo, comparación de métodos y direcciones. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clsx } from "clsx";
import { Button } from "../ui/button";
import { NumberField, Segmented, Slider, Switch } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { createTurns, previewTurn, applyTurn, TURN_METHODS, type Cleanup, type TurnMethod, type TurnPreview } from "../state/rotateHq";
import { refresh, say, useApp, type Doc } from "../state/store";

const close = () => useApp.setState({ dialog: null });
const norm = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
/** Lado de cada vista previa: con cinco juntas y el aviso, el diálogo cabe en 960×600. */
const PREVIEW = 76;
const CHECKER = "repeating-conic-gradient(var(--px-checker-a) 0 25%, var(--px-checker-b) 0 50%) 0 0 / 8px 8px";

/** La rueda: arrastrar la manija gira; con ⇧, de 15° en 15°. Con el teclado, 1° (⇧: 15°). */
function Dial({ value, onChange }: { value: number; onChange: (a: number) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const at = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    let a = (Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))) * 180) / Math.PI;
    if (e.shiftKey) a = Math.round(a / 15) * 15;
    onChange(Math.round(norm(a) * 10) / 10);
  };
  const key = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 15 : 1;
    const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? step : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -step : e.key === "PageUp" ? 15 : e.key === "PageDown" ? -15 : 0;
    if (!d) return;
    e.preventDefault();
    onChange(norm(Math.round(value) + d));
  };
  const rad = (value * Math.PI) / 180;
  const [hx, hy] = [48 + 36 * Math.sin(rad), 48 - 36 * Math.cos(rad)];
  return (
    <svg
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label="Rueda del ángulo"
      aria-valuemin={-180}
      aria-valuemax={180}
      aria-valuenow={Math.round(value)}
      aria-valuetext={`${Math.round(value * 10) / 10}°`}
      data-testid="dial"
      viewBox="0 0 96 96"
      className="size-[4.5rem] shrink-0 cursor-grab touch-none rounded-pill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:cursor-grabbing"
      onKeyDown={key}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        at(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && at(e)}
    >
      <circle cx={48} cy={48} r={36} className="fill-surface-raised stroke-border-input" strokeWidth={1.5} />
      {Array.from({ length: 24 }, (_, i) => {
        const a = (i * 15 * Math.PI) / 180;
        const big = i % 6 === 0;
        return <line key={i} x1={48 + 36 * Math.sin(a)} y1={48 - 36 * Math.cos(a)} x2={48 + (big ? 29 : 32) * Math.sin(a)} y2={48 - (big ? 29 : 32) * Math.cos(a)} className="stroke-text-muted" strokeWidth={big ? 1.5 : 1} />;
      })}
      <line x1={48} y1={48} x2={hx} y2={hy} className="stroke-accent" strokeWidth={2} />
      <circle cx={hx} cy={hy} r={5} className="fill-accent" />
    </svg>
  );
}

function Tile({ p, method, label, hint, picked, advised, onPick }: { p: TurnPreview; method: TurnMethod; label: string; hint: string; picked: boolean; advised: boolean; onPick: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    c.getContext("2d")!.putImageData(new ImageData(p.images[method], p.w, p.h), 0, 0);
  }, [p, method]);
  const scale = p.w <= PREVIEW ? Math.max(1, Math.floor(PREVIEW / p.w)) : PREVIEW / p.w;
  const side = Math.round(p.w * scale);
  return (
    <button
      type="button"
      aria-pressed={picked}
      data-method={method}
      title={hint}
      onClick={onPick}
      className={clsx(
        "flex flex-col items-center gap-1 rounded-sm p-1 ring-1 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
        picked ? "bg-surface-selected ring-2 ring-accent" : "ring-border",
      )}
    >
      <canvas ref={cv} width={p.w} height={p.h} aria-label={`Vista previa con ${label}`} style={{ width: side, height: side, imageRendering: "pixelated", background: CHECKER }} className="rounded-xs" />
      <span className="text-sm">{label}</span>
      {/* El hueco se reserva siempre: la cuadrícula no baila al cambiar de recomendado. */}
      {advised ? <span className="rounded-pill bg-accent px-1.5 text-xs text-on-accent">Recomendado</span> : <span aria-hidden className="h-4" />}
    </button>
  );
}

export function RotateHqDialog({ doc }: { doc: Doc }) {
  const [angle, setAngle] = useState(15);
  const [cleanup, setCleanup] = useState<Cleanup>({ strays: false, joins: false });
  const [picked, setPicked] = useState<TurnMethod | null>(null);
  const [count, setCount] = useState<"4" | "8" | "16" | "32">("8");
  const [grow, setGrow] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [realSize, setRealSize] = useState(false);
  // Mientras el diálogo está abierto el documento no cambia: siempre se gira desde el original.
  const { preview, problem } = useMemo(() => {
    try {
      return { preview: previewTurn(doc, angle, cleanup, realSize), problem: null as string | null };
    } catch (e) {
      return { preview: null, problem: String((e as Error).message ?? e) };
    }
  }, [doc, angle, cleanup, realSize]);
  const method = picked ?? preview?.advised ?? "rotsprite";
  const none = !preview;
  const label = TURN_METHODS.find((m) => m.value === method)!.label;
  const attempt = (f: () => void) => {
    try {
      f();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };
  const apply = () =>
    attempt(() => {
      if (Math.abs(angle) % 360 < 1e-4) return setError("Con 0° no hay nada que girar.");
      const r = applyTurn(doc, angle, method, cleanup, realSize && !!preview?.scale);
      refresh(doc.id);
      close();
      say(r ? `Girado ${Math.round(angle * 10) / 10}° con ${label}` : "No hay nada que girar ahí");
    });
  const create = () =>
    attempt(() => {
      const n = Number(count);
      createTurns(doc, n, grow, method, cleanup, realSize && !!preview?.scale);
      refresh(doc.id);
      close();
      say(`${n} giros creados como frames nuevos, con su etiqueta`);
    });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title="Girar sin perder calidad"
      size="lg"
      onSubmit={apply}
      actions={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm">Crear giros</span>
            <Segmented label="Número de direcciones" size="sm" value={count} onChange={setCount} items={[{ value: "4", label: "4" }, { value: "8", label: "8" }, { value: "16", label: "16" }, { value: "32", label: "32" }]} />
            <Switch label="Agrandar el lienzo" checked={grow} onChange={setGrow} />
            <Button type="button" size="sm" disabled={none} onClick={create}>Crear {count} giros</Button>
          </div>
          <div className="flex gap-2">
            <DialogClose asChild><Button>Cancelar</Button></DialogClose>
            <Button type="submit" variant="primary" disabled={none || Math.abs(angle) % 360 < 1e-4}>Girar</Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-4">
          <Dial value={angle} onChange={setAngle} />
          <div className="flex w-44 flex-col gap-1.5">
            <NumberField label="Ángulo" unit="°" min={-180} max={180} value={Math.round(angle * 10) / 10} decimals={1} onChange={(v) => setAngle(v)} width="w-16" />
            <Slider label="Ángulo (deslizador)" value={angle + 180} max={360} step={0.1} onChange={(v) => setAngle(v - 180)} />
            <p className="text-xs text-text-muted">Con ⇧ la rueda salta de 15° en 15°.</p>
          </div>
          <div className="flex flex-1 flex-col gap-2">
            <Switch label="Quitar píxeles sueltos" checked={cleanup.strays} onChange={(v) => setCleanup({ ...cleanup, strays: v })} />
            <Switch label="Unir contornos de 1 px" description="Rellena el hueco de una línea fina cortada" checked={cleanup.joins} onChange={(v) => setCleanup({ ...cleanup, joins: v })} />
          </div>
        </div>
        {problem || none ? (
          <p role="alert" className="text-sm text-danger">{problem ?? "No hay nada que girar: elige una capa con dibujo o una selección."}</p>
        ) : (
          <>
            {preview.scale > 0 && (
              <div role="status" className="flex items-center justify-between gap-3 rounded-sm bg-surface-hover px-2 py-1.5" data-testid="enlarged">
                <p className="text-sm">Parece una ampliación de ×{preview.scale} (cada píxel real mide {preview.scale}×{preview.scale}): girada así, los bordes salen torcidos.</p>
                <Switch label={`Girar en su tamaño real (×${preview.scale})`} checked={realSize} onChange={setRealSize} />
              </div>
            )}
            <div role="group" aria-label="Método de giro" className="grid grid-cols-5 gap-1.5 p-0.5">
              {TURN_METHODS.map((m) => (
                <Tile key={m.value} p={preview} method={m.value} label={m.label} hint={m.hint} picked={method === m.value} advised={preview.advised === m.value} onPick={() => setPicked(m.value)} />
              ))}
            </div>
            <p className="text-sm text-text-muted" aria-live="polite">
              Recomendado: <b className="text-text">{TURN_METHODS.find((m) => m.value === preview.advised)!.label}</b>. {preview.reason}
              {Math.abs(angle) % 90 > 1e-4 && <span data-testid="honest"> En ángulos que no son múltiplos de 90° puede hacer falta un retoque a mano.</span>}
            </p>
          </>
        )}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </Dialog>
  );
}
