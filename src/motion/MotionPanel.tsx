/**
 * El panel «Movimiento»: la lista de movimientos del sprite, el escenario con
 * el sprite animado y el editor de curvas. Los cambios van al motor con
 * `motion_set`, uno por gesto, así que se deshacen como todo lo demás.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog as RDialog } from "radix-ui";
import { Copy, Pause, Play, Plus, Redo2, Repeat, SkipBack, StepBack, StepForward, Trash2, Undo2 } from "lucide-react";
import { clsx } from "clsx";
import { Button, IconButton } from "../ui/button";
import { Checkbox, NumberField, Segmented, Select, Switch } from "../ui/controls";
import { Popover } from "../ui/overlays";
import { overlayOpened } from "../ui/afterOverlay";
import { roving } from "../ui/roving";
import { motion_presets } from "../engine/engine";
import { playOrder } from "../state/timeline";
import { redo, run, say, undo, useApp, type Doc } from "../state/store";
import { CurveGraph } from "./CurveGraph";
import { DecimalField, TextInput } from "./DecimalField";
import { BakeMotion, ExportMotion } from "./Outputs";
import { Stage, spriteBox } from "./Stage";
import { PROPS, evalKeys, fmt, placeKey, propInfo, r6, retimed, slopeKeys, track, withKeys, type Key, type Mode, type Motion, type Prop } from "./curves";

const close = () => useApp.setState({ dialog: null });
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const readMotions = (doc: Doc) => JSON.parse(doc.engine.motions()) as Motion[];

interface Preset {
  id: string;
  name: string;
  uses: boolean[];
  distance_label: string;
  bounces_label: string;
  defaults: { height: number; distance: number; duration: number; bounces: number; squash: number };
}

const BLANK = "blank";

/** Un ajuste preparado, con sus parámetros: se convierte en un movimiento de claves normales. */
function NewMotion({ doc, onCreated }: { doc: Doc; onCreated: (i: number) => void }) {
  const presets = useMemo(() => JSON.parse(motion_presets()) as Preset[], []);
  const [open, setOpen] = useState(false);
  const [id, setId] = useState("jump");
  const p = presets.find((x) => x.id === id);
  const [vals, setVals] = useState<Record<string, Preset["defaults"]>>({});
  const v = (p && vals[p.id]) ?? p?.defaults;
  const set = (patch: Partial<Preset["defaults"]>) => p && v && setVals({ ...vals, [p.id]: { ...v, ...patch } });

  const create = () => {
    const i = run((d) =>
      id === BLANK
        ? d.engine.motion_add(JSON.stringify({ name: "Movimiento", duration: 1, loop: false, pivot: [0.5, 1], tracks: [] }))
        : d.engine.motion_add_preset(id, JSON.stringify(v)),
    );
    if (i === undefined) return;
    setOpen(false);
    onCreated(i);
  };

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      title="Movimiento nuevo"
      width="w-72"
      trigger={<Button size="sm"><Plus size={14} aria-hidden />Nuevo…</Button>}
    >
      <div className="flex flex-col gap-3" data-doc={doc.id}>
        <Select
          label="Ajuste"
          value={id}
          onChange={setId}
          width="w-44"
          options={[...presets.map((x) => ({ value: x.id, label: x.name })), { value: BLANK, label: "En blanco" }]}
        />
        <p className="text-sm text-text-muted">{id === BLANK ? "Sin pistas: añade claves con doble clic en la curva." : "Es un punto de partida: se convierte en claves que puedes editar."}</p>
        {p && v && (
          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            {p.uses[0] && <DecimalField label="Altura" unit="px" value={v.height} min={0} max={4096} width="w-24" onChange={(x) => set({ height: x })} />}
            {p.uses[1] && <DecimalField label={p.distance_label} unit={p.id === "spin" || p.id === "pendulum" ? "°" : "px"} value={v.distance} min={-4096} max={4096} width="w-24" onChange={(x) => set({ distance: x })} />}
            {p.uses[2] && <DecimalField label="Duración" unit="s" value={v.duration} min={0.05} max={60} width="w-24" onChange={(x) => set({ duration: x })} />}
            {p.uses[3] && <NumberField label={p.bounces_label} value={v.bounces} min={1} max={32} width="w-14" onChange={(x) => set({ bounces: x })} />}
            {p.uses[4] && <DecimalField label="Aplastar y estirar" value={v.squash} min={0} max={1} width="w-24" onChange={(x) => set({ squash: x })} />}
          </div>
        )}
        <div className="flex justify-end"><Button variant="primary" onClick={create}>Crear</Button></div>
      </div>
    </Popover>
  );
}

