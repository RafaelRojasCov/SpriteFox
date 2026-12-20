/** Editar un mapa de normales: la esfera donde se elige hacia dónde mira la superficie, y la barra para cambiar de vista. */
import { useEffect, useRef } from "react";
import { clsx } from "clsx";
import { Button } from "../ui/button";
import { NumberField, Segmented } from "../ui/controls";
import { useApp, type Doc } from "../state/store";
import { directionHex, directionVector, hasMaps, setDirection, setNormals, useNormals, type NormalBrush, type NormalView } from "../state/normals";

const SIZE = 144;
const RADIUS = SIZE / 2 - 4;
const DEG = 180 / Math.PI;

/** La esfera pintada con los colores con que se guardan las normales. */
function drawSphere(cv: HTMLCanvasElement) {
  const ctx = cv.getContext("2d")!;
  const img = ctx.createImageData(SIZE, SIZE);
  const c = SIZE / 2;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const nx = (x + 0.5 - c) / RADIUS;
      const ny = -(y + 0.5 - c) / RADIUS;
      const r2 = nx * nx + ny * ny;
      if (r2 > 1) continue;
      const nz = Math.sqrt(1 - r2);
      const i = (y * SIZE + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function Sphere() {
  const angle = useNormals((s) => s.angle);
  const tilt = useNormals((s) => s.tilt);
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (cv.current) drawSphere(cv.current); }, []);
  const [vx, vy] = directionVector(angle, tilt);
  const c = SIZE / 2;

  /** Lleva el punto a (x, y) sobre el disco: x a la derecha, y hacia arriba, de −1 a 1. */
  const goTo = (x: number, y: number) => {
    const len = Math.hypot(x, y);
    if (len > 1) [x, y] = [x / len, y / len];
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    setDirection(Math.atan2(y, x) * DEG, Math.acos(z) * DEG);
  };
  const at = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    goTo((e.clientX - r.left - c) / RADIUS, -(e.clientY - r.top - c) / RADIUS);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.2 : 0.05;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (!d || e.metaKey || e.ctrlKey || e.altKey) return;
    // Si no se paran aquí, moverían la selección o cambiarían de frame.
    e.preventDefault();
    e.stopPropagation();
    goTo(vx + d[0], vy + d[1]);
  };

  return (
    <div
      role="group"
      tabIndex={0}
      aria-label="Esfera de dirección"
      aria-describedby="normals-sphere-help"
      data-testid="normals-sphere"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e); }}
      onPointerMove={(e) => { if (e.buttons & 1) at(e); }}
      onKeyDown={onKeyDown}
      className="relative mx-auto touch-none cursor-crosshair rounded-pill outline-none focus-visible:ring-2 focus-visible:ring-focus"
      style={{ width: SIZE, height: SIZE }}
    >
      <canvas ref={cv} width={SIZE} height={SIZE} aria-hidden className="block" />
      <span
        aria-hidden
        className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-white bg-transparent shadow-[0_0_0_1px_black]"
        style={{ left: c + vx * RADIUS, top: c - vy * RADIUS }}
      />
      <span id="normals-sphere-help" className="sr-only">Flechas: mover la dirección. Mayús: más rápido. Giro {Math.round(angle)} grados, inclinación {Math.round(tilt)} grados.</span>
    </div>
  );
}

const QUICK: { label: string; angle: number; tilt: number }[] = [
  { label: "De frente", angle: 90, tilt: 0 },
  { label: "Arriba", angle: 90, tilt: 45 },
  { label: "Abajo", angle: 270, tilt: 45 },
  { label: "Izquierda", angle: 180, tilt: 45 },
  { label: "Derecha", angle: 0, tilt: 45 },
];

