/** «De píxel a 3D»: el espacio a pantalla completa. */
import { useEffect, useRef, type ReactNode } from "react";
import { clsx } from "clsx";
import {
  Box, Eraser, FolderOpen, Minus, PaintBucket, Pencil, Pipette, Redo2, RotateCw, Save, Shapes, Square, Undo2, X,
} from "lucide-react";
import { Button, IconButton } from "../ui/button";
import { NumberField, Segmented, Select, Switch } from "../ui/controls";
import { FACES, SHAPES, closePixel3D, commitView, faceBuffer, redo, setP3, undo, useP3, type Session, type ToolId } from "./model";
import { ViewEditor } from "./ViewEditor";
import { SunPad, Viewport } from "./Viewport";
import { addAsLayer, makeTurns, newSprite, openModel, saveGlb, saveModel } from "./outputs";
import { say } from "../state/store";
import { viewsAiJustClosed } from "./ai";
import { AiViewsButton, AiViewsDialog, FitDialog } from "./AiViewsDialog";


const TOOLS: { id: ToolId; label: string; icon: ReactNode }[] = [
  { id: "pencil", label: "Lápiz", icon: <Pencil size={15} /> },
  { id: "eraser", label: "Borrador", icon: <Eraser size={15} /> },
  { id: "fill", label: "Bote", icon: <PaintBucket size={15} /> },
  { id: "picker", label: "Cuentagotas", icon: <Pipette size={15} /> },
  { id: "line", label: "Línea recta (la escalera se ilumina como una pendiente)", icon: <Minus size={15} /> },
  { id: "rect", label: "Rectángulo", icon: <Square size={15} /> },
  { id: "shape", label: "Forma sólida (arrástrala sobre el frente)", icon: <Shapes size={15} /> },
];

const VIEWS: { name: string; yaw: number; pitch: number }[] = [
  { name: "Frente", yaw: 0, pitch: 0 },
  { name: "En ángulo", yaw: 35, pitch: 25 },
  { name: "Lado", yaw: 90, pitch: 0 },
  { name: "Arriba", yaw: 0, pitch: 90 },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-b border-border px-3 py-3 last:border-b-0">
      <h3 className="text-sm font-medium text-text-muted">{title}</h3>
      {children}
    </section>
  );
}

