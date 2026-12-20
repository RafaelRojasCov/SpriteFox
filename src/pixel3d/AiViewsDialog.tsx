/** «Completar las vistas con IA»: elegir caras, pedir, ver la propuesta y aceptarla. */
import { useEffect, useRef, useState } from "react";
import { AiBadge } from "../ui/aiBadge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/controls";
import { Dialog } from "../ui/overlays";
import { aiReady, isAbort } from "../ai";
import { say } from "../state/store";
import { FACES, useP3, type FaceKey, type Session } from "./model";
import { markOverlayClosed, acceptProposal, requestViews, stillValid, useViewsAi, type Proposal } from "./ai";
import { growCanvasAndGo, useFit } from "./outputs";

const close = () => useViewsAi.setState({ open: false });

function Thumb({ rgba, w, h }: { rgba: Uint8Array; w: number; h: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    ref.current?.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
  }, [rgba, w, h]);
  const k = Math.max(1, Math.floor(96 / Math.max(w, h)));
  return <canvas ref={ref} width={w} height={h} className="rounded-xs bg-surface" style={{ width: w * k, height: h * k, imageRendering: "pixelated" }} />;
}

export function AiViewsDialog({ s }: { s: Session }) {
  const open = useViewsAi((x) => x.open);
  const [pick, setPick] = useState<boolean[]>([]);
  const [phase, setPhase] = useState<"choose" | "asking" | "preview">("choose");
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [use, setUse] = useState<Partial<Record<FaceKey, boolean>>>({});
  const ctl = useRef<AbortController | null>(null);
  const rev = useP3((x) => x.rev);
  void rev;
  const docOpen = useP3((x) => x.open);

  useEffect(() => {
    if (!open) return;
    // Por defecto, las que están automáticas; las dibujadas a mano solo si se marcan.
    setPick(FACES.map((f) => f.id !== 0 && !s.voxel.is_drawn(f.id)));
    setPhase("choose");
    setError(null);
    setProposal(null);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cerrar el espacio a mitad corta la petición y no aplica nada.
  useEffect(() => {
    if (open && !docOpen) { ctl.current?.abort(); close(); }
  }, [open, docOpen]);

  if (!open) return null;
  const cancel = () => { ctl.current?.abort(); close(); };
  const faces = FACES.filter((f) => pick[f.id]).map((f) => f.id);

  const ask = async () => {
    const c = (ctl.current = new AbortController());
    setPhase("asking");
    setError(null);
    try {
      const p = await requestViews(faces, c.signal);
      if (c.signal.aborted) return;
      if (!stillValid(p, s)) throw new Error("Cambió el sprite mientras se esperaba: no se aplicó nada.");
      setProposal(p);
      setUse(Object.fromEntries(faces.map((f) => [FACES[f].key, true])));
      setPhase("preview");
    } catch (e) {
      if (isAbort(e) || c.signal.aborted) return;
      setError(String((e as Error).message ?? e));
      setPhase("choose");
    }
  };

  const accept = () => {
    if (!proposal) return;
    try {
      acceptProposal(proposal, FACES.filter((f) => use[f.key]).map((f) => f.key));
      say("Vistas completadas con IA. Se deshace de un paso.");
      close();
    } catch (e) {
      setError(String((e as Error).message ?? e));
      setPhase("choose");
    }
  };

  return (
    <Dialog
      open
      over
      keepOpen
      onOpenChange={(v) => !v && cancel()}
      size="md"
      title="Completar las vistas con IA"
      description="Se envía el frente a tu proveedor de IA y propone las vistas que faltan. Tú decides si las aceptas."
      actions={
        phase === "preview" ? (
          <>
            <Button onClick={cancel}>Descartar</Button>
            <Button variant="primary" data-testid="p3-ai-accept" data-autofocus disabled={!FACES.some((f) => use[f.key])} onClick={accept}>Aceptar</Button>
          </>
        ) : (
          <>
            <Button onClick={cancel}>Cancelar</Button>
            <Button variant="primary" data-testid="p3-ai-ask" data-autofocus disabled={phase === "asking" || !faces.length} loading={phase === "asking"} onClick={() => void ask()}>
              Pedir propuesta
            </Button>
          </>
        )
      }
    >
      {phase !== "preview" ? (
        <fieldset className="flex flex-col gap-1.5" disabled={phase === "asking"}>
          <legend className="mb-1 text-sm text-text-muted">Vistas que pedir</legend>
          {FACES.filter((f) => f.id !== 0).map((f) => (
            <div key={f.id} className="flex items-center justify-between gap-2">
              <Checkbox label={f.name} checked={!!pick[f.id]} onChange={(v) => setPick((p) => p.map((x, i) => (i === f.id ? v : x)))} />
              {s.voxel.is_drawn(f.id) && <span className="text-sm text-text-muted">Dibujada a mano: se reemplazaría</span>}
            </div>
          ))}
          <p className="mt-2 text-sm text-text-muted" data-testid="p3-ai-count">
            {aiReady("vision")
              ? "Se hará 1 petición."
              : `Tu proveedor solo genera imágenes: se harán ${faces.length} ${faces.length === 1 ? "petición" : "peticiones"}, una por vista y de una en una. Si la primera no sirve, se detiene y no se piden las demás.`}
          </p>
          {phase === "asking" && <p className="mt-2 text-sm text-text-muted" role="status">Esperando la respuesta…</p>}
          {error && <p className="mt-2 text-sm text-danger" role="alert" data-testid="p3-ai-error">{error}</p>}
        </fieldset>
      ) : (
        <div className="flex flex-wrap gap-4" data-testid="p3-ai-preview">
          {proposal && FACES.filter((f) => proposal.views[f.key]).map((f) => (
            <div key={f.id} className="flex flex-col items-center gap-1.5">
              <Thumb rgba={proposal.views[f.key]!} w={s.voxel.view_w(f.id)} h={s.voxel.view_h(f.id)} />
              <Checkbox label={f.name} checked={!!use[f.key]} onChange={(v) => setUse((u) => ({ ...u, [f.key]: v }))} />
              {s.voxel.is_drawn(f.id) && <span className="text-xs text-text-muted">Reemplaza lo dibujado</span>}
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}

export function AiViewsButton() {
  return (
    <Button size="sm" className="h-auto w-full flex-wrap py-1.5 whitespace-normal" data-testid="p3-ai" onClick={() => useViewsAi.getState().open || void import("./ai").then((m) => m.openViewsAi())}>
      Completar las vistas con IA <AiBadge />
    </Button>
  );
}

/** «La imagen es más grande que el lienzo»: agrandarlo o cancelar. */
export function FitDialog() {
  const p = useFit((x) => x.pending);
  if (!p) return null;
  const no = () => { markOverlayClosed(); useFit.setState({ pending: null }); };
  return (
    <Dialog
      open
      over
      onOpenChange={(v) => !v && no()}
      size="sm"
      role="alertdialog"
      title="La imagen no cabe en el lienzo"
      description={`La imagen mide más que el lienzo (${p.curW}×${p.curH}). Si sigues sin agrandarlo, se recortaría.`}
      actions={
        <>
          <Button onClick={no} data-testid="p3-fit-cancel">Cancelar</Button>
          <Button variant="primary" data-autofocus data-testid="p3-fit-grow" onClick={growCanvasAndGo}>
            Agrandar a {p.w}×{p.h}
          </Button>
        </>
      }
    />
  );
}
