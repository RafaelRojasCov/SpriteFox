/**
 * El editor de curvas de una pista: claves que se arrastran (o se mueven con
 * las flechas), manijas de tangente, doble clic para añadir, ⌫ para borrar,
 * ajuste a frames, zoom y desplazamiento. Todo lo que hace el ratón lo hace
 * también el teclado, y los dos pasan por `place`, así que dan lo mismo.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clsx } from "clsx";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { IconButton } from "../ui/button";
import { evalKeys, fmt, placeKey, propInfo, r6, track, withKeys, type Key, type Motion, type Prop } from "./curves";

const PAD = { l: 46, r: 12, t: 22, b: 20 };
/** Largo de las manijas de tangente en pantalla (px). */
const HANDLE = 44;
/** Separación mínima entre dos claves cuando no hay ajuste (s). */
const GAP = 1e-3;

interface View { t0: number; t1: number; v0: number; v1: number }

/** Un paso redondo para poner marcas: 1, 2, 5 × 10ⁿ. */
function niceStep(span: number, count: number) {
  const raw = span / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

export function fitView(m: Motion, p: Prop): View {
  const info = propInfo(p);
  const keys = track(m, p)?.keys ?? [];
  let lo = Math.min(info.rest, ...keys.map((k) => k.v));
  let hi = Math.max(info.rest, ...keys.map((k) => k.v));
  // La curva puede pasarse de las claves.
  for (let i = 0; i <= 64; i++) {
    const v = evalKeys(keys, (m.duration * i) / 64, info.rest);
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const span = Math.max(hi - lo, info.span);
  const mid = (hi + lo) / 2;
  return { t0: -m.duration * 0.04, t1: m.duration * 1.04, v0: mid - span * 0.6, v1: mid + span * 0.6 };
}

export function CurveGraph({
  motion, prop, selected, onSelect, onDraft, onCommit, t, onSeek, snap, step, label,
}: {
  motion: Motion;
  prop: Prop;
  selected: number | null;
  onSelect: (i: number | null) => void;
  /** Un cambio a medias (arrastrando): se ve, pero no entra en el historial. */
  onDraft: (m: Motion | null) => void;
  onCommit: (m: Motion, label: string) => void;
  t: number;
  onSeek: (t: number) => void;
  snap: boolean;
  /** Paso del ajuste de tiempo (un frame), en segundos. */
  step: number;
  label: string;
}) {
  const info = propInfo(prop);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 480, h: 240 });
  const [view, setView] = useState<View>(() => fitView(motion, prop));
  const keys = track(motion, prop)?.keys ?? [];
  const motionRef = useRef(motion);
  motionRef.current = motion;
  const draft = useRef<Motion | null>(null);

  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(200, Math.floor(e.contentRect.width)), h: Math.max(120, Math.floor(e.contentRect.height)) }));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  // Otra pista u otro movimiento: la vista se ajusta a lo que toca.
  useEffect(() => setView(fitView(motionRef.current, prop)), [motion.id, prop]);

  const pw = size.w - PAD.l - PAD.r;
  const ph = size.h - PAD.t - PAD.b;
  const kx = pw / (view.t1 - view.t0);
  const ky = ph / (view.v1 - view.v0);
  const X = (s: number) => PAD.l + (s - view.t0) * kx;
  const Y = (v: number) => PAD.t + ph - (v - view.v0) * ky;
  const atX = (x: number) => view.t0 + (x - PAD.l) / kx;
  const atY = (y: number) => view.v0 + (PAD.t + ph - y) / ky;

  /** Un punto de la pantalla, en el sistema de la gráfica. */
  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /* Con ajuste, el tiempo va a frames y el valor a números redondos; sin él, a centésimas. */
  const snapT = (s: number) => r6(snap ? Math.round(s / step) * step : Math.round(s * 100) / 100);
  const snapV = (v: number) => r6(snap ? Math.round(v / info.step) * info.step : Math.round(v * 1000) / 1000);
  const dt = snap ? step : 0.01;
  const dv = snap ? info.step : info.step / 10;

  const place = (list: Key[], i: number, s: number, v: number): Key[] => placeKey(list, i, s, v, snap ? step : GAP, motion.duration);

  const commit = (keysNext: Key[], what: string) => onCommit(withKeys(motion, prop, keysNext), what);

  /* ───────────── Claves ───────────── */

  const drag = useRef<{ i: number; moved: boolean } | null>(null);

  const keyDown = (e: PointerEvent<HTMLButtonElement>, i: number) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { i, moved: false };
    onSelect(i);
  };
  const keyMove = (e: PointerEvent<HTMLButtonElement>, i: number) => {
    const d = drag.current;
    if (!d || d.i !== i) return;
    const p = local(e);
    if (!d.moved && Math.hypot(p.x - X(keys[i].t), p.y - Y(keys[i].v)) < 3) return;
    d.moved = true;
    const next = withKeys(motionRef.current, prop, place(keys, i, snapT(atX(p.x)), snapV(atY(p.y))));
    draft.current = next;
    onDraft(next);
  };
  const keyUp = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const m = draft.current;
    draft.current = null;
    if (d.moved && m) onCommit(m, "mover clave");
    else onDraft(null);
  };

  const keyKeys = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const k = keys[i];
    const big = e.shiftKey ? 10 : 1;
    if (e.key === "Escape" && drag.current) {
      drag.current = null;
      draft.current = null;
      onDraft(null);
      e.stopPropagation();
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      commit(keys.filter((_, j) => j !== i), "borrar clave");
      onSelect(null);
      return;
    }
    const by: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (!by[e.key] || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    const [mt, mv] = by[e.key];
    commit(place(keys, i, k.t + mt * dt * big, k.v + mv * dv * big), "mover clave");
  };

  /* ───────────── Manijas ───────────── */

  const handle = (i: number, side: "in" | "out") => {
    const k = keys[i];
    const prev = keys[i - 1];
    const next = keys[i + 1];
    if (side === "in" && (!prev || prev.mode === "linear" || prev.mode === "constant")) return null;
    if (side === "out" && (!next || (k.mode ?? "free") !== "free")) return null;
    const m = side === "in" ? k.in : k.out;
    const [vx, vy] = [kx, -m * ky];
    const len = Math.hypot(vx, vy) || 1;
    const sgn = side === "in" ? -1 : 1;
    return { x: X(k.t) + (sgn * HANDLE * vx) / len, y: Y(k.v) + (sgn * HANDLE * vy) / len };
  };

  const slopeFrom = (i: number, side: "in" | "out", p: { x: number; y: number }) => {
    const k = keys[i];
    const sx = (p.x - X(k.t)) * (side === "in" ? -1 : 1);
    if (sx < 4) return null;
    const sy = -(p.y - Y(k.v)) * (side === "in" ? -1 : 1);
    return r6((sy / ky) / (sx / kx));
  };
  const setSlope = (list: Key[], i: number, side: "in" | "out", m: number, both: boolean): Key[] => {
    const next = list.slice();
    next[i] = both ? { ...list[i], in: m, out: m } : { ...list[i], [side]: m };
    return next;
  };
  const handleDrag = useRef<{ i: number; side: "in" | "out"; both: boolean } | null>(null);
  const handleDown = (e: PointerEvent<HTMLButtonElement>, i: number, side: "in" | "out") => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    handleDrag.current = { i, side, both: !e.altKey };
  };
  const handleMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = handleDrag.current;
    if (!d) return;
    const m = slopeFrom(d.i, d.side, local(e));
    if (m === null) return;
    const next = withKeys(motionRef.current, prop, setSlope(keys, d.i, d.side, m, d.both));
    draft.current = next;
    onDraft(next);
  };
  const handleUp = (e: PointerEvent<HTMLButtonElement>) => {
    const d = handleDrag.current;
    handleDrag.current = null;
    if (!d) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const m = draft.current;
    draft.current = null;
    if (m) onCommit(m, "cambiar tangente");
    else onDraft(null);
  };
  const handleKeys = (e: KeyboardEvent<HTMLButtonElement>, i: number, side: "in" | "out") => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const m = r6((side === "in" ? keys[i].in : keys[i].out) + (e.key === "ArrowUp" ? 1 : -1) * info.step * (e.shiftKey ? 10 : 1));
    commit(setSlope(keys, i, side, m, false), "cambiar tangente");
  };

  /* ───────────── Fondo: añadir, mover la vista, buscar ───────────── */

  /** Añade una clave en (s, v) con tangentes planas; si ya hay una ahí, la elige. */
  const addAt = (s: number, v: number) => {
    const at = Math.min(Math.max(snapT(s), 0), motion.duration);
    const near = keys.findIndex((k) => Math.abs(k.t - at) < (snap ? step / 2 : GAP * 5));
    if (near >= 0) return onSelect(near);
    const list = [...keys, { t: at, v: snapV(v), in: 0, out: 0 } as Key].sort((a, b) => a.t - b.t);
    commit(list, "añadir clave");
    onSelect(list.findIndex((k) => k.t === at));
  };

  const pan = useRef<{ x: number; y: number; view: View } | null>(null);
  const bgDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const p = local(e);
    if (p.y < PAD.t) {
      // La regla: lleva el cursor de reproducción.
      e.currentTarget.setPointerCapture(e.pointerId);
      pan.current = null;
      onSeek(Math.min(Math.max(atX(p.x), 0), motion.duration));
      seeking.current = true;
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    pan.current = { x: e.clientX, y: e.clientY, view };
    onSelect(null);
    box.current?.focus();
  };
  const seeking = useRef(false);
  const bgMove = (e: PointerEvent<HTMLDivElement>) => {
    if (seeking.current) return onSeek(Math.min(Math.max(atX(local(e).x), 0), motion.duration));
    const p0 = pan.current;
    if (!p0) return;
    const [dx, dy] = [(e.clientX - p0.x) / kx, (e.clientY - p0.y) / ky];
    setView({ t0: p0.view.t0 - dx, t1: p0.view.t1 - dx, v0: p0.view.v0 + dy, v1: p0.view.v1 + dy });
  };
  const bgUp = () => {
    pan.current = null;
    seeking.current = false;
  };

  const zoom = (f: number, cx = 0.5, cy = 0.5, axes: "t" | "v" | "both" = "both") =>
    setView((v) => {
      const zt = axes !== "v";
      const zv = axes !== "t";
      const ct = v.t0 + (v.t1 - v.t0) * cx;
      const cv = v.v0 + (v.v1 - v.v0) * cy;
      return {
        t0: zt ? ct - (ct - v.t0) * f : v.t0,
        t1: zt ? ct + (v.t1 - ct) * f : v.t1,
        v0: zv ? cv - (cv - v.v0) * f : v.v0,
        v1: zv ? cv + (v.v1 - cv) * f : v.v1,
      };
    });
  const shift = (ft: number, fv: number) =>
    setView((v) => {
      const [a, b] = [(v.t1 - v.t0) * ft, (v.v1 - v.v0) * fv];
      return { t0: v.t0 + a, t1: v.t1 + a, v0: v.v0 + b, v1: v.v1 + b };
    });

  // La rueda no puede ser pasiva: tiene que impedir que se desplace la ventana.
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const cx = Math.min(1, Math.max(0, (e.clientX - r.left - PAD.l) / pw));
      const cy = 1 - Math.min(1, Math.max(0, (e.clientY - r.top - PAD.t) / ph));
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) shift(((e.shiftKey ? e.deltaY : e.deltaX) || 0) / pw, 0);
      else zoom(Math.exp(e.deltaY * 0.0015), cx, cy, e.altKey ? "v" : "t");
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const boxKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.altKey && e.key.startsWith("Arrow")) {
      e.preventDefault();
      shift(e.key === "ArrowLeft" ? -0.1 : e.key === "ArrowRight" ? 0.1 : 0, e.key === "ArrowUp" ? 0.1 : e.key === "ArrowDown" ? -0.1 : 0);
    } else if (e.key === "+" || e.key === "=") zoom(0.8);
    else if (e.key === "-") zoom(1.25);
    else if (e.key === "0") setView(fitView(motion, prop));
    else if (e.key === "Enter") addAt(t, evalKeys(keys, t, info.rest));
    else return;
    e.preventDefault();
  };

  /* ───────────── Dibujo ───────────── */

  const path = useMemo(() => {
    const n = Math.max(2, Math.min(480, Math.floor(pw / 2)));
    let d = "";
    for (let i = 0; i <= n; i++) {
      const s = view.t0 + ((view.t1 - view.t0) * i) / n;
      d += `${i ? "L" : "M"}${X(s).toFixed(1)} ${Y(evalKeys(keys, s, info.rest)).toFixed(1)}`;
    }
    return d;
  }, [keys, view, size]); // eslint-disable-line react-hooks/exhaustive-deps

  const tStep = niceStep(view.t1 - view.t0, Math.max(2, pw / 70));
  const vStep = niceStep(view.v1 - view.v0, Math.max(2, ph / 36));
  const ticksT: number[] = [];
  for (let s = Math.ceil(view.t0 / tStep) * tStep; s <= view.t1; s += tStep) ticksT.push(r6(s));
  const ticksV: number[] = [];
  for (let v = Math.ceil(view.v0 / vStep) * vStep; v <= view.v1; v += vStep) ticksV.push(r6(v));
  // Con ajuste y sitio de sobra, una marca por frame.
  const frameTicks: number[] = [];
  if (snap && step * kx >= 6) for (let s = Math.ceil(Math.max(view.t0, 0) / step) * step; s <= Math.min(view.t1, motion.duration); s += step) frameTicks.push(r6(s));

  const sel = selected !== null ? keys[selected] : null;
  const ink = (k: Key) => ({ left: X(k.t), top: Y(k.v) });

  return (
    <div
      ref={box}
      role="group"
      tabIndex={0}
      aria-label={`Curva de ${info.name.toLowerCase()}, ${label}. Con el foco aquí: Intro añade una clave en el cursor; + y − acercan y alejan; 0 ajusta la vista; Alt con las flechas la desplaza.`}
      onKeyDown={boxKeys}
      onPointerDown={bgDown}
      onPointerMove={bgMove}
      onPointerUp={bgUp}
      onPointerCancel={bgUp}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        const p = local(e);
        if (p.y >= PAD.t && p.y <= PAD.t + ph && p.x >= PAD.l) addAt(atX(p.x), atY(p.y));
      }}
      className="relative h-full min-h-0 w-full touch-none overflow-hidden rounded-sm bg-bg select-none focus-visible:outline-2 focus-visible:outline-focus"
    >
      <svg aria-hidden width={size.w} height={size.h} className="absolute inset-0 text-text-muted">
        <rect x={PAD.l} y={PAD.t} width={pw} height={ph} fill="none" stroke="var(--px-border)" />
        {frameTicks.map((s) => <line key={`f${s}`} x1={X(s)} x2={X(s)} y1={PAD.t} y2={PAD.t + ph} stroke="var(--px-border)" strokeOpacity={0.5} />)}
        {ticksV.map((v) => (
          <g key={`v${v}`}>
            <line x1={PAD.l} x2={PAD.l + pw} y1={Y(v)} y2={Y(v)} stroke="var(--px-border)" strokeOpacity={v === 0 ? 1 : 0.6} />
            <text x={PAD.l - 5} y={Y(v) + 4} textAnchor="end" fontSize={11} fill="currentColor">{fmt(v)}</text>
          </g>
        ))}
        {ticksT.map((s) => (
          <g key={`t${s}`}>
            <line x1={X(s)} x2={X(s)} y1={PAD.t} y2={PAD.t + ph} stroke="var(--px-border)" strokeOpacity={0.6} />
            <text x={X(s)} y={size.h - 5} textAnchor="middle" fontSize={11} fill="currentColor">{fmt(s)} s</text>
          </g>
        ))}
        {/* Dónde acaba el movimiento. */}
        <line x1={X(motion.duration)} x2={X(motion.duration)} y1={PAD.t} y2={PAD.t + ph} stroke="currentColor" strokeDasharray="4 3" />
        <rect x={PAD.l} y={0} width={pw} height={PAD.t} fill="var(--px-surface)" />
        <clipPath id="plot"><rect x={PAD.l} y={PAD.t} width={pw} height={ph} /></clipPath>
        <g clipPath="url(#plot)">
          <path d={path} fill="none" stroke={info.color} strokeWidth={2} />
          {sel && selected !== null && (["in", "out"] as const).map((side) => {
            const h = handle(selected, side);
            return h && <line key={side} x1={X(sel.t)} y1={Y(sel.v)} x2={h.x} y2={h.y} stroke={info.color} strokeOpacity={0.7} />;
          })}
          <line x1={X(t)} x2={X(t)} y1={PAD.t} y2={PAD.t + ph} stroke="var(--px-danger)" />
        </g>
        <path d={`M${X(t) - 5} 4h10v8l-5 5l-5 -5z`} fill="var(--px-danger)" />
      </svg>

      {keys.map((k, i) => (
        <button
          key={i}
          type="button"
          aria-label={`Clave ${i + 1} de ${keys.length}: ${fmt(k.t)} s, ${fmt(k.v)} ${info.unit}`.trim()}
          aria-pressed={selected === i}
          data-key={i}
          onPointerDown={(e) => keyDown(e, i)}
          onPointerMove={(e) => keyMove(e, i)}
          onPointerUp={keyUp}
          onPointerCancel={keyUp}
          onKeyDown={(e) => keyKeys(e, i)}
          onFocus={() => onSelect(i)}
          style={{ ...ink(k), left: ink(k).left - 8, top: ink(k).top - 8, color: info.color }}
          className={clsx(
            "absolute z-10 grid size-4 place-items-center rounded-pill focus-visible:outline-2 focus-visible:outline-focus",
            (k.t < view.t0 || k.t > view.t1 || k.v < view.v0 || k.v > view.v1) && "pointer-events-none opacity-0",
          )}
        >
          <span className={clsx("block size-2.5 rotate-45 ring-2 ring-current", selected === i ? "bg-current" : "bg-bg")} />
        </button>
      ))}

      {selected !== null && sel && (["in", "out"] as const).map((side) => {
        const h = handle(selected, side);
        if (!h) return null;
        return (
          <button
            key={side}
            type="button"
            aria-label={`Tangente de ${side === "in" ? "entrada" : "salida"} de la clave ${selected + 1}: ${fmt(side === "in" ? sel.in : sel.out)} por segundo. Flechas arriba y abajo la cambian.`}
            onPointerDown={(e) => handleDown(e, selected, side)}
            onPointerMove={handleMove}
            onPointerUp={handleUp}
            onPointerCancel={handleUp}
            onKeyDown={(e) => handleKeys(e, selected, side)}
            style={{ left: h.x - 7, top: h.y - 7, color: info.color }}
            className="absolute z-10 grid size-3.5 place-items-center rounded-pill focus-visible:outline-2 focus-visible:outline-focus"
          >
            <span className="block size-2 rounded-pill bg-bg ring-2 ring-current" />
          </button>
        );
      })}

      <div className="absolute top-0.5 right-1 z-20 flex gap-0.5 rounded-sm bg-surface">
        <IconButton label="Acercar" size="sm" tooltipSide="bottom" onClick={() => zoom(0.8)}><ZoomIn size={14} /></IconButton>
        <IconButton label="Alejar" size="sm" tooltipSide="bottom" onClick={() => zoom(1.25)}><ZoomOut size={14} /></IconButton>
        <IconButton label="Ajustar la vista a la curva" size="sm" tooltipSide="bottom" onClick={() => setView(fitView(motion, prop))}><Maximize2 size={14} /></IconButton>
      </div>
    </div>
  );
}