function FaceList({ s }: { s: Session }) {
  useP3((x) => x.rev);
  return (
    <div role="radiogroup" aria-label="Vistas" className="flex flex-col gap-0.5">
      {FACES.map((f) => {
        const drawn = s.voxel.is_drawn(f.id);
        const on = s.face === f.id;
        return (
          <button
            key={f.id}
            type="button"
            role="radio"
            aria-checked={on}
            data-testid={`p3-face-${f.key}`}
            data-drawn={drawn}
            onClick={() => setP3({ face: f.id })}
            onKeyDown={(e) => {
              const d = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
              if (!d) return;
              e.preventDefault();
              const next = (f.id + d + 6) % 6;
              setP3({ face: next });
              (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
            }}
            tabIndex={on ? 0 : -1}
            className={clsx(
              "flex h-7 items-center justify-between rounded-sm px-2 text-left text-base focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--px-focus)",
              on ? "bg-surface-selected" : "hover:bg-surface-hover",
            )}
          >
            <span>{f.name}</span>
            <span className={clsx("text-sm", drawn ? "text-text" : "text-text-muted")}>{drawn ? "Dibujada" : "Automática"}</span>
          </button>
        );
      })}
    </div>
  );
}

function Params({ s }: { s: Session }) {
  useP3((x) => x.rev);
  const v = s.voxel;
  return (
    <div className="flex flex-col gap-2">
      <NumberField label="Profundidad" value={v.depth()} min={1} max={128} unit="celdas" width="w-24" onChange={(n) => { v.set_depth(n); setP3({}); }} />
      <Segmented
        label="Grosor"
        value={v.thickness() as "straight" | "round" | "auto"}
        items={[{ value: "straight", label: "Recto" }, { value: "round", label: "Redondo" }, { value: "auto", label: "Auto" }]}
        size="sm"
        onChange={(t) => { v.set_thickness(t); setP3({}); }}
      />
      <NumberField label="Grosor máximo" value={v.max_depth()} min={1} max={v.depth()} unit="celdas" width="w-24" onChange={(n) => { v.set_max_depth(n); setP3({}); }} />
      <p className="text-sm text-text-muted" aria-live="polite" data-testid="p3-cells">
        {v.cells().toLocaleString("es")} celdas · {v.width()}×{v.height()}×{v.depth()}
      </p>
    </div>
  );
}

function Tools({ s }: { s: Session }) {
  useP3((x) => x.rev);
  const face = faceBuffer(s, s.face);
  const clearable = s.voxel.is_drawn(s.face) && s.face !== 0;
  return (
    <div className="flex flex-col items-center gap-2">
      <div role="toolbar" aria-label="Herramientas" className="flex flex-wrap items-center gap-0.5">
        {TOOLS.map((t) => (
          <IconButton
            key={t.id}
            label={t.label.split(" (")[0]}
            description={t.label.includes("(") ? t.label.slice(t.label.indexOf("(") + 1, -1) : undefined}
            active={s.tool === t.id}
            toggle
            tooltipSide="bottom"
            disabled={(t.id === "eraser" && s.colorOnly) || (t.id === "shape" && s.face !== 0)}
            data-testid={`p3-tool-${t.id}`}
            onClick={() => setP3({ tool: t.id })}
          >
            {t.icon}
          </IconButton>
        ))}
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <IconButton label="Deshacer" tooltipSide="bottom" disabled={!s.undo.length} data-testid="p3-undo" onClick={() => say(undo() ? "Deshecho" : "")}><Undo2 size={15} /></IconButton>
        <IconButton label="Rehacer" tooltipSide="bottom" disabled={!s.redo.length} data-testid="p3-redo" onClick={() => say(redo() ? "Rehecho" : "")}><Redo2 size={15} /></IconButton>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <label className="flex items-center gap-1.5 text-sm text-text-muted">
          Color
          <input
            type="color"
            aria-label="Color de dibujo"
            data-testid="p3-color"
            value={s.color}
            onChange={(e) => setP3({ color: e.target.value })}
            className="h-6 w-8 cursor-pointer rounded-xs border border-border-input bg-transparent p-0"
          />
        </label>
        {s.tool === "rect" && <Switch label="Relleno" checked={s.rectFilled} onChange={(v) => setP3({ rectFilled: v })} />}
        {s.tool === "shape" && (
          <>
            <Select label="Forma" value={s.shape} onChange={(v) => setP3({ shape: v })} options={[...SHAPES]} size="sm" width="w-28" />
            <Switch label="Perforar" checked={s.shapeErase} onChange={(v) => setP3({ shapeErase: v })} />
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Switch label="Solo color" description={undefined} checked={s.colorOnly} onChange={(v) => setP3({ colorOnly: v, ...(v && s.tool === "eraser" ? { tool: "pencil" as const } : {}) })} />
        <Button
          size="sm"
          title="Dibuja esta vista con lo que sale de las demás, para retocarla"
          disabled={s.voxel.is_drawn(s.face)}
          data-testid="p3-fill-auto"
          onClick={() => {
            const f = faceBuffer(s, s.face);
            commitView(s.face, null, new Uint8Array(f.buf), "Rellenar con la forma automática");
          }}
        >
          Rellenar con la forma automática
        </Button>
        <Button
          size="sm"
          title={s.face === 0 ? "El frente siempre está dibujado" : "Vuelve a dejar la vista automática"}
          disabled={!clearable}
          data-testid="p3-clear"
          onClick={() => {
            const before = s.voxel.view(s.face);
            if (before) commitView(s.face, new Uint8Array(before), null, "Vaciar la vista");
          }}
        >
          Vaciar
        </Button>
      </div>
      <span className="sr-only" aria-live="polite">{face.w} por {face.h} celdas</span>
    </div>
  );
}

function Light({ s }: { s: Session }) {
  return (
    <div className="flex flex-col gap-2">
      <Switch label="Luz de sol" checked={s.lightOn} onChange={(v) => setP3({ lightOn: v })} />
      <div className={clsx("flex items-center gap-3", !s.lightOn && "opacity-50")}>
        <SunPad s={s} />
        <div className="flex flex-col gap-1.5">
          <NumberField label="Ambiente" value={s.ambient} min={0} max={100} unit="%" disabled={!s.lightOn} onChange={(n) => setP3({ ambient: n })} />
          <NumberField label="Intensidad" value={s.intensity} min={0} max={200} unit="%" disabled={!s.lightOn} onChange={(n) => setP3({ intensity: n })} />
        </div>
      </div>
      <div className={clsx("flex flex-wrap items-center gap-3", !s.lightOn && "opacity-50")}>
        <NumberField label="Escalones" value={s.steps} min={0} max={16} disabled={!s.lightOn} onChange={(n) => setP3({ steps: n === 1 ? 2 : n })} />
        <Switch label="Tramado" checked={s.dither} disabled={!s.lightOn || s.steps === 0} onChange={(v) => setP3({ dither: v })} />
      </div>
    </div>
  );
}

function Output({ s }: { s: Session }) {
  return (
    <div className="flex flex-col gap-2">
      <Segmented
        label="Contorno"
        value={s.outline}
        items={[{ value: "none", label: "Sin contorno" }, { value: "dark", label: "Oscuro" }, { value: "color", label: "Color" }]}
        size="sm"
        onChange={(v) => setP3({ outline: v })}
      />
      {s.outline === "color" && (
        <label className="flex items-center gap-1.5 text-sm text-text-muted">
          Color del contorno
          <input type="color" aria-label="Color del contorno" value={s.outlineColor} onChange={(e) => setP3({ outlineColor: e.target.value })} className="h-6 w-8 cursor-pointer rounded-xs border border-border-input bg-transparent p-0" />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <NumberField label="Tamaño de la imagen" value={s.size} min={8} max={512} unit="px" width="w-16" onChange={(n) => setP3({ size: n })} />
        <NumberField label="Colores" value={s.colors} min={0} max={256} width="w-16" onChange={(n) => setP3({ colors: n === 1 ? 2 : n })} />
      </div>
      <Switch label="Una celda, un píxel" checked={s.exact} onChange={(v) => setP3({ exact: v })} description="Sin ajustar al tamaño: para ver el frente tal cual" />
    </div>
  );
}

export function Workspace() {
  const open = useP3((x) => x.open);
  const s = useP3((x) => x.session);
  const rev = useP3((x) => x.rev);
  const root = useRef<HTMLDivElement>(null);
  void rev;

  useEffect(() => {
    if (open) root.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [open]);

  // Esc y deshacer valen aunque el foco se haya quedado en el fondo (un botón que se desactiva lo suelta).
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape" && !viewsAiJustClosed() && !document.querySelector("[role=menu],[role=listbox],[role=alertdialog],[role=dialog]:not([data-testid=pixel3d])")) {
        e.preventDefault();
        closePixel3D();
      } else if (mod && e.key.toLowerCase() === "z" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open]);

  if (!open || !s) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab") return;
    // El foco se queda en el espacio.
    const f = [...root.current!.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),[tabindex='0'],[role=radio][tabindex='0']")].filter((n) => n.offsetParent);
    if (!f.length) return;
    const [first, last] = [f[0], f[f.length - 1]];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label="De píxel a 3D"
      data-testid="pixel3d"
      onKeyDown={onKeyDown}
      className="fixed inset-x-0 top-9.5 bottom-0 z-30 flex min-w-[960px] flex-col bg-bg text-text"
    >
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
        <Box size={16} aria-hidden className="text-text-muted" />
        <h2 className="text-lg">De píxel a 3D</h2>
        <div className="ml-auto flex items-center gap-1.5">
          <Button size="sm" onClick={() => void openModel()}><FolderOpen size={14} />Abrir modelo…</Button>
          <Button size="sm" onClick={() => void saveModel()}><Save size={14} />Guardar modelo…</Button>
          <Button size="sm" variant="ghost" data-autofocus data-testid="p3-close" title="Cierra sin cambiar el sprite (Esc)" onClick={closePixel3D}><X size={14} />Cerrar sin aplicar</Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside aria-label="Vistas y forma" className="flex w-56 shrink-0 flex-col overflow-y-auto border-r border-border">
          <Section title="Vistas"><FaceList s={s} /></Section>
          <Section title="Forma"><Params s={s} /></Section>
          <Section title="Vistas con IA"><AiViewsButton /></Section>
        </aside>

        <main aria-label="Dibujo de la vista" className="flex min-w-0 flex-1 flex-col items-center gap-3 overflow-y-auto px-3 py-3">
          <h3 className="text-sm font-medium text-text-muted">Vista: {FACES[s.face].name}</h3>
          <Tools s={s} />
          <ViewEditor s={s} />
        </main>

        <aside aria-label="Vista 3D" className="flex w-80 shrink-0 flex-col overflow-y-auto border-l border-border">
          <div className="flex flex-col items-center gap-2 border-b border-border px-3 py-3">
            <Viewport s={s} />
            <div role="group" aria-label="Puntos de vista" className="flex flex-wrap justify-center gap-1">
              {VIEWS.map((v) => (
                <Button key={v.name} size="sm" onClick={() => setP3({ yaw: v.yaw, pitch: v.pitch })}>{v.name}</Button>
              ))}
              <Button size="sm" aria-pressed={s.spin} data-testid="p3-spin" onClick={() => setP3({ spin: !s.spin })}><RotateCw size={13} />Girar solo</Button>
            </div>
          </div>
          <Section title="Luz"><Light s={s} /></Section>
          <Section title="Imagen"><Output s={s} /></Section>
        </aside>
      </div>

      <AiViewsDialog s={s} />
      <FitDialog />
      <footer className="flex h-12 shrink-0 items-center gap-2 border-t border-border px-3">
        <Button variant="primary" data-testid="p3-add-layer" onClick={addAsLayer}>Añadir como capa</Button>
        <Button data-testid="p3-new-sprite" onClick={newSprite}>Nuevo sprite</Button>
        <div className="flex items-center gap-1.5">
          <Select label="Giros" value={String(s.turns)} onChange={(v) => setP3({ turns: Number(v) })} options={[4, 8, 16, 32].map((n) => ({ value: String(n), label: `${n} direcciones` }))} size="sm" width="w-36" />
          <Button data-testid="p3-turns" onClick={makeTurns}>Crear giros</Button>
        </div>
        <Button className="ml-auto" data-testid="p3-glb" onClick={() => void saveGlb()}>Guardar GLB…</Button>
      </footer>
    </div>
  );
}
