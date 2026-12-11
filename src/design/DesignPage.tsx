import { useEffect, useRef, useState, type ReactNode } from "react";
import { Tooltip } from "radix-ui";
import {
  Blend, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, CircleAlert, CircleHelp, Eraser, Grid3x3, Hand, Lasso, Minus,
  Move, PaintBucket, Pencil, Pipette, Play, Plus, Settings2, Slash, Square, SquareDashed, Trash2, ZoomIn,
} from "lucide-react";
import { Button, IconButton } from "../ui/button";
import { Checkbox, NumberField, Segmented, Select, Switch } from "../ui/controls";
import { ContextMenu, Dialog, DialogClose, Popover, Toast, ToastProvider, ToastViewport } from "../ui/overlays";
import { ColorPair, DocumentTab, LayerList, LayerRow, PaletteGrid, ProgressBar, TimelineGrid, demoPalette, type DemoLayer } from "../ui/editor";
import { LOGICAL, PixelCanvas, SUBGRID_MIN_CELL, type BrushUnit, type GridSettings, type PixelCanvasHandle, type Snapshot } from "../ui/canvas";
import { ColorPicker } from "../ui/color";
import { Dither, OnionSkin, PixelPerfect } from "../ui/icons";
import { roving } from "../ui/roving";

type Theme = "dark" | "light";
type Sub = GridSettings["sub"];
type SubStr = "1" | "2" | "3" | "4";

const tools = [
  { id: "pencil", label: "Lápiz", key: "B", icon: <Pencil size={18} /> },
  { id: "eraser", label: "Borrador", key: "E", icon: <Eraser size={18} /> },
  { id: "pipette", label: "Cuentagotas", key: "I", icon: <Pipette size={18} />, description: "Toma un color del lienzo" },
  { id: "bucket", label: "Bote de pintura", key: "G", icon: <PaintBucket size={18} />, menu: true, description: "Rellena el área contigua del mismo color" },
  { id: "line", label: "Línea", key: "L", icon: <Slash size={18} /> },
  { id: "rect", label: "Rectángulo", key: "U", icon: <Square size={18} />, menu: true },
  { id: "marquee", label: "Selección rectangular", key: "M", icon: <SquareDashed size={18} />, menu: true },
  { id: "lasso", label: "Lazo", key: "Q", icon: <Lasso size={18} />, description: "Selecciona a mano alzada" },
  { id: "move", label: "Mover", key: "V", icon: <Move size={18} />, description: "Mueve la selección o, sin selección, la capa" },
  { id: "gradient", label: "Degradado", key: "⇧G", icon: <Blend size={18} />, description: "Rellena con un degradado de la paleta, tramado" },
  { id: "hand", label: "Mano", key: "H", icon: <Hand size={18} />, description: "Desplaza la vista. También: mantén Espacio" },
  { id: "zoom", label: "Zoom", key: "Z", icon: <ZoomIn size={18} />, description: "Clic acerca, ⌥clic aleja" },
];

const zoomSteps = [4, 6, 8, 12, 16, 20, 24, 32, 48];
const subItems = [{ value: "1", label: "Ninguna" }, { value: "2", label: "2×2" }, { value: "3", label: "3×3" }, { value: "4", label: "4×4" }] as const;

