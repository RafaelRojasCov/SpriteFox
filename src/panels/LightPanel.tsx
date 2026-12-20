/**
 * La herramienta Luz fuera del lienzo: la barra de opciones (lo de uso más
 * frecuente y Aplicar) y el panel de la derecha (todos los ajustes). El lienzo
 * enseña la vista previa; nada llega al documento hasta pulsar Aplicar.
 */
import { useEffect } from "react";
import { clsx } from "clsx";
import { Check, Lightbulb, Plus, Trash2, X } from "lucide-react";
import { useShortcuts } from "../commands/registry";
import { Engine } from "../engine/engine";
import {
  addLight, applyLight, applyPreset, discardLight, ensureLights, hasNormals, MAX_LIGHTS, patchLight, presets, removeLight, setLight, side, useLight,
  type Scope,
} from "../state/light";
import { useApp, type Doc } from "../state/store";
import { Button, IconButton } from "../ui/button";
import { ColorPicker } from "../ui/color";
import { NumberField, Segmented, Switch } from "../ui/controls";
import { Popover } from "../ui/overlays";
import { installLightKeys } from "./lightView";

/** Siempre montado: sigue de qué herramienta se viene y recoge el teclado de la luz. */
function useLightSession(doc: Doc) {
  const tool = useApp((s) => s.tool);
  useEffect(() => installLightKeys(), []);
  useEffect(() => {
    if (tool === "light") ensureLights(doc);
    else setLight({ back: tool });
  }, [tool, doc.id]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Una medida: su nombre a la izquierda y el campo a la derecha, para que quepa en el panel estrecho. */
function Field({ label, unit, value, min, max, onChange, disabled }: { label: string; unit?: string; value: number; min: number; max: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span aria-hidden className="min-w-0 truncate text-sm text-text-muted">{label}</span>
      <NumberField label={label} hideLabel unit={unit} size="sm" width="w-24" value={value} min={min} max={max} disabled={disabled} onChange={onChange} />
    </div>
  );
}

const SCOPES: { value: Scope; label: string }[] = [
  { value: "layer", label: "Capa" },
  { value: "frame", label: "Frame" },
  { value: "all", label: "Todos" },
];

/** Cuántos píxeles de más hay que decir a una persona que mira el lienzo: sin mapa, por la forma. */
function Where({ doc }: { doc: Doc }) {
  const s = useLight();
  const sub = doc.meta.subdivision;
  const l = s.lights[s.sel];
  if (!l) return null;
  const set = (p: Parameters<typeof patchLight>[1]) => patchLight(doc, p);
  return (
    <div className="flex flex-col gap-1.5">
      <Field label="Posición X" unit="px" value={Math.round(l.x)} min={-4096} max={8192} onChange={(v) => set({ x: v })} />
      <Field label="Posición Y" unit="px" value={Math.round(l.y)} min={-4096} max={8192} onChange={(v) => set({ y: v })} />
      <Field label="Alcance" unit="px" value={Math.round(l.radius)} min={1} max={2048} onChange={(v) => set({ radius: v })} />
      <Field label="Altura" unit="px" value={Math.round(l.height)} min={0} max={2048} onChange={(v) => set({ height: v })} />
      <Field label="Intensidad" unit="%" value={Math.round(l.intensity * 100)} min={0} max={200} onChange={(v) => set({ intensity: v / 100 })} />
      <div className="flex items-center justify-between gap-2">
        <span aria-hidden className="text-sm text-text-muted">Color</span>
        <ColorPopover value={l.color} onChange={(c) => set({ color: c })} />
      </div>
      {sub > 1 && <p className="text-xs text-text-muted">Las medidas son en píxeles; cada uno tiene {sub}×{sub} sub-píxeles.</p>}
    </div>
  );
}

function ColorPopover({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  return (
    <Popover
      title="Color de la luz"
      trigger={
        <button type="button" aria-label={`Color de la luz: ${value}`} className="h-6 w-10 rounded-xs ring-1 ring-border-input" style={{ background: value }} />
      }
    >
      <ColorPicker value={value} alpha={false} onChange={(h) => onChange(h.slice(0, 7))} caption="Color de la luz" />
    </Popover>
  );
}

export function LightPanel({ doc }: { doc: Doc }) {
  useLightSession(doc);
  const on = useApp((s) => s.tool === "light");
  const s = useLight();
  if (!on) return null;
  const indexed = doc.meta.color_mode === "indexed";
  const normals = hasNormals(doc);
  const list = presets(Engine);
  const set = setLight;
  return (
    <section aria-label="Luz" className="flex max-h-[60%] shrink flex-col gap-2.5 [@media(max-height:700px)]:max-h-[85%] overflow-y-auto border-t border-l border-border bg-surface p-2 *:shrink-0">
      <header className="flex h-6 items-center gap-1.5">
        <Lightbulb size={14} aria-hidden className="shrink-0 text-text-muted" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">Luz</h2>
      </header>

      <div role="group" aria-label="Ajustes preparados" className="flex flex-wrap gap-1">
        {list.map((p) => (
          <Button key={p.id} size="sm" variant={s.preset === p.id ? "primary" : "secondary"} aria-pressed={s.preset === p.id} onClick={() => applyPreset(doc, p)}>
            {p.name}
          </Button>
        ))}
      </div>

      <div className="flex flex-col gap-1.5">
        <div role="group" aria-label="Focos" className="flex items-center gap-1">
          {s.lights.map((l, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Foco ${i + 1}`}
              aria-pressed={i === s.sel}
              onClick={() => set({ sel: i })}
              className={clsx("flex h-6 min-w-6 items-center justify-center gap-1 rounded-xs px-1.5 text-sm", i === s.sel ? "bg-surface-selected ring-1 ring-border-input" : "text-text-muted hover:bg-surface-hover")}
            >
              <span aria-hidden className="size-2.5 rounded-pill ring-1 ring-border-input" style={{ background: l.color }} />
              {i + 1}
            </button>
          ))}
          <span className="flex-1" />
          <IconButton label="Añadir foco" description={`Hasta ${MAX_LIGHTS}`} tooltipSide="left" size="sm" disabled={s.lights.length >= MAX_LIGHTS} onClick={() => addLight(doc)}>
            <Plus size={14} />
          </IconButton>
          <IconButton label="Quitar foco" tooltipSide="left" size="sm" disabled={s.lights.length <= 1} onClick={() => removeLight()}>
            <Trash2 size={14} />
          </IconButton>
        </div>
        <Where doc={doc} />
        <Switch label="Seguir el ratón" description="El foco elegido va tras el puntero" checked={s.follow} onChange={(v) => set({ follow: v })} />
      </div>

      <div className="flex flex-col gap-1.5 border-t border-border pt-2">
        <Field label="Luz ambiente" unit="%" value={Math.round(s.ambient * 100)} min={0} max={200} onChange={(v) => set({ ambient: v / 100, preset: null })} />
        <Field label="Caída" unit="%" value={Math.round(s.falloff * 50)} min={25} max={200} onChange={(v) => set({ falloff: v / 50, preset: null })} />
        <Field label="Desplazar el tono" unit="%" value={Math.round(s.hueShift * 100)} min={0} max={100} onChange={(v) => set({ hueShift: v / 100, preset: null })} />
        <Field label="Proteger menos de" value={s.protect} min={0} max={255} onChange={(v) => set({ protect: v })} />
        <p className="text-xs text-text-muted">Desplazar el tono lleva las sombras a frío y las luces a cálido. Proteger deja intactos los píxeles más oscuros que ese valor (0–255; 0, ninguno): sirve para los contornos.</p>
        <div className="flex items-center gap-2">
          <span className="text-sm text-text-muted">Escalones</span>
          <Segmented
            size="sm"
            label="Escalones"
            value={s.steps === 0 ? "0" : s.steps <= 2 ? "2" : s.steps <= 4 ? "4" : "8"}
            onChange={(v) => set({ steps: Number(v), preset: null })}
            items={[{ value: "0", label: "Seguida" }, { value: "2", label: "2" }, { value: "4", label: "4" }, { value: "8", label: "8" }]}
          />
        </div>
        <Switch label="Tramado" description="Mezcla los escalones con una trama" checked={s.dither} disabled={s.steps === 0} onChange={(v) => set({ dither: v, preset: null })} />
        <Switch label="Oscurecer además de aclarar" description="Sin esto, la luz ambiente nunca baja de 100 %" checked={s.darken} onChange={(v) => set({ darken: v, preset: null })} />
        <Switch
          label="Solo colores de la paleta"
          description={indexed ? "Siempre, en un sprite indexado" : "Elige el color más cercano de la paleta"}
          checked={s.paletteOnly || indexed}
          disabled={indexed}
          onChange={(v) => set({ paletteOnly: v })}
        />
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="text-sm text-text-muted">Volumen</span>
            <Segmented
              size="sm"
              label="Volumen"
              value={s.volume}
              onChange={(v) => set({ volume: v })}
              items={[{ value: "flat", label: "Plano" }, { value: "rounded", label: "Redondeado" }]}
            />
          </div>
          <p className="text-xs text-text-muted">{normals ? "La capa tiene mapa de normales: se usa en vez del volumen." : "Sin mapa de normales, el volumen se calcula de la forma."}</p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5 border-t border-border pt-2">
        <Switch label="Solo dentro de la selección" description={doc.meta.selection ? "Hay una selección" : "Sin selección vale todo el dibujo"} checked={s.selectionOnly} onChange={(v) => set({ selectionOnly: v })} />
        <div className="flex items-center gap-2">
          <span className="text-sm text-text-muted">Poner en</span>
          <Segmented size="sm" label="Dónde se aplica" value={s.scope} onChange={(v) => set({ scope: v })} items={SCOPES} />
        </div>
        <p className="text-xs text-text-muted">
          {s.scope === "layer" ? "Las capas elegidas, en este frame." : s.scope === "frame" ? "Todas las capas de este frame." : "Todas las capas de todos los frames."} Las bloqueadas y las ocultas no cambian.
        </p>
        <Switch label="Como capa nueva" description="Una capa recortada encima, sin tocar el dibujo" checked={s.asLayer} onChange={(v) => set({ asLayer: v })} />
      </div>
      {s.problem && <p role="alert" className="text-sm text-danger">{s.problem}</p>}
    </section>
  );
}

/** En la barra de opciones: lo que más se toca, y Aplicar. */
export function LightBar({ doc }: { doc: Doc }) {
  const s = useLight();
  const l = s.lights[s.sel];
  if (!l) return null;
  const set = (p: Parameters<typeof patchLight>[1]) => patchLight(doc, p);
  return (
    <div className="flex items-center gap-3 @max-[44rem]/bar:gap-2">
      <NumberField label="Intensidad" unit="%" size="sm" width="w-14" value={Math.round(l.intensity * 100)} min={0} max={200} onChange={(v) => set({ intensity: v / 100 })} />
      <NumberField label="Alcance" unit="px" size="sm" width="w-14 @max-[44rem]/bar:w-12" value={Math.round(l.radius)} min={1} max={Math.max(2048, side(doc) * 4)} onChange={(v) => set({ radius: v })} />
      <NumberField label="Altura" unit="px" size="sm" width="w-14 @max-[44rem]/bar:w-12" value={Math.round(l.height)} min={0} max={2048} onChange={(v) => set({ height: v })} />
      <IconButton label="Seguir el ratón" description="El foco elegido va tras el puntero" tooltipSide="bottom" className="@max-[44rem]/bar:hidden" toggle active={s.follow} onClick={() => setLight({ follow: !s.follow })}>
        <Lightbulb size={16} />
      </IconButton>
      <span className="truncate text-sm text-text-muted @max-[56rem]/bar:hidden">Arrastra la esfera; el borde cambia el alcance; ⌥ y arrastrar, la altura.</span>
    </div>
  );
}

/** En la barra de opciones, fuera de lo que se desplaza: se ven siempre. */
export function LightApply() {
  const problem = useLight((s) => s.problem);
  const k = useShortcuts();
  return (
    <div className="flex shrink-0 items-center gap-1 pl-2.5">
      {problem ? <span role="status" className="max-w-48 truncate text-sm text-danger" title={problem}>{problem}</span> : null}
      <Button size="sm" variant="ghost" aria-label="Descartar la luz" title="Descartar (Esc): el dibujo sigue como estaba" onClick={() => discardLight()}>
        <X size={14} aria-hidden /><span className="hidden @min-[44rem]/bar:inline">Descartar</span><kbd className="hidden text-text-muted @min-[48rem]/bar:inline">Esc</kbd>
      </Button>
      <Button size="sm" aria-label="Aplicar la luz" title={`Aplicar (${k("light.apply") || "↩"})`} onClick={() => applyLight()}>
        <Check size={14} aria-hidden /><span className="hidden @min-[36rem]/bar:inline">Aplicar</span><kbd className="hidden opacity-70 @min-[48rem]/bar:inline">↩</kbd>
      </Button>
    </div>
  );
}