type Pivot = "feet" | "center" | "custom";
const pivotKind = (p: [number, number]): Pivot => (p[0] === 0.5 && p[1] === 1 ? "feet" : p[0] === 0.5 && p[1] === 0.5 ? "center" : "custom");

export function MotionPanel({ doc }: { doc: Doc }) {
  const motions = useMemo(() => readMotions(doc), [doc.meta.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const [idx, setIdx] = useState(0);
  const i = Math.min(idx, motions.length - 1);
  const committed: Motion | undefined = motions[i];
  const [draft, setDraft] = useState<Motion | null>(null);
  const shown = draft && committed && draft.id === committed.id ? draft : committed;

  const [prop, setProp] = useState<Prop>("y");
  const [sel, setSel] = useState<number | null>(null);
  const [snap, setSnap] = useState(true);
  const [t, setT] = useState(0);
  const [clock, setClock] = useState(0);
  const [playing, setPlaying] = useState(() => !reduced());
  const [repeat, setRepeat] = useState(true);
  const [speed, setSpeed] = useState("1");

  const avg = doc.meta.frames.reduce((a, f) => a + f.duration_ms, 0) / doc.meta.frames.length;
  const step = Math.max(1 / 120, Math.round(avg) / 1000);
  const dur = committed?.duration ?? 1;

  useEffect(overlayOpened, []);
  // Otro movimiento u otra pista: la clave elegida ya no vale.
  useEffect(() => { setSel(null); setDraft(null); }, [i, prop, committed?.id]);

  /* ───────────── Reproducción ───────────── */

  const live = useRef({ dur, repeat, speed: Number(speed) });
  live.current = { dur, repeat, speed: Number(speed) };
  useEffect(() => {
    if (!playing || !committed) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = (Math.min(100, now - last) / 1000) * live.current.speed;
      last = now;
      setClock((c) => c + dt * 1000);
      setT((cur) => {
        const n = cur + dt;
        if (n < live.current.dur) return n;
        if (live.current.repeat) return live.current.dur > 0 ? n % live.current.dur : 0;
        setPlaying(false);
        return live.current.dur;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, committed?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** El frame del sprite que toca, por la duración de cada uno (respeta la etiqueta que se reproduce). */
  const frame = useMemo(() => {
    if (!playing) return doc.frame;
    const order = playOrder(doc);
    const total = order.reduce((a, f) => a + doc.meta.frames[f].duration_ms, 0) || 1;
    let at = clock % total;
    for (const f of order) {
      at -= doc.meta.frames[f].duration_ms;
      if (at < 0) return f;
    }
    return order[0] ?? 0;
  }, [playing, clock, doc.frame, doc.meta.revision]); // eslint-disable-line react-hooks/exhaustive-deps

  const seek = (s: number) => setT(Math.min(Math.max(s, 0), dur));

  /* ───────────── Cambios ───────────── */

  const edit = (next: Motion, label: string) => {
    setDraft(null);
    run((d) => d.engine.motion_set(i, JSON.stringify(next), label));
  };

  if (!committed || !shown) {
    return (
      <PanelShell doc={doc} aside={null}>
        <div className="grid min-h-0 flex-1 place-items-center text-center text-text-muted">
          <div className="flex max-w-sm flex-col items-center gap-3">
            <p>Este sprite no tiene movimientos. Crea uno desde un ajuste (Saltar, Rebotar, Flotar…) o en blanco, y edita sus curvas.</p>
            <NewMotion doc={doc} onCreated={setIdx} />
          </div>
        </div>
        <div className="mt-3 flex shrink-0 justify-end"><RDialog.Close asChild><Button variant="primary">Cerrar</Button></RDialog.Close></div>
      </PanelShell>
    );
  }

  const keys = track(shown, prop)?.keys ?? [];
  const k = sel !== null ? keys[sel] : undefined;
  const info = propInfo(prop);
  const gap = snap ? step : 1e-3;
  const setKey = (patch: Partial<Key>, label: string) => {
    if (sel === null || !k) return;
    const list = keys.slice();
    list[sel] = { ...k, ...patch };
    edit(withKeys(shown, prop, list), label);
  };
  const sb = spriteBox(doc, shown);

  const addKey = () => {
    const at = r6(Math.min(Math.max(snap ? Math.round(t / step) * step : t, 0), shown.duration));
    const near = keys.findIndex((x) => Math.abs(x.t - at) < gap / 2);
    if (near >= 0) return setSel(near);
    const before = [...keys].reverse().find((x) => x.t < at);
    const v = r6(track(shown, prop) ? evalAt(keys, at, info.rest) : info.rest);
    const mode = before?.mode;
    const fresh: Key = { t: at, v, in: 0, out: 0, ...(mode && mode !== "free" ? { mode } : {}) };
    // Con las tangentes del punto, la curva sigue igual que antes.
    if (!mode || mode === "free") {
      const s = slopeAt(keys, at);
      fresh.in = r6(s);
      fresh.out = r6(s);
    }
    const list = [...keys, fresh].sort((a, b) => a.t - b.t);
    edit(withKeys(shown, prop, list), "añadir clave");
    setSel(list.findIndex((x) => x.t === at));
  };
  const removeKey = () => {
    if (sel === null) return;
    edit(withKeys(shown, prop, keys.filter((_, j) => j !== sel)), "borrar clave");
    setSel(null);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z" && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
    }
  };

  return (
    <PanelShell
      doc={doc}
      onKeyDown={onKeyDown}
      aside={
        <div className="flex min-h-0 flex-col gap-2">
          <div className="flex items-center justify-between gap-1">
            <span id="mp-list" className="text-sm font-medium text-text-muted">Movimientos</span>
            <div className="flex items-center gap-0.5">
              <IconButton label="Duplicar el movimiento" tooltipSide="bottom" onClick={() => { const n = run((d) => d.engine.motion_duplicate(i)); if (n !== undefined) setIdx(n); }}><Copy size={14} /></IconButton>
              <IconButton label="Borrar el movimiento" tooltipSide="bottom" onClick={() => { run((d) => d.engine.motion_remove(i)); setIdx(Math.max(0, i - 1)); say("Movimiento borrado"); }}><Trash2 size={14} /></IconButton>
            </div>
          </div>
          <ul
            role="listbox"
            aria-labelledby="mp-list"
            onKeyDown={(e) => { const n = roving(e, "vertical"); if (n >= 0) setIdx(n); }}
            className="max-h-28 min-h-14 overflow-y-auto rounded-sm bg-bg p-0.5"
          >
            {motions.map((m, j) => (
              <li key={m.id} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={j === i}
                  data-roving
                  tabIndex={j === i ? 0 : -1}
                  onClick={() => setIdx(j)}
                  className={clsx("flex w-full items-center justify-between gap-2 rounded-xs px-2 py-1 text-left", j === i ? "bg-surface-selected text-text" : "text-text-muted hover:bg-surface-hover hover:text-text")}
                >
                  <span className="truncate">{m.name}</span>
                  <span className="shrink-0 text-xs tabular-nums">{fmt(m.duration)} s</span>
                </button>
              </li>
            ))}
          </ul>
          <NewMotion doc={doc} onCreated={setIdx} />
          <div className="mt-1 min-h-32 flex-1">
            <Stage doc={doc} motion={shown} bounds={committed} t={t} frame={frame} />
          </div>
          <div className="flex items-center gap-0.5" role="group" aria-label="Reproducción del movimiento">
            <IconButton label={playing ? "Pausar" : "Reproducir"} size="md" tooltipSide="top" active={playing} toggle onClick={() => { if (!playing && t >= dur && !repeat) setT(0); setPlaying(!playing); }}>
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </IconButton>
            <IconButton label="Al principio" tooltipSide="top" onClick={() => { setPlaying(false); setT(0); }}><SkipBack size={14} /></IconButton>
            <IconButton label="Un frame atrás" tooltipSide="top" onClick={() => { setPlaying(false); seek(Math.round(t / step) * step - step); }}><StepBack size={14} /></IconButton>
            <IconButton label="Un frame adelante" tooltipSide="top" onClick={() => { setPlaying(false); seek(Math.round(t / step) * step + step); }}><StepForward size={14} /></IconButton>
            <IconButton label="Repetir" tooltipSide="top" toggle active={repeat} onClick={() => setRepeat(!repeat)}><Repeat size={14} /></IconButton>
            <Select label="Velocidad" hideLabel size="sm" width="w-16" value={speed} onChange={setSpeed} options={["0.25", "0.5", "1", "2"].map((s) => ({ value: s, label: `${s.replace(".", ",")}×` }))} />
          </div>
          <output aria-label="Tiempo" data-t={fmt(t, 3)} className="text-sm text-text-muted tabular-nums">{fmt(t)} s de {fmt(dur)} s</output>
        </div>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <TextInput label="Nombre" value={shown.name} onChange={(name) => edit({ ...committed, name }, "renombrar movimiento")} />
          <DecimalField label="Duración" unit="s" value={shown.duration} min={0.05} max={600} width="w-24" onChange={(v) => edit(retimed(committed, r6(v)), "duración del movimiento")} />
          <Switch label="Bucle" checked={shown.loop} onChange={(loop) => edit({ ...committed, loop }, "bucle del movimiento")} />
          <div className="flex items-center gap-1.5">
            <span className="text-sm text-text-muted">Pivote</span>
            <Segmented<Pivot>
              label="Pivote"
              size="sm"
              value={pivotKind(shown.pivot)}
              onChange={(p) => edit({ ...committed, pivot: p === "feet" ? [0.5, 1] : p === "center" ? [0.5, 0.5] : [shown.pivot[0] === 0.5 && shown.pivot[1] === 1 ? 0.25 : shown.pivot[0], shown.pivot[1] === 1 ? 0.75 : shown.pivot[1]] }, "pivote del movimiento")}
              items={[{ value: "feet", label: "Pies" }, { value: "center", label: "Centro" }, { value: "custom", label: "Otro" }]}
            />
            {pivotKind(shown.pivot) === "custom" && (
              <>
                <DecimalField label="X" unit="px" value={r6(shown.pivot[0] * sb.w)} width="w-20" decimals={2} onChange={(v) => edit({ ...committed, pivot: [r6(v / sb.w), committed.pivot[1]] }, "pivote del movimiento")} />
                <DecimalField label="Y" unit="px" value={r6(shown.pivot[1] * sb.h)} width="w-20" decimals={2} onChange={(v) => edit({ ...committed, pivot: [committed.pivot[0], r6(v / sb.h)] }, "pivote del movimiento")} />
              </>
            )}
          </div>
        </div>

        <div role="group" aria-label="Pistas" className="flex flex-wrap gap-1">
          {PROPS.map((p) => {
            const n = track(shown, p.id)?.keys.length ?? 0;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={prop === p.id}
                onClick={() => setProp(p.id)}
                className={clsx(
                  "inline-flex h-6 items-center gap-1.5 rounded-sm px-2 text-sm",
                  prop === p.id ? "bg-surface-selected text-text ring-1 ring-border-input ring-inset" : n ? "text-text hover:bg-surface-hover" : "text-text-muted hover:bg-surface-hover",
                )}
              >
                <span aria-hidden className="size-2 rounded-pill" style={{ background: p.color, opacity: n ? 1 : 0.35 }} />
                {p.name}
                <span className="text-xs text-text-muted tabular-nums">{n ? n : "–"}</span>
              </button>
            );
          })}
        </div>

        <div className="min-h-32 flex-1">
          <CurveGraph
            motion={shown}
            prop={prop}
            selected={sel}
            onSelect={setSel}
            onDraft={setDraft}
            onCommit={edit}
            t={t}
            onSeek={(s) => seek(s)}
            snap={snap}
            step={step}
            label={`${fmt(shown.duration)} s`}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" role="group" aria-label="Clave elegida">
          <DecimalField label="Tiempo" unit="s" value={k?.t ?? 0} disabled={!k} width="w-24" onChange={(v) => k && sel !== null && edit(withKeys(shown, prop, placeKey(keys, sel, r6(v), k.v, gap, shown.duration)), "mover clave")} />
          <DecimalField label="Valor" unit={info.unit} value={k?.v ?? 0} disabled={!k} width="w-24" step={info.step} onChange={(v) => setKey({ v }, "mover clave")} />
          <DecimalField label="Entrada" unit="/s" value={k?.in ?? 0} disabled={!k} width="w-24" step={info.step} onChange={(v) => setKey({ in: v }, "cambiar tangente")} />
          <DecimalField label="Salida" unit="/s" value={k?.out ?? 0} disabled={!k} width="w-24" step={info.step} onChange={(v) => setKey({ out: v }, "cambiar tangente")} />
          <Select
            label="Hacia la siguiente"
            size="md"
            width="w-24"
            value={k?.mode ?? "free"}
            onChange={(m) => setKey({ mode: m === "free" ? undefined : (m as Mode) }, "modo de la clave")}
            options={[{ value: "free", label: "Curva" }, { value: "linear", label: "Recta" }, { value: "constant", label: "Salto" }]}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={addKey}>Añadir clave</Button>
          <Button size="sm" disabled={sel === null} onClick={removeKey}>Borrar clave</Button>
          <Checkbox label="Ajustar a frames" checked={snap} onChange={setSnap} />
          <span className="ml-auto flex items-center gap-0.5">
            <IconButton label="Deshacer" size="md" tooltipSide="top" disabled={!doc.meta.undo_label} onClick={undo}><Undo2 size={15} /></IconButton>
            <IconButton label="Rehacer" size="md" tooltipSide="top" disabled={!doc.meta.redo_label} onClick={redo}><Redo2 size={15} /></IconButton>
          </span>
        </div>
      </div>
      <PanelFooter doc={doc} index={i} motion={committed} />
    </PanelShell>
  );
}

/** El valor y la pendiente de una pista en un instante (para añadir una clave sin cambiar la forma). */
const evalAt = (keys: Key[], t: number, rest: number) => evalKeys(keys, t, rest);
const slopeAt = (keys: Key[], t: number) => slopeKeys(keys, t, true);

function PanelFooter({ doc, index, motion }: { doc: Doc; index: number; motion: Motion }) {
  return (
    <div className="mt-3 flex shrink-0 items-center justify-end gap-2">
      <ExportMotion doc={doc} index={index} motion={motion} />
      <BakeMotion doc={doc} index={index} motion={motion} />
      <RDialog.Close asChild><Button variant="primary">Cerrar</Button></RDialog.Close>
    </div>
  );
}

/** La ventana: título, una columna con la lista y el escenario, y el resto. */
function PanelShell({ doc, children, aside, onKeyDown }: { doc: Doc; children: React.ReactNode; aside: React.ReactNode; onKeyDown?: (e: React.KeyboardEvent) => void }) {
  void doc;
  return (
    <RDialog.Root open onOpenChange={(o) => !o && close()}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-40 bg-(--px-scrim)" />
        <RDialog.Content
          aria-describedby={undefined}
          onKeyDown={onKeyDown}
          onEscapeKeyDown={(e) => { if ((document.activeElement as HTMLElement | null)?.dataset.dirty) e.preventDefault(); }}
          className="fixed top-1/2 left-1/2 z-50 flex h-[min(44rem,calc(100%-1.5rem))] w-[min(62rem,calc(100%-1.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg bg-surface-raised p-4 shadow-dialog outline-none"
        >
          <RDialog.Title className="mb-2 text-lg">Movimiento</RDialog.Title>
          <div className="flex min-h-0 flex-1 gap-4">
            {aside && <div className="flex min-h-0 w-64 shrink-0 flex-col">{aside}</div>}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
          </div>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