const initialLayers: DemoLayer[] = [
  { id: "brote", name: "Brote", kind: "image", visible: true, locked: false, continuous: false, cels: [1, 1, 1, 1, 1, 1] },
  { id: "luces", name: "Luces", kind: "image", depth: 0, visible: false, locked: false, cels: [1, 0, 1, 0, 1, 0] },
  { id: "maceta", name: "Maceta", kind: "group", visible: true, locked: false, cels: [0, 0, 0, 0, 0, 0] },
  { id: "barro", name: "Barro", kind: "image", depth: 1, visible: true, locked: true, continuous: true, cels: [1, 2, 2, 2, 2, 2] },
  { id: "fondo", name: "Fondo", kind: "background", visible: true, locked: false, cels: [1, 2, 2, 2, 2, 2] },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[132px_1fr] items-center gap-4">
      <span className="text-sm text-text-muted">{label}</span>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/**
 * Rejillas: solo ajustes de *vista*. La subdivisión cambia el documento, así
 * que aquí solo se muestra y se cambia con un comando aparte (con deshacer).
 */
function GridPopover({
  grid, setGrid, zoom, onChangeSubdivision,
}: {
  grid: GridSettings;
  setGrid: (f: (g: GridSettings) => GridSettings) => void;
  zoom: number;
  onChangeSubdivision: () => void;
}) {
  const subFrom = SUBGRID_MIN_CELL * grid.sub * 100;
  const subHidden = grid.sub > 1 && grid.showSubGrid && zoom * 100 < subFrom;
  return (
    <Popover
      title="Rejillas"
      align="end"
      trigger={<IconButton label="Rejillas" shortcut="⌘'" tooltipSide="bottom" active={grid.showGrid || grid.showPixelGrid || grid.showSubGrid} toggle><Grid3x3 size={16} /></IconButton>}
    >
      <div className="flex flex-col gap-3">
        <Switch label="Celdas" description="Una línea marcada cada pocos píxeles" checked={grid.showGrid} onChange={(v) => setGrid((g) => ({ ...g, showGrid: v }))} />
        <NumberField label="Tamaño de celda" unit="px" value={grid.grid} min={1} max={256} size="sm" onChange={(v) => setGrid((g) => ({ ...g, grid: v }))} disabled={!grid.showGrid} />
        <div className="h-px bg-border" />
        <Switch label="Píxeles" description="Una línea entre cada píxel" checked={grid.showPixelGrid} onChange={(v) => setGrid((g) => ({ ...g, showPixelGrid: v }))} />
        <div className="h-px bg-border" />
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-base">Subdivisión</p>
            <p className="text-sm text-text-muted">{grid.sub === 1 ? "Ninguna" : `Cada píxel tiene ${grid.sub}×${grid.sub} sub-píxeles`}</p>
          </div>
          <Button size="sm" variant="ghost" onClick={onChangeSubdivision}>Cambiar…</Button>
        </div>
        {grid.sub > 1 && (
          <Switch
            label="Sub-píxeles"
            description={subHidden ? `Oculta a este zoom: se ve desde ${subFrom} %` : "Punteada, dentro de cada píxel"}
            checked={grid.showSubGrid}
            onChange={(v) => setGrid((g) => ({ ...g, showSubGrid: v }))}
          />
        )}
      </div>
    </Popover>
  );
}

export function DesignPage() {
  const [theme, setTheme] = useState<Theme>("dark");
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  const canvas = useRef<PixelCanvasHandle>(null);
  const [doc, setDoc] = useState("maceta");
  const [tool, setTool] = useState("pencil");
  const [unitPref, setUnit] = useState<BrushUnit>("pixel");
  const [grid, setGrid] = useState<GridSettings>({ grid: 8, showGrid: true, showPixelGrid: true, sub: 2, showSubGrid: true });
  const unit: BrushUnit = grid.sub === 1 ? "pixel" : unitPref;
  const [size, setSize] = useState(1);
  const [ink, setInk] = useState("simple");
  const [pixelPerfect, setPixelPerfect] = useState(true);
  const [onion, setOnion] = useState(false);
  const [palette, setPalette] = useState(demoPalette);
  const [fg, setFg] = useState(29);
  const [bg, setBg] = useState(0);
  const [layers, setLayers] = useState(initialLayers);
  const [frames, setFrames] = useState(6);
  const [activeLayer, setActiveLayer] = useState("brote");
  const [frame, setFrame] = useState(2);
  const [duration, setDuration] = useState(100);
  const [zoom, setZoom] = useState(20);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  /* Resolución (subdivisión) del documento abierto. */
  const [resOpen, setResOpen] = useState(false);
  const [resTarget, setResTarget] = useState<Sub>(2);
  const [detail, setDetail] = useState(0);
  const [undoSub, setUndoSub] = useState<Snapshot | null>(null);

  /* Nuevo sprite. */
  const [dialog, setDialog] = useState(false);
  const [w, setW] = useState(32);
  const [h, setH] = useState(32);
  const [validW, setValidW] = useState(true);
  const [validH, setValidH] = useState(true);
  const [mode, setMode] = useState("rgba");
  const [newSub, setNewSub] = useState<Sub>(1);
  const [background, setBackground] = useState<"transparent" | "white" | "black">("transparent");

  const [check, setCheck] = useState<boolean | "indeterminate">(true);
  const [sw, setSw] = useState(true);
  const [seg, setSeg] = useState<"replace" | "add" | "sub" | "int">("replace");
  const [pickerColor, setPickerColor] = useState("#6fcf6a");
  const [alert, setAlert] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [toast, setToast] = useState<null | "success" | "subdivision">(null);
  const [badValue, setBadValue] = useState(0);

  /* S alterna la unidad del pincel (fuera de los campos de texto). */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "s" || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
      if (grid.sub > 1) setUnit((u) => (u === "pixel" ? "subpixel" : "pixel"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [grid.sub]);

  useEffect(() => {
    if (!statusMsg) return;
    const t = setTimeout(() => setStatusMsg(null), 3000);
    return () => clearTimeout(t);
  }, [statusMsg]);

  const openResolution = () => {
    setResTarget(grid.sub);
    setDetail(canvas.current?.detailCount() ?? 0);
    setResOpen(true);
  };
  const lossy = resTarget % grid.sub !== 0 && detail > 0;
  const applyResolution = () => {
    if (resTarget !== grid.sub && canvas.current) {
      setUndoSub(canvas.current.snapshot());
      setGrid((g) => ({ ...g, sub: resTarget }));
      setToast("subdivision");
    }
    setResOpen(false);
  };
  const undoResolution = () => {
    if (!undoSub || !canvas.current) return;
    canvas.current.restore(undoSub);
    setGrid((g) => ({ ...g, sub: undoSub.sub as Sub }));
    setUndoSub(null);
    setToast(null);
  };

  const addFrame = () => {
    setLayers((ls) => ls.map((l) => ({ ...l, cels: [...l.cels, l.continuous ? 2 : 0] })));
    setFrames((n) => n + 1);
    setFrame(frames);
  };

  const zoomBy = (dir: 1 | -1) => {
    const i = zoomSteps.indexOf(zoom);
    setZoom(zoomSteps[Math.max(0, Math.min(zoomSteps.length - 1, i + dir))]);
  };

  const pos = hover
    ? `${Math.floor(hover.x / grid.sub)}, ${Math.floor(hover.y / grid.sub)}` +
      (grid.sub > 1 && unit === "subpixel" ? ` · sub-píxel ${hover.x % grid.sub}, ${hover.y % grid.sub}` : "")
    : "Fuera del lienzo";

  return (
    <Tooltip.Provider delayDuration={500} skipDelayDuration={300}>
      <ToastProvider swipeDirection="right" label="Aviso">
        <div className="min-h-full bg-bg">
          <header className="flex items-center justify-between border-b border-border px-6 py-4">
            <div>
              <h1 className="text-xl">Sistema de diseño de SpriteFox</h1>
              <p className="text-base text-text-muted">Primitivas y ventana de ejemplo. Prueba a pintar en el lienzo.</p>
            </div>
            <Segmented label="Tema" value={theme} onChange={setTheme} items={[{ value: "dark", label: "Oscuro" }, { value: "light", label: "Claro" }]} />
          </header>

          <main className="flex flex-col gap-10 p-6">
            {/* ───────── La ventana ───────── */}
            <Section title="Ventana del editor">
              <div className="flex h-[720px] min-w-[960px] flex-col overflow-hidden rounded-lg bg-bg ring-1 ring-border">
                {/* titlebar con pestañas (overlay de macOS) */}
                <div className="relative flex h-9.5 items-end gap-1 pl-20">
                  <span aria-hidden className="absolute top-3.5 left-4 flex gap-2">
                    <i className="size-3 rounded-pill bg-[#ff5f57]" /><i className="size-3 rounded-pill bg-[#febc2e]" /><i className="size-3 rounded-pill bg-[#28c840]" />
                  </span>
                  <div role="tablist" aria-label="Documentos" className="flex items-end gap-1" onKeyDown={(e) => roving(e, "horizontal")}>
                    <DocumentTab id="tab-maceta" panelId="doc-panel" name="maceta.spritefox" active={doc === "maceta"} dirty onSelect={() => setDoc("maceta")} />
                    <DocumentTab id="tab-personaje" panelId="doc-panel" name="personaje-andar.spritefox" active={doc === "personaje"} onSelect={() => setDoc("personaje")} />
                  </div>
                </div>

                <div id="doc-panel" role="tabpanel" aria-labelledby={doc === "maceta" ? "tab-maceta" : "tab-personaje"} className="flex min-h-0 flex-1 flex-col">
                  <div className="flex min-h-0 flex-1">
                    {/* barra de herramientas: una parada de Tab, ↑ ↓ entre herramientas */}
                    <nav aria-label="Herramientas" className="flex w-11 flex-col items-center bg-surface py-1.5" onKeyDown={(e) => roving(e, "vertical")}>
                      {tools.map((t, i) => (
                        <div key={t.id} className="contents">
                          {(i === 4 || i === 6 || i === 10) && <div aria-hidden className="my-1 h-px w-6 shrink-0 bg-border" />}
                          <IconButton
                            label={t.label}
                            shortcut={t.key}
                            description={t.description}
                            size="tool"
                            active={tool === t.id}
                            aria-current={tool === t.id || undefined}
                            hasMenu={t.menu}
                            data-roving
                            tabIndex={tool === t.id ? 0 : -1}
                            onClick={() => setTool(t.id)}
                          >
                            {t.icon}
                          </IconButton>
                        </div>
                      ))}
                    </nav>

                    <div className="flex min-w-0 flex-1 flex-col">
                      {/* barra de contexto */}
                      <div role="toolbar" aria-label="Opciones del lápiz" className="flex h-9 items-center gap-3 border-b border-l border-border bg-surface px-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm text-text-muted">Pincel</span>
                          <Segmented
                            size="sm"
                            label="Pincel"
                            value={unit}
                            onChange={setUnit}
                            disabled={grid.sub === 1}
                            title={grid.sub === 1 ? "Sin subdivisión, el pincel pinta píxeles enteros. Actívala en Rejillas › Subdivisión." : "Pinta píxeles enteros o cada sub-píxel (S)"}
                            items={[{ value: "pixel", label: "Píxel" }, { value: "subpixel", label: "Sub-píxel" }]}
                          />
                          <Popover title="Píxeles y sub-píxeles" trigger={<IconButton label="Qué es un sub-píxel" tooltipSide="bottom"><CircleHelp size={14} /></IconButton>}>
                            <div className="flex flex-col gap-2 text-sm">
                              <p>Con subdivisión, cada píxel del sprite se parte en {grid.sub > 1 ? `${grid.sub}×${grid.sub}` : "2×2, 3×3 o 4×4"} sub-píxeles, para dar detalle fino sin cambiar el tamaño del dibujo.</p>
                              <p className="text-text-muted"><b className="font-medium text-text">Píxel</b> pinta el bloque entero. <b className="font-medium text-text">Sub-píxel</b> pinta cada parte. Pulsa S para alternar.</p>
                              <p className="text-text-muted">La subdivisión se cambia en Rejillas › Subdivisión o en Sprite › Resolución.</p>
                            </div>
                          </Popover>
                        </div>
                        <div className="h-4 w-px bg-border" />
                        <NumberField label="Tamaño" value={size} min={1} max={64} unit={unit === "pixel" ? "px" : "sub"} size="sm" width="w-16" onChange={setSize} />
                        <Select label="Tinta" size="sm" width="w-32" value={ink} onChange={setInk} options={[
                          { value: "simple", label: "Simple" }, { value: "alpha", label: "Composición alfa" },
                          { value: "copy", label: "Copiar color y alfa" }, { value: "lock", label: "Bloquear alfa" }, { value: "shade", label: "Sombreado" },
                        ]} />
                        <IconButton label="Trazo limpio (pixel-perfect)" description="Quita los píxeles dobles en las esquinas al dibujar a mano" tooltipSide="bottom" toggle active={pixelPerfect} onClick={() => setPixelPerfect(!pixelPerfect)}>
                          <PixelPerfect size={16} />
                        </IconButton>
                        <div className="flex-1" />
                        <GridPopover grid={grid} setGrid={setGrid} zoom={zoom} onChangeSubdivision={openResolution} />
                        <IconButton label="Papel cebolla" shortcut="F3" description="Muestra en transparencia los frames vecinos" tooltipSide="bottom" toggle active={onion} onClick={() => setOnion(!onion)}>
                          <OnionSkin size={16} />
                        </IconButton>
                      </div>

                      {/* lienzo: se desplaza cuando no cabe */}
                      <div className="flex min-h-0 flex-1 overflow-auto border-l border-border bg-canvas-backdrop">
                        <div className="m-auto p-6">
                          <PixelCanvas
                            ref={canvas}
                            zoom={zoom}
                            settings={grid}
                            unit={unit}
                            color={palette[fg]}
                            bgColor={palette[bg]}
                            label="maceta.spritefox"
                            onHover={setHover}
                          />
                        </div>
                      </div>

                      {/* reproducción: al pie del lienzo, encima de la timeline */}
                      <div role="group" aria-label="Reproducción" className="flex h-9 shrink-0 items-center gap-0.5 border-t border-l border-border bg-surface px-2">
                        <IconButton label="Primer frame" tooltipSide="top" onClick={() => setFrame(0)}><ChevronFirst size={14} /></IconButton>
                        <IconButton label="Frame anterior" shortcut="," tooltipSide="top" onClick={() => setFrame(Math.max(0, frame - 1))}><ChevronLeft size={14} /></IconButton>
                        <IconButton label="Reproducir" shortcut="↩" tooltipSide="top"><Play size={14} /></IconButton>
                        <IconButton label="Frame siguiente" shortcut="." tooltipSide="top" onClick={() => setFrame(Math.min(frames - 1, frame + 1))}><ChevronRight size={14} /></IconButton>
                        <IconButton label="Último frame" tooltipSide="top" onClick={() => setFrame(frames - 1)}><ChevronLast size={14} /></IconButton>
                      </div>
                    </div>

                    {/* barra de color */}
                    <aside aria-label="Color" className="flex w-52 flex-col gap-3 border-l border-border bg-surface p-2">
                      <ColorPair
                        fg={palette[fg]}
                        bg={palette[bg]}
                        onSwap={() => { setFg(bg); setBg(fg); }}
                        onFgChange={(hex) => setPalette((p) => p.map((c, i) => (i === fg ? hex : c)))}
                      />
                      <div className="flex items-center justify-between">
                        <span className="text-sm text-text-muted">Paleta · {palette.length} colores</span>
                        <IconButton label="Editar paleta" shortcut="F4" tooltipSide="left"><Settings2 size={14} /></IconButton>
                      </div>
                      <PaletteGrid colors={palette} fg={fg} bg={bg} onPick={(i, as) => (as === "fg" ? setFg(i) : setBg(i))} />
                    </aside>
                  </div>

                  {/* timeline */}
                  <div className="flex h-44 border-t border-border bg-surface">
                    <div className="w-52 shrink-0 border-r border-border">
                      <div className="flex h-12 items-end justify-between pr-1 pb-0.5 pl-2 shadow-[inset_0_-1px_0_var(--color-border)]">
                        <span className="pb-1 text-xs text-text-muted">Capas</span>
                        <span className="flex">
                          <IconButton label="Nueva capa" shortcut="⇧N" tooltipSide="top"><Plus size={13} /></IconButton>
                          <IconButton label="Borrar capa" tooltipSide="top"><Trash2 size={13} /></IconButton>
                        </span>
                      </div>
                      <LayerList>
                        {layers.map((l) => (
                          <ContextMenu key={l.id} items={[
                            { label: "Propiedades…", shortcut: "⇧P" }, { label: "Duplicar capa" }, "separator",
                            { label: "Convertir en fondo", disabled: l.kind === "background" }, "separator",
                            { label: "Borrar capa", danger: true },
                          ]}>
                            <div>
                              <LayerRow layer={l} active={activeLayer === l.id} onSelect={() => setActiveLayer(l.id)} onChange={(n) => setLayers((ls) => ls.map((x) => (x.id === n.id ? n : x)))} />
                            </div>
                          </ContextMenu>
                        ))}
                      </LayerList>
                    </div>
                    <div className="min-w-0 flex-1 overflow-auto">
                      <TimelineGrid layers={layers} frames={frames} currentFrame={frame} activeLayer={activeLayer} onPick={(l, f) => { setActiveLayer(l); setFrame(f); }}
                        onAddFrame={addFrame}
                        tags={[{ name: "Crecer", from: 0, to: 3, color: "#6fcf6a" }, { name: "Mecer", from: 4, to: 5, color: "#c4693a" }]} />
                    </div>
                  </div>
                </div>

                {/* barra de estado: datos del estado real; los avisos breves aparecen aquí */}
                <div role="group" aria-label="Estado" className="flex h-6 items-center gap-4 border-t border-border bg-surface px-3 text-xs text-text-muted">
                  <span className="w-44 truncate">{pos}</span>
                  <span>{LOGICAL}×{LOGICAL} píxeles{grid.sub > 1 && ` · ${grid.sub}×${grid.sub} sub-píxeles`}</span>
                  <span className="flex items-center">
                    Frame {frame + 1} de {frames} ·
                    <Popover title="Duración del frame" side="top" trigger={<button type="button" className="ml-1 h-5 rounded-xs px-1 text-text hover:bg-surface-hover" aria-label={`Duración del frame: ${duration} ms. Cambiar`}>{duration} ms</button>}>
                      <NumberField label="Duración" value={duration} min={1} max={65535} unit="ms" onChange={setDuration} />
                    </Popover>
                  </span>
                  <span className="flex-1 truncate text-text" role="status">{statusMsg}</span>
                  <IconButton label="Alejar" shortcut="−" tooltipSide="top" onClick={() => zoomBy(-1)} disabled={zoom === zoomSteps[0]}><Minus size={12} /></IconButton>
                  <span className="w-12 text-center text-text" aria-label={`Zoom ${zoom * 100} %, relativo al píxel`}>{zoom * 100} %</span>
                  <IconButton label="Acercar" shortcut="+" tooltipSide="top" onClick={() => zoomBy(1)} disabled={zoom === zoomSteps[zoomSteps.length - 1]}><Plus size={12} /></IconButton>
                </div>
              </div>
            </Section>

            {/* ───────── Controles ───────── */}
            <div className="grid grid-cols-1 gap-10 xl:grid-cols-2">
              <Section title="Botones">
                <Row label="Variantes"><Button variant="primary">Exportar GIF</Button><Button>Cancelar</Button><Button variant="ghost">Restablecer</Button><Button variant="danger">Borrar capa</Button></Row>
                <Row label="Tamaños"><Button size="sm">Pequeño</Button><Button size="md">Mediano</Button><Button size="lg">Grande</Button></Row>
                <Row label="Estados"><Button variant="primary" loading>Exportando</Button><Button disabled>Deshabilitado</Button></Row>
                <Row label="Iconos">
                  <IconButton label="Lápiz" shortcut="B" size="tool" active><Pencil size={18} /></IconButton>
                  <IconButton label="Borrador" shortcut="E" size="tool"><Eraser size={18} /></IconButton>
                  <IconButton label="Rectángulo" shortcut="U" size="tool" hasMenu><Square size={18} /></IconButton>
                  <IconButton label="Tramado" toggle active><Dither size={16} /></IconButton>
                  <IconButton label="Tramado" toggle active={false}><Dither size={16} /></IconButton>
                  <IconButton label="Deshabilitado" disabled><Trash2 size={16} /></IconButton>
                </Row>
              </Section>

              <Section title="Campos">
                <Row label="Número"><NumberField label="Ancho" value={w} min={1} max={65535} unit="px" onChange={setW} /><NumberField label="Alto" value={h} min={1} max={65535} unit="px" onChange={setH} /></Row>
                <Row label="Con error"><NumberField label="Duración" value={badValue} min={1} max={65535} unit="ms" onChange={setBadValue} /></Row>
                <Row label="Selección"><Select label="Modo de color" value={mode} onChange={setMode} options={[{ value: "rgba", label: "RGBA" }, { value: "indexed", label: "Indexado" }, { value: "gray", label: "Escala de grises" }]} /></Row>
                <Row label="Casillas"><Checkbox label="Contiguo" checked={check} onChange={setCheck} /><Checkbox label="Varias capas" checked="indeterminate" onChange={() => setCheck(true)} /><Checkbox label="No disponible" checked={false} disabled onChange={() => {}} /></Row>
                <Row label="Interruptor"><div className="w-72"><Switch label="Zoom con la rueda" description="Si está apagado, la rueda desplaza" checked={sw} onChange={setSw} /></div></Row>
                <Row label="Segmentos"><Segmented label="Modo de selección" value={seg} onChange={setSeg} items={[{ value: "replace", label: "Reemplazar" }, { value: "add", label: "Añadir" }, { value: "sub", label: "Restar" }, { value: "int", label: "Intersectar" }]} /></Row>
              </Section>
            </div>

            <div className="grid grid-cols-1 gap-10 xl:grid-cols-2">
              <Section title="Superposiciones">
                <Row label="Popover">
                  <Popover title="Color frontal" trigger={<Button>Abrir selector de color</Button>}>
                    <ColorPicker value={pickerColor} onChange={setPickerColor} />
                  </Popover>
                  <GridPopover grid={grid} setGrid={setGrid} zoom={zoom} onChangeSubdivision={openResolution} />
                </Row>
                <Row label="Diálogos">
                  <Button onClick={() => setDialog(true)}>Nuevo sprite…</Button>
                  <Button onClick={openResolution}>Resolución…</Button>
                  <Button onClick={() => setAlert(true)}>Cerrar con cambios…</Button>
                  <Button onClick={() => setSaveError(true)}>Error al guardar</Button>
                </Row>
                <Row label="Avisos">
                  <Button onClick={() => setStatusMsg("Deshecho: trazo de lápiz")}>Deshacer (barra de estado)</Button>
                  <Button onClick={() => setToast("success")}>Exportación lista</Button>
                </Row>
                <Row label="Menú contextual">
                  <ContextMenu items={[{ label: "Copiar", shortcut: "⌘C" }, { label: "Pegar", shortcut: "⌘V", disabled: true }, "separator", { label: "Borrar", danger: true, shortcut: "⌫" }]}>
                    <div className="rounded-sm border border-dashed border-border-input px-3 py-2 text-sm text-text-muted">Clic derecho aquí</div>
                  </ContextMenu>
                </Row>
                <Row label="Progreso"><div className="flex w-72 flex-col gap-2"><ProgressBar label="Exportando frames" value={62} /><ProgressBar label="Codificando GIF" value={null} /></div></Row>
              </Section>

              <Section title="Inicio (sin documentos)">
                <div className="flex flex-col gap-6 rounded-lg bg-surface p-8">
                  <div>
                    <p className="text-display">SpriteFox</p>
                    <p className="text-base text-text-muted">Dibuja y anima pixel art.</p>
                  </div>
                  <div className="flex gap-2"><Button variant="primary" size="lg" onClick={() => setDialog(true)}>Nuevo sprite</Button><Button size="lg">Abrir…</Button></div>
                  <div className="flex flex-col gap-1">
                    <span className="text-sm text-text-muted">Recientes</span>
                    {[["maceta.spritefox", "~/Proyectos/huerto"], ["personaje-andar.spritefox", "~/Proyectos/juego"]].map(([n, p]) => (
                      <button type="button" key={n} className="flex items-center gap-3 rounded-sm px-2 py-1.5 text-left hover:bg-surface-hover">
                        <span className="size-8 rounded-xs" style={{ background: "repeating-conic-gradient(var(--color-checker-a) 0 25%, var(--color-checker-b) 0 50%) 0 0 / 8px 8px" }} />
                        <span><span className="block text-base">{n}</span><span className="block text-sm text-text-muted">{p}</span></span>
                      </button>
                    ))}
                    <div className="group flex items-center gap-3 rounded-sm px-2 py-1.5 text-text-muted">
                      <span className="size-8 rounded-xs border border-dashed border-border-input" />
                      <span><span className="block text-base italic">boceto.spritefox</span><span className="block text-sm">No se encuentra el archivo</span></span>
                      <Button variant="ghost" size="sm" className="ml-auto text-text-muted hover:text-text">Quitar de la lista</Button>
                    </div>
                  </div>
                </div>
              </Section>
            </div>
          </main>
        </div>

        {/* Nuevo sprite: Enter crea; Crear solo se habilita con valores válidos. */}
        <Dialog
          open={dialog}
          onOpenChange={setDialog}
          title="Nuevo sprite"
          size="sm"
          onSubmit={() => setDialog(false)}
          actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={!validW || !validH}>Crear</Button></>}
        >
          <div className="flex flex-col gap-4">
            <div className="flex gap-4">
              <NumberField label="Ancho" value={w} min={1} max={65535} unit="px" onChange={setW} onValidityChange={setValidW} />
              <NumberField label="Alto" value={h} min={1} max={65535} unit="px" onChange={setH} onValidityChange={setValidH} />
            </div>
            <Select label="Modo de color" value={mode} onChange={setMode} options={[{ value: "rgba", label: "RGBA" }, { value: "indexed", label: "Indexado (paleta fija)" }, { value: "gray", label: "Escala de grises" }]} />
            <div className="flex flex-col gap-1.5">
              <span className="text-sm text-text-muted">Subdivisión de cada píxel</span>
              <Segmented label="Subdivisión de cada píxel" value={String(newSub) as SubStr} onChange={(v) => setNewSub(Number(v) as Sub)} items={[...subItems]} />
              <p className="text-sm text-text-muted" aria-live="polite">
                {newSub === 1
                  ? `${w}×${h} píxeles, sin sub-píxeles.`
                  : `${w}×${h} píxeles de ${newSub}×${newSub} sub-píxeles: el archivo mide ${w * newSub}×${h * newSub}.`}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-sm text-text-muted">Fondo</span>
              <Segmented label="Fondo" value={background} onChange={setBackground} items={[{ value: "transparent", label: "Transparente" }, { value: "white", label: "Blanco" }, { value: "black", label: "Negro" }]} />
            </div>
          </div>
        </Dialog>

        {/* Resolución: cambia el documento, con aviso si se pierde detalle y deshacer después. */}
        <Dialog
          open={resOpen}
          onOpenChange={setResOpen}
          title="Resolución de maceta.spritefox"
          size="sm"
          actions={<>
            <DialogClose asChild><Button data-autofocus={lossy || undefined}>Cancelar</Button></DialogClose>
            <Button variant="primary" data-autofocus={!lossy || undefined} disabled={resTarget === grid.sub} onClick={applyResolution}>{lossy ? "Reducir" : "Aplicar"}</Button>
          </>}
        >
          <div className="flex flex-col gap-3">
            <span className="text-sm text-text-muted">Subdivisión de cada píxel</span>
            <Segmented label="Subdivisión de cada píxel" value={String(resTarget) as SubStr} onChange={(v) => setResTarget(Number(v) as Sub)} items={[...subItems]} />
            <p className="text-sm text-text-muted" aria-live="polite">
              {LOGICAL}×{LOGICAL} píxeles{resTarget > 1 ? ` de ${resTarget}×${resTarget} sub-píxeles: el archivo mide ${LOGICAL * resTarget}×${LOGICAL * resTarget}.` : ", sin sub-píxeles."}
            </p>
            {lossy && (
              <p className="flex gap-2 text-sm text-warning" role="alert">
                <CircleAlert size={16} className="mt-0.5 shrink-0" />
                <span>{detail} {detail === 1 ? "píxel tiene" : "píxeles tienen"} detalle fino. Cada uno pasará al color que más se repite en él. Podrás deshacerlo.</span>
              </p>
            )}
          </div>
        </Dialog>

        {/* Cerrar con cambios: Guardar es el botón por defecto (Intro); Esc cancela; ⌘⌫ no guarda. */}
        <Dialog
          open={alert}
          onOpenChange={setAlert}
          role="alertdialog"
          size="sm"
          title="¿Guardar los cambios de maceta.spritefox?"
          description="Si no los guardas, perderás lo que hiciste desde la última vez."
          onKeyDown={(e) => { if (e.metaKey && e.key === "Backspace") { e.preventDefault(); setAlert(false); } }}
          actions={<>
            <Button variant="ghost" className="mr-auto" aria-keyshortcuts="Meta+Backspace" title="No guardar (⌘⌫)" onClick={() => setAlert(false)}>No guardar</Button>
            <DialogClose asChild><Button>Cancelar</Button></DialogClose>
            <Button variant="primary" data-autofocus onClick={() => setAlert(false)}>Guardar</Button>
          </>}
        />

        {/* Error al guardar: los datos están en juego, así que es una alerta con salida, no un aviso. */}
        <Dialog
          open={saveError}
          onOpenChange={setSaveError}
          role="alertdialog"
          size="sm"
          title="No se pudo guardar maceta.spritefox"
          description="El disco está lleno. Libera espacio y vuelve a intentarlo, o guarda en otra ubicación. Tus cambios siguen abiertos."
          actions={<>
            <DialogClose asChild><Button className="mr-auto" variant="ghost">Cancelar</Button></DialogClose>
            <Button onClick={() => setSaveError(false)}>Reintentar</Button>
            <Button variant="primary" data-autofocus onClick={() => setSaveError(false)}>Guardar en otra ubicación…</Button>
          </>}
        />

        <Toast open={toast === "success"} onOpenChange={(o) => !o && setToast(null)} kind="success" title="GIF exportado" action={{ label: "Mostrar en Finder", onClick: () => setToast(null) }} />
        <Toast
          open={toast === "subdivision"}
          onOpenChange={(o) => !o && setToast(null)}
          title={`Subdivisión: ${grid.sub === 1 ? "ninguna" : `${grid.sub}×${grid.sub}`}`}
          action={undoSub ? { label: "Deshacer", onClick: undoResolution } : undefined}
        />
        <ToastViewport />
      </ToastProvider>
    </Tooltip.Provider>
  );
}
