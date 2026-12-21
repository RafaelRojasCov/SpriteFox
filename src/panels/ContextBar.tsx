/** Barra de contexto (S06): opciones de la herramienta activa, rejillas y papel cebolla. */
import { floatTurn, setFloatTurn } from "../state/floatTurn";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, CircleHelp, Contrast, Droplet, FlipHorizontal2, Focus, Grid3x3, PictureInPicture2, SlidersHorizontal, SquaresExclude, SquaresIntersect, SquaresSubtract, SquaresUnite, Stamp, X } from "lucide-react";
import { useShortcuts } from "../commands/registry";
import { Button, IconButton } from "../ui/button";
import { Checkbox, NumberField, Segmented, Slider, Switch } from "../ui/controls";
import { Popover } from "../ui/overlays";
import { CircleFilled, Dither, LineBrush, OnionSkin, PixelPerfect, Silhouette, SquareFilled } from "../ui/icons";
import { brush_offsets } from "../engine/engine";
import { isSelectTool, useApp, type AppState, type Doc } from "../state/store";
import { brushCanvas, brushFromSelection, brushName, brushSizeText, currentBrush, pickBrush, sameBrush, toggleSaved, type BrushImage, type SavedBrush } from "../state/brushes";
import { cancelFloating, commitFloating, editFrames, inFrames, invertColors, setFloating, toggleMagicSelect } from "../state/selection";
import { setPreview } from "../state/preview";
import { activeReference } from "../state/reference";
import { refresh } from "../state/store";
import { SUBGRID_MIN_CELL } from "./CanvasView";
import { FitCanvas } from "./FitCanvas";
import { RampChip, RampPanel } from "./Shading";
import { PenPopover } from "./PenPopover";
import { LightApply, LightBar } from "./LightPanel";
import { readRig } from "../state/rig";

const toolName: Record<string, string> = {
  pencil: "lápiz", eraser: "borrador", pipette: "cuentagotas", bucket: "bote de pintura", line: "línea", curve: "curva",
  rectangle: "rectángulo", light: "luz", bones: "huesos", ellipse: "elipse", contour: "contorno", polygon: "polígono", marquee: "selección rectangular", lasso: "lazo", wand: "varita mágica", gradient: "degradado", move: "mover", hand: "mano", zoom: "zoom",
};

function BonesHint({ doc }: { doc: Doc }) {
  const rig = readRig(doc);
  const text = !rig
    ? "Este sprite no tiene esqueleto: créalo con «Esqueleto…» (⌘K)."
    : doc.frame === rig.rest_frame
      ? "Pose de reposo: arrastra para mover articulaciones"
      : "Arrastra una pieza para girarla (de 15° en 15°; con ⇧, de 1°). Con ⌥, muévela. ← → giran, Tab elige otra pieza.";
  return <span className="truncate text-sm text-text-muted">{text}</span>;
}

function Sep() {
  return <div aria-hidden className="h-4 w-px shrink-0 bg-border" />;
}

