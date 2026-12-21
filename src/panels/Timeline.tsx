/** Timeline (S08): capas × frames, etiquetas, reproducción y papel cebolla (S18). */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, FolderPlus, Grid2x2Plus, Image, Plus, Settings2, Trash2 } from "lucide-react";
import { IconButton } from "../ui/button";
import { NumberField, Segmented, Switch } from "../ui/controls";
import { ContextMenu, Popover } from "../ui/overlays";
import { OnionSkin } from "../ui/icons";
import { LayerList, LayerRow, tagLanes, TimelineGrid, type DemoLayer } from "../ui/editor";
import { blendName, withAlpha } from "../engine/engine";
import { execute, useShortcuts } from "../commands/registry";
import { activeDoc, addFrame, addLayer, chosenCels, chosenLayers, frameSpan, mergeLayers, run, setFrame, setLayer, toggleLayerChoice, useApp, type Doc } from "../state/store";
import { copyCels, copyFrames, copyLayers, duplicateLayers, pasteTimeline } from "../state/clip";
import { selectLayerPixels } from "../state/selection";
import { toImageLayer } from "../state/tiles";
import { useThumbs } from "./thumbs";
import { clickFrame, deleteFrames, dropLayer, foldGroup, groupLayers, inside, layerDrop, loopTag, moveFrames, nudgeFrames, playedTag, playOrder, toggleLoop, ungroupLayers, visibleRows, type LayerDrop } from "../state/timeline";
import { readRig } from "../state/rig";

/** Las marcas del esqueleto bajo los números de frame. */
function rigMarks(doc: Doc): ("key" | "rest" | null)[] | undefined {
  const r = readRig(doc);
  if (!r) return undefined;
  const keys = new Set(r.keys.map((k) => k.frame));
  return doc.meta.frames.map((_, f) => (f === r.rest_frame ? "rest" : keys.has(f) ? "key" : null));
}

/** Altura de las cabeceras y de una fila sin miniaturas (px). */
const ROW = 24;
/** Lado de las celdas: con puntos o con miniaturas. */
const SIDE = { dots: ROW, small: 36, large: 56 } as const;
/** Sangría de cada nivel de grupo (px). */
const INDENT = 12;

/** Capas del motor (0 = abajo) → filas de la lista (arriba primero). */
function rows(doc: Doc): DemoLayer[] {
  const m = doc.meta;
  const cels = new Map(m.cels.map((c) => [`${c.layer}:${c.frame}`, c]));
  return visibleRows(m).map((l) => ({
    id: String(l.id),
    name: l.name,
    kind: l.is_background ? "background" : l.kind,
    depth: l.depth,
    visible: l.visible,
    locked: l.locked,
    continuous: l.continuous,
    collapsed: l.collapsed,
    clip: l.clip,
    onionIgnore: l.onion_ignore,
    blend: l.blend === "normal" ? undefined : blendName(l.blend).toLowerCase(),
    cels: m.frames.map((_, f) => {
      // Un grupo plegado enseña si alguna de sus capas tiene algo.
      if (l.kind === "group") return l.collapsed && m.cels.some((c) => c.frame === f && !c.empty && inside(m, c.layer, l.id)) ? 1 : 0;
      const c = cels.get(`${l.id}:${f}`);
      return !c || c.empty ? 0 : c.linked ? 2 : 1;
    }),
    opacity: m.frames.map((_, f) => Math.round(((cels.get(`${l.id}:${f}`)?.opacity ?? 255) / 255) * 100)),
  }));
}

/**
 * Reproduce dentro de la etiqueta del frame actual (con su dirección) o todos
 * los frames. Si las etiquetas cambian mientras tanto, sigue con las nuevas. Una etiqueta con repeticiones se detiene al terminar la última.
 */