/** Sustituye al panel de color mientras la capa activa es un mapa de normales. */
export function NormalsPanel({ doc }: { doc: Doc }) {
  const angle = useNormals((s) => s.angle);
  const tilt = useNormals((s) => s.tilt);
  const brush = useNormals((s) => s.brush);
  const radius = useNormals((s) => s.smoothRadius);
  const fgBefore = useRef<string | null>(null);

  // El color de primer plano es la dirección mientras se edita; al salir, el de antes.
  useEffect(() => {
    fgBefore.current = useApp.getState().fg;
    const st = useNormals.getState();
    setDirection(st.angle, st.tilt);
    // Al entrar se ven las normales; al salir, se vuelve al dibujo si no se tocó la vista.
    const auto = st.view === "draw";
    if (auto) setNormals({ view: "normals" });
    return () => {
      if (fgBefore.current) useApp.setState({ fg: fgBefore.current });
      if (auto && useNormals.getState().view === "normals") setNormals({ view: "draw" });
    };
  }, []);

  return (
    <aside aria-label="Normales" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto border-l border-border bg-surface p-2">
      <p className="text-sm text-text-muted">Eligiendo hacia dónde mira la superficie. El lápiz pinta esa dirección en «{doc.meta.layers.find((l) => l.id === doc.layer)?.name}».</p>
      <Sphere />
      <div className="flex items-end justify-center gap-3">
        <NumberField label="Giro" value={angle} min={0} max={359} unit="°" onChange={(v) => setDirection(v, tilt)} />
        <NumberField label="Inclinación" value={tilt} min={0} max={90} unit="°" onChange={(v) => setDirection(angle, v)} />
      </div>
      <div role="group" aria-label="Direcciones rápidas" className="flex flex-wrap gap-1">
        {QUICK.map((q) => (
          <Button key={q.label} size="sm" onClick={() => setDirection(q.angle, q.tilt)}>{q.label}</Button>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm text-text-muted">Pincel</span>
        <Segmented<NormalBrush> label="Pincel de normales" value={brush} onChange={(v) => setNormals({ brush: v })} items={[{ value: "direction", label: "Dirección" }, { value: "smooth", label: "Suavizar" }]} />
        {brush === "smooth" && (
          <NumberField label="Tamaño del pincel de suavizar" value={radius} min={0} max={8} unit="px" onChange={(v) => setNormals({ smoothRadius: v })} />
        )}
        <p className="text-xs text-text-muted">
          {brush === "direction" ? "Clic o arrastre con el lápiz: pone la dirección. ⌥ toma la de un píxel." : "Arrastra con el lápiz: cada píxel toma la media de sus vecinos."}
        </p>
      </div>
      <span aria-hidden className="size-4 self-center rounded-sm border border-border" style={{ background: directionHex(angle, tilt) }} title="El color con que se guarda" />
    </aside>
  );
}

/** Dibujo, normales o iluminado: qué se ve en el lienzo. Solo si hay algún mapa. */
export function NormalsBar({ doc }: { doc: Doc }) {
  const view = useNormals((s) => s.view);
  const light = useNormals((s) => s.light);
  const silhouette = useApp((s) => s.silhouette);
  if (!hasMaps(doc)) return null;
  const shown: NormalView = view;
  return (
    <div role="group" aria-label="Vista de normales" className={clsx("absolute left-1/2 z-10 flex h-8 -translate-x-1/2 items-center gap-2 rounded-md bg-surface-raised px-2.5 whitespace-nowrap shadow-pop", silhouette ? "top-12" : "top-2")}>
      <span className="text-sm text-text-muted">Vista</span>
      <Segmented<NormalView>
        size="sm"
        label="Qué se ve en el lienzo"
        value={shown}
        onChange={(v) => setNormals({ view: v })}
        items={[{ value: "draw", label: "Dibujo", }, { value: "normals", label: "Normales" }, { value: "lit", label: "Iluminado" }]}
      />
      {shown === "lit" && (
        <>
          <NumberField size="sm" label="Altura de la luz" value={light.height} min={1} max={200} onChange={(v) => setNormals({ light: { ...light, height: v } })} />
          <NumberField size="sm" label="Alcance de la luz" value={light.radius} min={4} max={2000} unit="px" width="w-20" onChange={(v) => setNormals({ light: { ...light, radius: v } })} />
        </>
      )}
    </div>
  );
}