function GridPopover({ doc }: { doc: Doc }) {
  const k = useShortcuts();
  const grid = useApp((s) => s.grid);
  const tiled = useApp((s) => s.tiled);
  const sub = doc.meta.subdivision;
  const setGrid = (patch: Partial<typeof grid>) => useApp.setState((s) => ({ grid: { ...s.grid, ...patch } }));
  const subFrom = SUBGRID_MIN_CELL * sub * 100;
  const subHidden = sub > 1 && grid.sub && doc.zoom * 100 < subFrom;
  return (
    <Popover
      title="Rejillas"
      align="end"
      trigger={<IconButton label="Rejillas" shortcut={k("view.grids")} tooltipSide="bottom" active={grid.show || grid.pixel || (sub > 1 && grid.sub)} toggle><Grid3x3 size={16} /></IconButton>}
    >
      <div className="flex flex-col gap-3">
        <Switch label="Celdas" description="Una línea marcada cada pocos píxeles" checked={grid.show} onChange={(v) => setGrid({ show: v })} />
        <NumberField label="Tamaño de celda" unit="px" value={grid.size} min={1} max={256} size="sm" onChange={(v) => setGrid({ size: v })} disabled={!grid.show && !grid.snap} />
        <Switch label="Ajustar a las celdas" description="Seleccionar, mover, escalar y dibujar formas, de celda en celda" checked={grid.snap} onChange={(v) => setGrid({ snap: v })} />
        <div className="h-px bg-border" />
        <Switch label="Píxeles" description="Una línea entre cada píxel, desde 400 %" checked={grid.pixel} onChange={(v) => setGrid({ pixel: v })} />
        <div className="h-px bg-border" />
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-base">Subdivisión</p>
            <p className="text-sm text-text-muted">{sub === 1 ? "Ninguna" : `Cada píxel tiene ${sub}×${sub} sub-píxeles`}</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => useApp.setState({ dialog: { kind: "resolution" } })}>Cambiar…</Button>
        </div>
        {sub > 1 && (
          <Switch
            label="Sub-píxeles"
            description={subHidden ? `Oculta a este zoom: se ve desde ${subFrom} %` : "Punteada, dentro de cada píxel"}
            checked={grid.sub}
            onChange={(v) => setGrid({ sub: v })}
          />
        )}
        <div className="h-px bg-border" />
        <div className="flex flex-col gap-1.5">
          <p className="text-base">Modo mosaico</p>
          <Segmented
            size="sm"
            label="Modo mosaico"
            value={tiled}
            onChange={(v) => useApp.setState({ tiled: v })}
            items={[{ value: "off", label: "No" }, { value: "x", label: "Horizontal" }, { value: "y", label: "Vertical" }, { value: "both", label: "Ambos" }]}
          />
          <p className="text-sm text-text-muted">Repite el sprite para cuidar las uniones</p>
        </div>
      </div>
    </Popover>
  );
}

const SHAPES = [
  { value: "square", label: "Cuadrado", icon: SquareFilled },
  { value: "circle", label: "Redondo", icon: CircleFilled },
  { value: "line", label: "Línea", icon: LineBrush },
] as const;

/** El dibujo de un pincel, ampliado hasta `box` px. */
function BrushDrawing({ image, box }: { image: BrushImage; box: number }) {
  const k = box / Math.max(image.w, image.h);
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-sm bg-bg" style={{ width: box, height: box }}>
      <img alt="" src={brushCanvas(image).toDataURL()} draggable={false} style={{ width: image.w * k, height: image.h * k, imageRendering: "pixelated" }} />
    </span>
  );
}

/** Vista previa del pincel: cada celda es una unidad (píxel o sub-píxel). */
function BrushPreview({ shape, size, angle, box = 112 }: { shape: string; size: number; angle: number; box?: number }) {
  const cells = brush_offsets(shape, size, angle);
  const span = Math.max(size, 3);
  const cell = box / span;
  const o = Math.floor((span - 1) / 2);
  const rects = [];
  for (let i = 0; i < cells.length; i += 2) {
    rects.push(<rect key={i} x={(cells[i] + o) * cell} y={(cells[i + 1] + o) * cell} width={cell} height={cell} />);
  }
  return (
    <svg
      role="img"
      aria-label={`Vista previa: ${cells.length / 2} ${cells.length === 2 ? "unidad" : "unidades"}`}
      width={box}
      height={box}
      viewBox={`0 0 ${box} ${box}`}
      className="shrink-0 rounded-sm bg-bg"
    >
      <g className="fill-text" shapeRendering="crispEdges">{rects}</g>
    </svg>
  );
}