function usePlayback(doc: Doc) {
  const playing = useApp((s) => s.playing);
  const order = useRef<number[]>([]);
  const idx = useRef(0);
  const laps = useRef({ done: 0, limit: 0 });
  const tags = JSON.stringify(doc.meta.tags);
  useEffect(() => {
    if (!playing) return;
    const d = activeDoc()!;
    order.current = playOrder(d);
    idx.current = Math.max(0, order.current.indexOf(d.frame));
    laps.current = { done: 0, limit: playedTag(d)?.repeat ?? 0 };
  }, [playing, tags]);
  useEffect(() => {
    if (!playing) return;
    const ms = doc.meta.frames[doc.frame]?.duration_ms ?? 100;
    const t = setTimeout(() => {
      let next = idx.current + 1;
      if (next >= order.current.length) {
        laps.current.done += 1;
        if (laps.current.limit > 0 && laps.current.done >= laps.current.limit) {
          useApp.setState({ playing: false });
          return;
        }
        next = 0;
      }
      idx.current = next;
      setFrame(order.current[next] ?? 0, true);
    }, ms);
    return () => clearTimeout(t);
  }, [playing, doc.frame, doc.meta.frames]);
}

/** S18: cuántos frames vecinos, su opacidad y el tinte. */
function OnionSettings() {
  const s = useApp();
  const set = useApp.setState;
  return (
    <Popover
      title="Papel cebolla"
      side="top"
      align="end"
      trigger={<IconButton label="Ajustes del papel cebolla" tooltipSide="top" hasMenu><Settings2 size={14} /></IconButton>}
    >
      <div className="flex w-60 flex-col gap-3">
        <Switch label="Mostrar papel cebolla (F3)" checked={s.onion} onChange={(v) => set({ onion: v })} />
        <div className="flex flex-col items-end gap-2">
          <NumberField label="Frames antes" value={s.onionPrev} min={0} max={8} onChange={(v) => set({ onionPrev: v, onion: true })} />
          <NumberField label="Frames después" value={s.onionNext} min={0} max={8} onChange={(v) => set({ onionNext: v, onion: true })} />
          <NumberField label="Opacidad del más cercano" value={s.onionOpacity} min={5} max={100} unit="%" onChange={(v) => set({ onionOpacity: v })} />
        </div>
        <Switch
          label="Teñir los frames vecinos"
          description={s.onionSwap ? "Azul los anteriores y rojo los siguientes." : "Rojo los anteriores y azul los siguientes."}
          checked={s.onionTint}
          onChange={(v) => set({ onionTint: v, onion: true })}
        />
        {s.onionTint && (
          <Segmented
            size="sm"
            label="Colores del tinte"
            value={s.onionSwap ? "swap" : "normal"}
            onChange={(v) => set({ onionSwap: v === "swap" })}
            items={[{ value: "normal", label: "Antes rojo" }, { value: "swap", label: "Antes azul" }]}
          />
        )}
        <p className="text-xs text-text-muted">Para que una capa no salga en el papel cebolla, actívalo en su menú o en sus propiedades.</p>
      </div>
    </Popover>
  );
}

/** Qué enseñan las celdas. */
function CellSettings() {
  const cells = useApp((s) => s.cells);
  return (
    <Popover title="Celdas de la timeline" side="top" align="end" trigger={<IconButton label="Miniaturas" tooltipSide="top" hasMenu><Image size={14} /></IconButton>}>
      <div className="flex flex-col gap-2">
        <Segmented
          size="sm"
          label="Celdas"
          value={cells}
          onChange={(v) => useApp.setState({ cells: v })}
          items={[{ value: "dots", label: "Puntos" }, { value: "small", label: "Pequeñas" }, { value: "large", label: "Grandes" }]}
        />
        <p className="text-xs text-text-muted">Con miniaturas, cada celda enseña lo que hay dibujado en ella.</p>
      </div>
    </Popover>
  );
}