/** Los pinceles guardados: un clic y se usan. */
function SavedBrushes() {
  const s = useApp();
  const now = currentBrush(s);
  const saved = s.brushes.some((b) => sameBrush(b, now));
  const thumb = (b: SavedBrush) => (b.image ? <BrushDrawing image={b.image} box={24} /> : <BrushPreview shape={b.shape} size={b.size} angle={b.angle} box={24} />);
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <p className="text-sm text-text-muted">Guardados</p>
      {s.brushes.length ? (
        <div role="group" aria-label="Pinceles guardados" className="-m-1 flex max-h-28 flex-wrap gap-1 overflow-y-auto p-1">
          {s.brushes.map((b) => {
            const name = brushName(b);
            const on = sameBrush(b, now);
            return (
              <button
                key={b.image ? `${name} ${b.image.sub} ${b.image.data}` : name}
                type="button"
                aria-label={name}
                title={name}
                aria-pressed={on}
                onClick={() => pickBrush(b)}
                className={`inline-flex size-8 items-center justify-center rounded-sm hover:bg-surface-hover ${on ? "bg-surface-selected ring-1 ring-text ring-inset" : ""}`}
              >
                <span aria-hidden className="inline-flex">{thumb(b)}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-text-muted">Guarda aquí los que más uses. También puedes hacer uno con lo que tengas seleccionado.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={toggleSaved}>{saved ? "Quitar este" : "Guardar este"}</Button>
        <Button size="sm" variant="ghost" onClick={brushFromSelection}>De la selección</Button>
      </div>
    </div>
  );
}

/** Tipo de pincel (S12): forma, tamaño y, para la línea, el ángulo. */
function BrushPopover({ unit }: { unit: string }) {
  const shape = useApp((s) => s.brushShape);
  const size = useApp((s) => s.brushSize);
  const angle = useApp((s) => s.brushAngle);
  const image = useApp((s) => s.brushImage);
  const pattern = useApp((s) => s.brushPattern);
  const set = useApp.setState;
  const cur = image ? { label: "Dibujo", icon: Stamp } : SHAPES.find((x) => x.value === shape)!;
  const Icon = cur.icon;
  return (
    <Popover
      title="Tipo de pincel"
      trigger={<IconButton label={`Tipo de pincel: ${cur.label.toLowerCase()}`} tooltipSide="bottom"><Icon size={14} /></IconButton>}
    >
      <div className="flex flex-col gap-3">
        <Segmented
          size="sm"
          label="Forma"
          value={image ? "" : shape}
          onChange={(v) => v && set({ brushShape: v, brushImage: null })}
          items={SHAPES.map(({ value, label }) => ({ value, label }))}
        />
        <div className="flex items-start gap-3">
          {image ? <BrushDrawing image={image} box={112} /> : <BrushPreview shape={shape} size={size} angle={angle} />}
          <p className="text-xs text-text-muted">
            {image ? `Un dibujo de ${brushSizeText(image)} píxeles. Pinta con sus colores; el borrador quita su silueta.` : shape === "line" ? "Un trazo recto girado: el grosor cambia con la dirección, como una pluma de punta plana." : shape === "circle" ? "Redondo desde 3 de tamaño; por debajo, igual que el cuadrado." : "Un bloque del tamaño elegido."}
          </p>
        </div>
        {image ? (
          <Switch label="Fijar el dibujo al lienzo" description="Se repite como un azulejo, y el pincel lo va descubriendo" checked={pattern} onChange={(v) => set({ brushPattern: v })} />
        ) : <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
          <span aria-hidden className="text-sm text-text-muted">Tamaño</span>
          <Slider label="Tamaño" value={size} max={64} onChange={(v) => set({ brushSize: Math.max(1, v) })} />
          <NumberField label="Tamaño" hideLabel size="sm" width="w-16" value={size} min={1} max={64} unit={unit === "pixel" ? "px" : "sub"} onChange={(v) => set({ brushSize: v })} />
          {shape === "line" && (
            <>
              <span aria-hidden className="text-sm text-text-muted">Ángulo</span>
              <Slider label="Ángulo" value={angle} max={180} onChange={(v) => set({ brushAngle: v })} />
              <NumberField label="Ángulo" hideLabel size="sm" width="w-16" value={angle} min={0} max={180} unit="°" onChange={(v) => set({ brushAngle: v })} />
            </>
          )}
        </div>}
        <SavedBrushes />
      </div>
    </Popover>
  );
}

const INKS = [
  { value: "compose", label: "Componer", text: "El color se mezcla con lo de debajo según su transparencia." },
  { value: "replace", label: "Reemplazar", text: "Copia el color y su transparencia tal cual: puede dejar el píxel semitransparente." },
  { value: "lock_alpha", label: "Bloquear alfa", text: "Solo pinta donde ya hay color, y cada píxel conserva su transparencia. Útil para sombrear sin salirse." },
  { value: "shade", label: "Sombrear", text: "Cada píxel pasa al siguiente color de una rampa, uno por trazo. Con el clic derecho, al anterior. Los demás colores no cambian." },
] as const;

/** Tinta: cómo se combina el color con lo que ya hay. */
function InkPopover({ doc }: { doc: Doc }) {
  const ink = useApp((s) => s.ink);
  const cur = INKS.find((x) => x.value === ink)!;
  return (
    <Popover title="Tinta" width="w-90" trigger={<IconButton label={`Tinta: ${cur.label.toLowerCase()}`} tooltipSide="bottom" active={ink !== "compose"} toggle><Droplet size={15} /></IconButton>}>
      <div className="flex flex-col gap-2">
        <Segmented size="sm" label="Tinta" value={ink} onChange={(v) => useApp.setState({ ink: v })} items={INKS.map(({ value, label }) => ({ value, label }))} />
        <p className="text-sm text-text-muted" aria-live="polite">{cur.text}</p>
        {ink === "shade" && <RampPanel doc={doc} />}
      </div>
    </Popover>
  );
}

/** Simetría (S13): ejes vertical y horizontal, que se arrastran desde el borde del lienzo, y en diagonal por donde se cruzan. */
function SymmetryPopover() {
  const k = useShortcuts();
  const sym = useApp((s) => s.symmetry);
  const setSym = (p: Partial<typeof sym>) => useApp.setState((s) => ({ symmetry: { ...s.symmetry, ...p } }));
  const active = [sym.h && "izquierda-derecha", sym.v && "arriba-abajo", sym.down && "diagonal ↘", sym.up && "diagonal ↗"].filter(Boolean);
  const on = active.length > 0;
  return (
    <Popover
      title="Simetría"
      trigger={<IconButton label={on ? `Simetría: ${active.join(", ").replace(/, ([^,]+)$/, " y $1")}` : "Simetría: apagada"} tooltipSide="bottom" active={on} toggle><FlipHorizontal2 size={15} /></IconButton>}
    >
      <div className="flex flex-col gap-3">
        <Switch label="De izquierda a derecha" description={["Eje vertical", k("view.symmetryH")].filter(Boolean).join(" · ")} checked={sym.h} onChange={(v) => setSym({ h: v })} />
        <Switch label="De arriba abajo" description={["Eje horizontal", k("view.symmetryV")].filter(Boolean).join(" · ")} checked={sym.v} onChange={(v) => setSym({ v: v })} />
        <Switch label="En diagonal ↘" description={["Eje a 45°", k("view.symmetryDown")].filter(Boolean).join(" · ")} checked={sym.down} onChange={(v) => setSym({ down: v })} />
        <Switch label="En diagonal ↗" description={["Eje a 45°", k("view.symmetryUp")].filter(Boolean).join(" · ")} checked={sym.up} onChange={(v) => setSym({ up: v })} />
        {(sym.down || sym.up) && (sym.h || sym.v) && <p className="text-sm text-text-muted">Con una diagonal y otro eje, cada trazo se repite ocho veces.</p>}
        <p className="text-sm text-text-muted">{sym.down || sym.up ? "Las diagonales pasan por el cruce de los otros dos ejes, estén o no encendidos. " : ""}Para mover un eje, arrastra su marca en el borde del lienzo: encaja en cada medio píxel.</p>
        <Button size="sm" variant="ghost" disabled={sym.x === null && sym.y === null} onClick={() => setSym({ x: null, y: null })}>Centrar los ejes</Button>
      </div>
    </Popover>
  );
}

/** Opciones del bote o de la varita que no caben en la barra. */
function AreaPopover({ title, layersText, value, onChange }: {
  title: string;
  layersText: string;
  value: Pick<AppState["wand"], "diagonal" | "allLayers" | "stopAtGrid">;
  onChange: (p: Partial<AppState["wand"]>) => void;
}) {
  const size = useApp((s) => s.grid.size);
  const n = [value.diagonal, value.allLayers, value.stopAtGrid].filter(Boolean).length;
  return (
    <Popover title={title} trigger={<IconButton label={n ? `${title}: ${n} activas` : title} tooltipSide="bottom" active={n > 0} toggle><SlidersHorizontal size={15} /></IconButton>}>
      <div className="flex flex-col gap-3">
        <Switch label="También en diagonal" description="Cruza entre píxeles que solo se tocan por la esquina (8 vecinos)" checked={value.diagonal} onChange={(v) => onChange({ diagonal: v })} />
        <Switch label="Mirar todas las capas" description={layersText} checked={value.allLayers} onChange={(v) => onChange({ allLayers: v })} />
        <Switch label="Parar en la celda" description={`No sale de la celda de la rejilla (${size} px) donde haces clic`} checked={value.stopAtGrid} onChange={(v) => onChange({ stopAtGrid: v })} />
      </div>
    </Popover>
  );
}

const DITHERS = [
  { value: "0", label: "Sin tramado", text: "Los colores se mezclan poco a poco. En un sprite indexado, cada paso cae en el color más parecido de la paleta." },
  { value: "2", label: "2×2", text: "Solo los dos colores, en un patrón de 4 intensidades: el más marcado." },
  { value: "4", label: "4×4", text: "Solo los dos colores, en un patrón de 16 intensidades." },
  { value: "8", label: "8×8", text: "Solo los dos colores, en un patrón de 64 intensidades: el más suave." },
] as const;

/** Tramado del degradado (Bayer). */
function DitherPopover() {
  const g = useApp((s) => s.gradient);
  const cur = DITHERS.find((x) => x.value === String(g.dither))!;
  return (
    <Popover title="Tramado" trigger={<IconButton label={`Tramado: ${g.dither ? cur.label : "ninguno"}`} tooltipSide="bottom" active={g.dither > 0} toggle><Dither size={15} /></IconButton>}>
      <div className="flex flex-col gap-2">
        <Segmented
          size="sm"
          label="Tramado"
          value={cur.value}
          onChange={(v) => useApp.setState({ gradient: { ...g, dither: Number(v) as typeof g.dither } })}
          items={DITHERS.map(({ value, label }) => ({ value, label }))}
        />
        <p className="text-sm text-text-muted" aria-live="polite">{cur.text}</p>
      </div>
    </Popover>
  );
}

/** Las opciones de la herramienta. Si no caben se desplazan de lado, y se desvanecen por donde siguen. */
function Options({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ before: false, after: false });
  const look = useCallback(() => {
    const el = box.current!;
    const now = { before: el.scrollLeft > 1, after: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 };
    setMore((m) => (m.before === now.before && m.after === now.after ? m : now));
  }, []);
  // Sin lista de dependencias: con otra herramienta, o al cambiar una opción, miden otra cosa.
  useLayoutEffect(look);
  useEffect(() => {
    const ro = new ResizeObserver(look);
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, [look]);
  const mask = `linear-gradient(to right, transparent, black ${more.before ? "2rem" : "0"}, black calc(100% - ${more.after ? "2rem" : "0rem"}), transparent)`;
  return (
    <div ref={box} onScroll={look} className="flex h-full min-w-0 flex-1 items-center gap-3 overflow-x-auto px-2.5" style={more.before || more.after ? { maskImage: mask } : undefined}>
      {children}
    </div>
  );
}

export function ContextBar({ doc }: { doc: Doc }) {
  const k = useShortcuts();
  const s = useApp();
  const sub = doc.meta.subdivision;
  const unit = sub === 1 ? "pixel" : s.unit;
  const t = s.tool;
  const drawing = t === "pencil" || t === "eraser";
  const frames = inFrames(doc).trim().replace(/^e/, "E");
  const closed = t === "contour" || t === "polygon";
  const shape = t === "line" || t === "curve" || t === "rectangle" || t === "ellipse" || closed;
  const shading = s.ink === "shade" && (drawing || shape) && t !== "eraser";
  const set = useApp.setState;
  const selecting = isSelectTool(t);
  const setWand = (p: Partial<AppState["wand"]>) => set({ wand: { ...s.wand, ...p } });
  const setGradient = (p: Partial<AppState["gradient"]>) => set({ gradient: { ...s.gradient, ...p } });

  // Con algo flotando la barra va llena: solo el icono, para que quepa lo demás.
  const invert = doc.meta.floating ? (
    <IconButton label="Invertir colores" shortcut={k("edit.invertColors")} description="Cambia cada color por su contrario" tooltipSide="bottom" onClick={invertColors}>
      <Contrast size={15} />
    </IconButton>
  ) : doc.meta.selection && (
    <Button size="sm" variant="ghost" className="shrink-0" onClick={invertColors} title="Cambia cada color de lo seleccionado por su contrario">
      <Contrast size={14} aria-hidden />Invertir colores <kbd className="text-text-muted">{k("edit.invertColors")}</kbd>
    </Button>
  );

  return (
    <div role="toolbar" aria-label={`Opciones de ${toolName[t]}`} className="@container/bar flex h-9 shrink-0 items-center border-b border-l border-border bg-surface">
      <Options>
      {selecting && (
        <>
          <Segmented
            size="sm"
            label="Modo de selección"
            value={s.selectMode}
            onChange={(v) => set({ selectMode: v })}
            items={[
              { value: "replace", label: "Nueva selección", icon: <SquaresExclude size={14} /> },
              { value: "add", label: "Añadir (⇧)", icon: <SquaresUnite size={14} /> },
              { value: "subtract", label: "Restar (⌥)", icon: <SquaresSubtract size={14} /> },
              { value: "intersect", label: "Intersecar (⇧⌥)", icon: <SquaresIntersect size={14} /> },
            ]}
          />
          {t === "marquee" && (
            <IconButton label="Selección mágica" shortcut={k("select.magic")} description="Ciñe el marco a los objetos de dentro. Sin dejarla puesta: ⌘⇧ y arrastrar" tooltipSide="bottom" toggle active={s.magicSelect} onClick={toggleMagicSelect}>
              <Focus size={16} />
            </IconButton>
          )}
          <Sep />
        </>
      )}
      {(selecting || t === "move") && invert}
      {(drawing || shape || t === "bucket" || ((t === "gradient" || t === "move" || (selecting && t !== "wand")) && sub > 1)) && (
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-sm text-text-muted">{t === "move" || t === "gradient" || selecting ? "Paso" : "Pincel"}</span>
          <Segmented
            size="sm"
            label="Pincel"
            value={unit}
            onChange={(v) => set({ unit: v })}
            disabled={sub === 1}
            title={sub === 1 ? "Sin subdivisión, el pincel pinta píxeles enteros. Actívala en Rejillas › Subdivisión." : "Pinta píxeles enteros o cada sub-píxel (S)"}
            items={[{ value: "pixel", label: "Píxel" }, { value: "subpixel", label: "Sub-píxel" }]}
          />
          <Popover title="Píxeles y sub-píxeles" trigger={<IconButton label="Qué es un sub-píxel" tooltipSide="bottom"><CircleHelp size={14} /></IconButton>}>
            <div className="flex flex-col gap-2 text-sm">
              <p>Con subdivisión, cada píxel del sprite se parte en {sub > 1 ? `${sub}×${sub}` : "2×2, 3×3 o 4×4"} sub-píxeles, para dar detalle fino sin cambiar el tamaño del dibujo.</p>
              <p className="text-text-muted"><b className="font-medium text-text">Píxel</b> pinta el bloque entero. <b className="font-medium text-text">Sub-píxel</b> pinta cada parte. Pulsa S para alternar.</p>
              <p className="text-text-muted">La subdivisión se cambia en Rejillas › Subdivisión o en Sprite › Resolución.</p>
            </div>
          </Popover>
        </div>
      )}
      {drawing && (
        <>
          <Sep />
          {s.brushImage
            ? <span className="shrink-0 text-sm text-text-muted">Dibujo de {brushSizeText(s.brushImage)}</span>
            : <NumberField label="Tamaño" value={s.brushSize} min={1} max={64} unit={unit === "pixel" ? "px" : "sub"} size="sm" width="w-16" onChange={(v) => set({ brushSize: v })} />}
          <BrushPopover unit={unit} />
          {s.brushShape === "line" && !s.brushImage && (
            <NumberField label="Ángulo" value={s.brushAngle} min={0} max={180} unit="°" size="sm" width="w-16" onChange={(v) => set({ brushAngle: v })} />
          )}
          {t === "pencil" && (
            <IconButton label="Trazo limpio (pixel-perfect)" description="Quita los píxeles dobles en las esquinas al dibujar a mano, con pincel de 1" tooltipSide="bottom" toggle active={s.pixelPerfect} onClick={() => set({ pixelPerfect: !s.pixelPerfect })}>
              <PixelPerfect size={16} />
            </IconButton>
          )}
          <PenPopover doc={doc} unit={unit} />
        </>
      )}
      {(t === "rectangle" || t === "ellipse") && (
        <>
          <Sep />
          <Checkbox label="Relleno" checked={s.filled} onChange={(v) => set({ filled: v === true })} />
          {t === "rectangle" && (
            <div className="shrink-0" title="Redondea las esquinas. 0 las deja rectas.">
              <NumberField label="Esquinas" value={s.cornerRadius} min={0} max={64} unit={unit === "pixel" ? "px" : "sub"} size="sm" width="w-16" onChange={(v) => set({ cornerRadius: v })} />
            </div>
          )}
        </>
      )}
      {closed && (
        <>
          <Sep />
          <Checkbox label="Relleno" checked={s.closedFilled} onChange={(v) => set({ closedFilled: v === true })} />
        </>
      )}
      {t === "gradient" && (
        <>
          {sub > 1 && <Sep />}
          <Segmented
            size="sm"
            label="Forma del degradado"
            value={s.gradient.radial ? "radial" : "linear"}
            onChange={(v) => setGradient({ radial: v === "radial" })}
            items={[{ value: "linear", label: "Lineal" }, { value: "radial", label: "Radial" }]}
          />
          <DitherPopover />
          <div className="shrink-0 whitespace-nowrap">
            <Checkbox label="Hasta transparente" checked={s.gradient.toTransparent} onChange={(v) => setGradient({ toTransparent: v === true })} />
          </div>
        </>
      )}
      {(drawing || shape || t === "bucket" || t === "gradient") && (
        <>
          <Sep />
          <NumberField
            label="Opacidad"
            value={Math.round((s.toolOpacity / 255) * 100)}
            min={1}
            max={100}
            unit="%"
            size="sm"
            width="w-16"
            disabled={shading}
            onChange={(v) => set({ toolOpacity: Math.round((v / 100) * 255) })}
          />
          {t !== "eraser" && t !== "bucket" && <InkPopover doc={doc} />}
          {shading && <RampChip doc={doc} />}
          {t !== "bucket" && t !== "gradient" && <SymmetryPopover />}
        </>
      )}
      {t === "bucket" && (
        <>
          <Sep />
          <NumberField label="Tolerancia" value={s.tolerance} min={0} max={255} size="sm" width="w-16" onChange={(v) => set({ tolerance: v })} />
          <Checkbox label="Contiguo" checked={s.contiguous} onChange={(v) => set({ contiguous: v === true })} />
          <AreaPopover
            title="Opciones del relleno"
            layersText="El área sale de lo que se ve, pero se pinta solo en la capa activa"
            value={{ diagonal: s.fillDiagonal, allLayers: s.fillAllLayers, stopAtGrid: s.fillStopAtGrid }}
            onChange={(p) => set({ fillDiagonal: p.diagonal ?? s.fillDiagonal, fillAllLayers: p.allLayers ?? s.fillAllLayers, fillStopAtGrid: p.stopAtGrid ?? s.fillStopAtGrid })}
          />
        </>
      )}
      {t === "wand" && (
        <>
          <NumberField label="Tolerancia" value={s.wand.tolerance} min={0} max={255} size="sm" width="w-16" onChange={(v) => setWand({ tolerance: v })} />
          <Checkbox label="Contiguo" checked={s.wand.contiguous} onChange={(v) => setWand({ contiguous: v === true })} />
          <AreaPopover title="Opciones de la varita" layersText="Elige por lo que se ve, no solo por la capa activa" value={s.wand} onChange={setWand} />
        </>
      )}
      {t === "pipette" && <span className="text-sm text-text-muted">Clic: color frontal. Clic derecho: color de fondo.</span>}
      {(selecting || t === "move") && frames && !doc.meta.floating && (
        <>
          <Sep />
          <span className="shrink-0 whitespace-nowrap text-sm text-text" title="Lo que muevas, transformes o borres cambia en todos los frames elegidos en la timeline">{frames}</span>
        </>
      )}
      {(selecting || t === "move") && doc.meta.floating ? (
        <>
          <Sep />
          <NumberField
            label="Ángulo"
            unit="°"
            size="sm"
            width="w-16"
            min={-180}
            max={180}
            value={Math.round(doc.meta.floating.angle * 10) / 10}
            onChange={(v) => {
              setFloating(doc, { ...doc.meta.floating!, angle: v });
              refresh(doc.id);
            }}
          />
          <span className="shrink-0 whitespace-nowrap text-sm text-text-muted">
            {Math.round(doc.meta.floating.w / sub)}×{Math.round(doc.meta.floating.h / sub)} px
            {frames && <span className="text-text" title="Cambia en todos los frames elegidos en la timeline"> en {editFrames(doc)[1] - editFrames(doc)[0] + 1} frames</span>}
          </span>
          <Sep />
          <Segmented
            size="sm"
            label="Giro"
            title="Rápido copia cada píxel tal cual. RotSprite suaviza los bordes sin añadir colores. Cizalla desliza filas y columnas sin perder ni mezclar píxeles. Dominante elige el color de más área. Líneas limpias reconoce bordes y pendientes."
            value={floatTurn() ?? (s.rotsprite ? "rotsprite" : "fast")}
            onChange={(v) => {
              setFloatTurn(v === "shear" || v === "dominant" || v === "edges" ? v : null);
              set({ rotsprite: v === "rotsprite" });
              setFloating(doc, doc.meta.floating!);
              refresh(doc.id);
            }}
            items={[{ value: "fast", label: "Rápido" }, { value: "rotsprite", label: "RotSprite" }, { value: "shear", label: "Cizalla" }, { value: "dominant", label: "Dominante" }, { value: "edges", label: "Líneas" }]}
          />
        </>
      ) : t === "marquee" ? (
        <span className="truncate text-sm text-text-muted">{s.magicSelect ? "Arrastra un marco alrededor de algo: al soltar, se ciñe a lo dibujado. Dentro, mueve (con ⌘, una copia)." : "Arrastra para seleccionar (con ⌘⇧, solo los objetos); dentro, mueve (con ⌘, copia). Las manijas escalan; junto a una esquina, gira."}</span>
      ) : t === "lasso" ? (
        <span className="truncate text-sm text-text-muted">Rodea lo que quieras: al soltar, se cierra solo. Arrastra dentro para moverlo (con ⌘, una copia).</span>
      ) : t === "wand" ? (
        <span className="truncate text-sm text-text-muted">Clic en un color. Arrastra dentro de lo seleccionado para moverlo.</span>
      ) : t === "move" ? (
        <span className="truncate text-sm text-text-muted">{activeReference(doc) ? "Arrastra para mover la referencia, y sus manijas para cambiarle el tamaño (con ⇧, sin guardar la proporción)." : doc.meta.selection ? "Arrastra para mover lo seleccionado; con ⌘, una copia." : "Arrastra para mover la capa en este frame. Lo que sale del lienzo no se pierde: vuelve al traerlo de vuelta. Con otra herramienta, ⌘ y arrastrar."}</span>
      ) : null}
      {t === "light" && <LightBar doc={doc} />}
      {t === "bones" && <BonesHint doc={doc} />}
      {t === "hand" && <span className="text-sm text-text-muted">Arrastra para desplazar. La rueda y el trackpad también desplazan.</span>}
      {t === "zoom" && <span className="text-sm text-text-muted">Clic acerca, ⌥clic aleja. Pellizca en el trackpad o usa ⌘ + rueda.</span>}
      {!selecting && t !== "move" && invert}
      </Options>
      {/* Fuera de lo que se desplaza: se ven siempre, por estrecha que sea la barra. */}
      {(selecting || t === "move") && doc.meta.floating && (
        <div className="flex shrink-0 items-center gap-1 pl-2.5">
          <FitCanvas sub={sub} />
          <Button size="sm" variant="ghost" aria-label="Cancelar" title="Cancelar (Esc)" onClick={() => cancelFloating()}><X size={14} aria-hidden /><span className="hidden @min-[36rem]/bar:inline">Cancelar</span><kbd className="hidden text-text-muted @min-[48rem]/bar:inline">Esc</kbd></Button>
          <Button size="sm" onClick={() => commitFloating()}><Check size={14} aria-hidden />Aplicar <kbd className="hidden opacity-70 @min-[48rem]/bar:inline">{k("frame.play")}</kbd></Button>
        </div>
      )}
      {t === "light" && <LightApply />}
      <div className="flex shrink-0 items-center gap-3 px-2.5">
      <GridPopover doc={doc} />
      <IconButton label="Papel cebolla" shortcut={k("view.onion")} description="Muestra en transparencia los frames vecinos" tooltipSide="bottom" toggle active={s.onion} onClick={() => set({ onion: !s.onion })}>
        <OnionSkin size={16} />
      </IconButton>
      <IconButton label="Silueta en negro" shortcut={k("view.silhouette")} description="Ve lo dibujado en negro para juzgar su forma, sin cambiarlo" tooltipSide="bottom" toggle active={s.silhouette} onClick={() => set({ silhouette: !s.silhouette })}>
        <Silhouette size={16} />
      </IconButton>
      <IconButton label="Vista previa" shortcut={k("view.preview")} description="El sprite en pequeño, como se vería de lejos" tooltipSide="bottom" toggle active={s.preview.open} onClick={() => setPreview({ open: !s.preview.open })}>
        <PictureInPicture2 size={16} />
      </IconButton>
      </div>
    </div>
  );
}