export function Timeline({ doc }: { doc: Doc }) {
  const k = useShortcuts();
  const layers = useMemo(() => rows(doc), [doc]);
  const onion = useApp((s) => s.onion);
  usePlayback(doc);
  const cells = useApp((s) => s.cells);
  const side = SIDE[cells];
  const grid = useRef<HTMLDivElement>(null);
  useThumbs(grid, doc, cells === "dots" ? 0 : side);
  const n = doc.meta.frames.length;
  const props = (id: number, p: object) => run((d) => d.engine.layer_set(id, JSON.stringify(p)));
  const openProps = (id: number) => useApp.setState({ dialog: { kind: "layer", layerId: id } });

  /* Arrastrar capas: dónde caería. */
  const list = useRef<HTMLDivElement>(null);
  const [layerTo, setLayerTo] = useState<LayerDrop | null>(null);
  const startLayerDrag = (e: React.PointerEvent, id: number, kind: DemoLayer["kind"]) => {
    if (e.button !== 0 || kind === "background" || (e.target as HTMLElement).closest("[aria-pressed],[aria-expanded]")) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let dragging = false;
    const to = (ev: PointerEvent) => {
      const r = list.current!.getBoundingClientRect();
      return layerDrop(doc.meta, id, (ev.clientY - r.top) / side, Math.round((ev.clientX - x0) / INDENT));
    };
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.abs(ev.clientY - y0) > 4) dragging = true;
      if (dragging) setLayerTo(to(ev));
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setLayerTo(null);
      if (!dragging) return;
      window.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
      dropLayer(id, to(ev));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const [a, b] = frameSpan(doc);
  const several = b > a;
  const loop = loopTag(doc);
  const clip = useApp((s) => s.timelineClip);
  const hasBackground = doc.meta.layers.some((l) => l.is_background);
  const chosen = chosenLayers(doc);
  const visibleImages = doc.meta.layers.filter((l) => l.kind === "image" && l.visible).length;
  /** Hay una capa hermana debajo con la que combinarla (o a la que recortarla). */
  const hasBelow = (id: number) => {
    const ls = doc.meta.layers;
    const i = ls.findIndex((l) => l.id === id);
    return ls.slice(0, i).some((o) => o.parent === ls[i].parent && o.kind === "image");
  };
  /** El cel de la capa activa en el frame f comparte imagen con un vecino. */
  const linkedHere = (f: number) => doc.meta.cels.some((c) => c.layer === doc.layer && c.linked && (c.frame === f || c.frame === f + 1));
  const frameMenu = (f: number) => {
    // Fuera de la selección, el menú actúa sobre ese frame: primero se pasa a él.
    const inSel = f >= a && f <= b;
    const span = inSel ? [a, b] : [f, f];
    const many = span[1] > span[0];
    const on = (fn: () => void) => () => {
      if (!inSel) setFrame(f);
      fn();
    };
    return [
      { label: many ? "Duración de los frames…" : "Duración del frame…", shortcut: k("frame.properties"), onSelect: on(() => useApp.setState({ dialog: { kind: "frame" } })) },
      { label: many ? "Nueva etiqueta con estos frames…" : "Nueva etiqueta desde aquí…", shortcut: k("tag.new"), onSelect: on(() => useApp.setState({ dialog: { kind: "tag" } })) },
      many && !(loop?.from === span[0] && loop.to === span[1])
        ? { label: "Sección de loop con estos frames", shortcut: k("tag.loop"), onSelect: on(toggleLoop) }
        : { label: "Quitar la sección de loop", shortcut: k("tag.loop"), disabled: !loop, onSelect: on(toggleLoop) },
      { label: "Nuevo frame", shortcut: k("frame.new"), onSelect: on(() => addFrame(true)) },
      "separator" as const,
      { label: many ? `Copiar ${span[1] - span[0] + 1} frames` : "Copiar frame", onSelect: on(copyFrames) },
      { label: clip?.kind === "frames" ? `Pegar detrás ${clip.what}` : "Pegar frames detrás", disabled: clip?.kind !== "frames", onSelect: on(pasteTimeline) },
      "separator" as const,
      { label: "Duplicar el cel en el frame siguiente", onSelect: on(() => execute("cel.copyNext")) },
      { label: "Vincular los cels de estos frames", disabled: !many, onSelect: on(() => execute("cel.link")) },
      { label: "Desvincular el cel", disabled: !linkedHere(f), onSelect: on(() => execute("cel.unlink")) },
      "separator" as const,
      { label: "Mover a la izquierda", disabled: span[0] === 0, onSelect: on(() => nudgeFrames(-1)) },
      { label: "Mover a la derecha", disabled: span[1] === n - 1, onSelect: on(() => nudgeFrames(1)) },
      "separator" as const,
      { label: many ? `Borrar ${span[1] - span[0] + 1} frames` : "Borrar frame", danger: true, disabled: span[1] - span[0] + 1 >= n, onSelect: on(deleteFrames) },
    ];
  };
  const celMenu = (layer: string, f: number) => {
    const id = Number(layer);
    const inSel = f >= a && f <= b && chosen.includes(id);
    const count = inSel ? (b - a + 1) * chosen.length : 1;
    const on = (fn: () => void) => () => {
      if (!inSel) {
        setLayer(id);
        setFrame(f);
      }
      fn();
    };
    return [
      { label: count > 1 ? `Copiar ${count} cels` : "Copiar cel", onSelect: on(copyCels) },
      { label: clip?.kind === "cels" ? `Pegar aquí ${clip.what}` : "Pegar cels aquí", disabled: clip?.kind !== "cels", onSelect: on(pasteTimeline) },
      "separator" as const,
      { label: count > 1 ? `Transformar ${count} cels` : "Transformar el cel", shortcut: k("edit.transform"), onSelect: on(() => execute("edit.transform")) },
      { label: "Duplicar el cel en el frame siguiente", onSelect: on(() => execute("cel.copyNext")) },
      "separator" as const,
      { label: count > 1 ? "Opacidad de los cels…" : "Opacidad del cel…", disabled: doc.meta.layers.some((l) => l.id === id && l.is_background) || (inSel ? !chosenCels(doc).length : !doc.meta.cels.some((c) => c.layer === id && c.frame === f && !c.empty)), onSelect: on(() => execute("cel.properties")) },
    ];
  };
  const tagMenu = (i: number) => [
    { label: "Propiedades…", onSelect: () => useApp.setState({ dialog: { kind: "tag", index: i } }) },
    "separator" as const,
    { label: "Borrar etiqueta", danger: true, onSelect: () => run((d) => d.engine.tag_remove(i)) },
  ];

  return (
    <div data-guide="timeline" className={`flex shrink-0 ${cells === "large" ? "h-60" : "h-44"} border-t border-border bg-surface`}>
      <div className="flex w-52 shrink-0 flex-col border-r border-border">
        {/* Tan alto como las filas de etiquetas, para que las capas casen con sus celdas. */}
        <div className="flex shrink-0 items-start justify-end pr-1" style={{ height: tagLanes(doc.meta.tags).count * ROW }}>
          <CellSettings />
          <IconButton label="Papel cebolla" shortcut={k("view.onion")} tooltipSide="top" toggle active={onion} onClick={() => useApp.setState({ onion: !onion })}><OnionSkin size={14} /></IconButton>
          <OnionSettings />
        </div>
        <div className="flex h-6 shrink-0 items-center justify-between pr-1 pl-2 shadow-[inset_0_-1px_0_var(--color-border)]">
          <span className="text-xs text-text-muted">Capas</span>
          <span className="flex">
            <IconButton label="Nueva capa" shortcut={k("layer.new")} tooltipSide="top" onClick={addLayer}><Plus size={13} /></IconButton>
            <IconButton label="Nueva capa de tiles…" shortcut={k("layer.newTilemap")} tooltipSide="top" onClick={() => execute("layer.newTilemap")}><Grid2x2Plus size={13} /></IconButton>
            <IconButton label="Agrupar capas" shortcut={k("layer.group")} tooltipSide="top" onClick={groupLayers}><FolderPlus size={13} /></IconButton>
            <IconButton label="Subir capa" tooltipSide="top" onClick={() => run((d) => d.engine.layer_move(d.layer, 1))}><ArrowUp size={13} /></IconButton>
            <IconButton label="Bajar capa" tooltipSide="top" onClick={() => run((d) => d.engine.layer_move(d.layer, -1))}><ArrowDown size={13} /></IconButton>
            <IconButton label="Borrar capa" tooltipSide="top" onClick={() => run((d) => d.engine.layer_remove(d.layer))}><Trash2 size={13} /></IconButton>
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div ref={list} className="relative">
            <LayerList>
              {layers.map((l) => {
                const id = Number(l.id);
                const many = chosen.length > 1 && chosen.includes(id);
                /** Sobre las elegidas si es una de ellas; si no, sobre esta. */
                const on = (fn: () => void) => () => {
                  if (!chosen.includes(id)) setLayer(id);
                  fn();
                };
                return (
                  <ContextMenu key={l.id} items={[
                    { label: "Propiedades…", shortcut: k("layer.properties"), onSelect: () => openProps(id) },
                    { label: "Seleccionar sus píxeles", shortcut: "⌘clic", onSelect: () => selectLayerPixels(id), disabled: l.kind === "group" || l.kind === "reference" },
                    "separator",
                    { label: many ? `Copiar ${chosen.length} capas` : l.kind === "group" ? "Copiar el grupo" : "Copiar capa", onSelect: on(copyLayers) },
                    { label: clip?.kind === "layers" ? `Pegar encima ${clip.what}` : "Pegar capas encima", disabled: clip?.kind !== "layers", onSelect: on(pasteTimeline) },
                    { label: many ? `Duplicar ${chosen.length} capas` : l.kind === "group" ? "Duplicar el grupo" : "Duplicar capa", shortcut: k("layer.duplicate"), onSelect: on(duplicateLayers) },
                    { label: "Nueva capa de tiles encima…", shortcut: k("layer.newTilemap"), onSelect: () => { setLayer(id); execute("layer.newTilemap"); } },
                    "separator",
                    { label: "Ver solo esta capa", shortcut: "⌥clic en el ojo", onSelect: () => run((d) => d.engine.layer_solo(id)) },
                    { label: "Ignorar en el papel cebolla", checked: !!l.onionIgnore, disabled: l.kind === "group" || l.kind === "reference", onSelect: () => props(id, { onion_ignore: !l.onionIgnore }) },
                    { label: many ? `Agrupar las ${chosen.length} capas elegidas` : "Agrupar", shortcut: k("layer.group"), disabled: l.kind === "background" && chosen.length < 2, onSelect: on(groupLayers) },
                    ...(l.kind === "group" || l.depth ? [{ label: "Desagrupar", shortcut: k("layer.ungroup"), onSelect: () => ungroupLayers(id) }] : []),
                    { label: "Recortar a la capa de abajo", shortcut: k("layer.clip"), checked: !!l.clip, disabled: (l.kind !== "image" && l.kind !== "tilemap") || !hasBelow(id), onSelect: () => props(id, { clip: !l.clip }) },
                    "separator",
                    many
                      ? { label: `Combinar las ${chosen.length} capas elegidas`, shortcut: k("layer.merge"), onSelect: () => mergeLayers("auto") }
                      : l.kind === "group" ? { label: "Combinar el grupo en una capa", shortcut: k("layer.merge"), onSelect: () => { setLayer(id); mergeLayers("auto"); } }
                      : { label: "Combinar hacia abajo", shortcut: k("layer.merge"), disabled: (l.kind !== "image" && l.kind !== "tilemap") || !hasBelow(id), onSelect: () => { setLayer(id); mergeLayers("down"); } },
                    { label: "Combinar las capas visibles", shortcut: k("layer.mergeVisible"), disabled: visibleImages < 2, onSelect: () => mergeLayers("visible") },
                    "separator",
                    { label: "Subir", onSelect: () => run((d) => d.engine.layer_move(id, 1)), disabled: l.kind === "background" },
                    { label: "Bajar", onSelect: () => run((d) => d.engine.layer_move(id, -1)), disabled: l.kind === "background" },
                    l.kind === "background"
                      ? { label: "Convertir en capa normal", onSelect: () => run((d) => d.engine.background_to_layer(id)) }
                      : { label: "Convertir en fondo", disabled: l.kind === "group" || l.kind === "reference" || l.kind === "tilemap" || !!l.depth || hasBackground, onSelect: () => run((d) => d.engine.layer_to_background(id, withAlpha(useApp.getState().bg))) },
                    l.kind === "tilemap"
                      ? { label: "Convertir en capa normal", onSelect: () => { setLayer(id); toImageLayer(); } }
                      : { label: "Convertir en capa de tiles…", shortcut: k("layer.toTilemap"), disabled: l.kind !== "image", onSelect: () => { setLayer(id); execute("layer.toTilemap"); } },
                    "separator",
                    { label: l.kind === "group" ? "Borrar el grupo y sus capas" : "Borrar capa", danger: true, onSelect: () => run((d) => d.engine.layer_remove(id)) },
                  ]}>
                    <div onPointerDown={(e) => startLayerDrag(e, id, l.kind)} title={l.kind === "background" ? undefined : "Arrastra para reordenar o meterla en un grupo"}>
                      <LayerRow
                        layer={l}
                        height={side}
                        active={doc.layer === id}
                        chosen={many}
                        onSelect={() => setLayer(id)}
                        onToggleChoice={() => toggleLayerChoice(id)}
                        onSelectPixels={() => selectLayerPixels(id)}
                        onSolo={() => run((d) => d.engine.layer_solo(id))}
                        onFold={(v) => foldGroup(id, v)}
                        onOpenProperties={() => openProps(id)}
                        onChange={(x) => props(id, { visible: x.visible, locked: x.locked, continuous: x.continuous })}
                      />
                    </div>
                  </ContextMenu>
                );
              })}
            </LayerList>
            {layerTo && ("into" in layerTo
              ? <span aria-hidden className="pointer-events-none absolute right-0 left-0 z-10 rounded-xs ring-2 ring-focus ring-inset" style={{ top: layerTo.row * side, height: side }} />
              : <span aria-hidden className="pointer-events-none absolute right-0 z-10 h-0.5 -translate-y-1/2 bg-focus" style={{ top: layerTo.gap * side, left: 72 + layerTo.depth * INDENT }} />)}
          </div>
        </div>
      </div>
      <div ref={grid} className="min-w-0 flex-1 overflow-auto">
        <TimelineGrid
          side={side}
          onCelOpen={() => execute("cel.properties")}
          layers={layers}
          frames={n}
          currentFrame={doc.frame}
          activeLayer={String(doc.layer)}
          onPick={(l, f) => { setLayer(Number(l)); setFrame(f); }}
          onAddFrame={() => addFrame(true)}
          addFrameKeys={k("frame.new")}
          tags={doc.meta.tags}
          range={several ? [a, b] : null}
          durations={doc.meta.frames.map((f) => f.duration_ms)}
          marks={rigMarks(doc)}
          onFrameClick={clickFrame}
          frameMenu={frameMenu}
          celMenu={celMenu}
          onMoveFrames={moveFrames}
          onTagOpen={(i) => useApp.setState({ dialog: { kind: "tag", index: i } })}
          tagMenu={tagMenu}
        />
      </div>
    </div>
  );
}
