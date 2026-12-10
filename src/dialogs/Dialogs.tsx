/**
 * Todos los diálogos de la app. Uno abierto a la vez, según `state.dialog`.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, CircleAlert, Copy, Trash2 } from "lucide-react";
import { claudeCommands, claudeSetup } from "../state/claude";
import { ReferenceFields } from "./ReferenceFields";
import { isLocked, type Place } from "../state/reference";
import { discardBackup, recoveryIdle, restoreBackup } from "../state/recovery";
import { Button, IconButton } from "../ui/button";
import { clsx } from "clsx";
import { Checkbox, NumberField, Segmented, Select, Slider, Switch, TextField } from "../ui/controls";
import { roving } from "../ui/roving";
import { Dialog, DialogClose, Popover } from "../ui/overlays";
import { ColorPicker } from "../ui/color";
import { PaletteGrid, ProgressBar } from "../ui/editor";
import { BLEND_MODES, Engine, framePixels, newSeed, readMeta, TAG_COLORS, TAG_COLOR_NAMES, normColor, paletteSections, withAlpha, type Direction } from "../engine/engine";
import { PALETTES } from "../engine/palettes";
import { platform, stripExt } from "../platform";
import { ShortcutsDialog } from "./Shortcuts";
import { SkipEmptyField, useEmptyFrames } from "./SkipEmpty";
import {
  activeDoc, addDoc, applyPalette, chosenCels, closeDoc, frameSpan, loadPalette, newSprite, openFromFile, refresh, requestQuit, run, saveDoc, savePalette, sequenceSprite, setColor, toast, undo, useApp, zoomFit, type DialogState, type Doc,
} from "../state/store";

type Sub = 1 | 2 | 3 | 4;
type SubStr = "1" | "2" | "3" | "4";
const subItems = [{ value: "1", label: "Ninguna" }, { value: "2", label: "2×2" }, { value: "3", label: "3×3" }, { value: "4", label: "4×4" }] as const;

const close = () => useApp.setState({ dialog: null });
const onOpenChange = (o: boolean) => { if (!o) close(); };
const errText = (e: unknown) => String((e as Error)?.message ?? e);

/* ───────────── S02 Nuevo sprite ───────────── */

function NewSpriteDialog() {
  const [w, setW] = useState(32);
  const [h, setH] = useState(32);
  const [validW, setValidW] = useState(true);
  const [validH, setValidH] = useState(true);
  const [sub, setSub] = useState<Sub>(1);
  const [bg, setBg] = useState<"transparent" | "white" | "black">("transparent");
  const [mode, setMode] = useState<"rgba" | "grayscale" | "indexed">("rgba");
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Nuevo sprite"
      size="sm"
      onSubmit={() => { newSprite(w, h, bg, sub, mode); close(); }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={!validW || !validH}>Crear</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="flex gap-4">
          <NumberField label="Ancho" value={w} min={1} max={4096} unit="px" onChange={setW} onValidityChange={setValidW} />
          <NumberField label="Alto" value={h} min={1} max={4096} unit="px" onChange={setH} onValidityChange={setValidH} />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-text-muted">Subdivisión de cada píxel</span>
          <Segmented label="Subdivisión de cada píxel" value={String(sub) as SubStr} onChange={(v) => setSub(Number(v) as Sub)} items={[...subItems]} />
          <p className="text-sm text-text-muted" aria-live="polite">
            {sub === 1 ? `${w}×${h} píxeles, sin sub-píxeles.` : `${w}×${h} píxeles de ${sub}×${sub} sub-píxeles: el archivo mide ${w * sub}×${h * sub}.`}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-text-muted">Fondo</span>
          <Segmented label="Fondo" value={bg} onChange={setBg} items={[{ value: "transparent", label: "Transparente" }, { value: "white", label: "Blanco" }, { value: "black", label: "Negro" }]} />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-text-muted">Modo de color</span>
          <Segmented label="Modo de color" value={mode} onChange={setMode} items={[{ value: "rgba", label: "RGBA" }, { value: "grayscale", label: "Escala de grises" }, { value: "indexed", label: "Indexado" }]} />
          <p className="text-sm text-text-muted" aria-live="polite">
            {mode === "rgba"
              ? "Cualquier color, con transparencia."
              : mode === "grayscale"
                ? "Solo grises: cada color se pinta con su gris equivalente. Empieza con 16 grises."
                : "Solo los colores de la paleta: se pinta el más parecido. Cambiar un color de la paleta cambia todos los píxeles que lo usan."}
          </p>
        </div>
      </div>
    </Dialog>
  );
}

/* ───────────── Resolución (subdivisión) ───────────── */

function ResolutionDialog({ doc }: { doc: Doc }) {
  const cur = doc.meta.subdivision;
  const [target, setTarget] = useState<Sub>(cur);
  const detail = useMemo(() => doc.engine.subpixel_detail(), [doc]);
  const lossy = target % cur !== 0 && detail > 0;
  const pw = doc.meta.width / cur;
  const ph = doc.meta.height / cur;
  const apply = () => {
    if (target !== cur) {
      run((d) => d.engine.set_subdivision(target));
      if (target === 1) useApp.setState({ unit: "pixel" });
      toast({ title: `Subdivisión: ${target === 1 ? "ninguna" : `${target}×${target}`}`, action: { label: "Deshacer", onClick: undo } });
    }
    close();
  };
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={`Resolución de ${doc.name}`}
      size="sm"
      actions={<>
        <DialogClose asChild><Button data-autofocus={lossy || undefined}>Cancelar</Button></DialogClose>
        <Button variant="primary" data-autofocus={!lossy || undefined} disabled={target === cur} onClick={apply}>{lossy ? "Reducir" : "Aplicar"}</Button>
      </>}
    >
      <div className="flex flex-col gap-3">
        <span className="text-sm text-text-muted">Subdivisión de cada píxel</span>
        <Segmented label="Subdivisión de cada píxel" value={String(target) as SubStr} onChange={(v) => setTarget(Number(v) as Sub)} items={[...subItems]} />
        <p className="text-sm text-text-muted" aria-live="polite">
          {pw}×{ph} píxeles{target > 1 ? ` de ${target}×${target} sub-píxeles: el archivo mide ${pw * target}×${ph * target}.` : ", sin sub-píxeles."}
        </p>
        {lossy && (
          <p className="flex gap-2 text-sm text-warning" role="alert">
            <CircleAlert size={16} className="mt-0.5 shrink-0" />
            <span>{detail} {detail === 1 ? "píxel tiene" : "píxeles tienen"} detalle fino. Cada uno pasará al color que más se repite en él. Podrás deshacerlo.</span>
          </p>
        )}
      </div>
    </Dialog>
  );
}

/* ───────────── S20 Tamaño del sprite ───────────── */

function SpriteSizeDialog({ doc }: { doc: Doc }) {
  const sub = doc.meta.subdivision;
  const pw = doc.meta.width / sub;
  const ph = doc.meta.height / sub;
  const [w, setW] = useState(pw);
  const [h, setH] = useState(ph);
  const [lock, setLock] = useState(true);
  const [valid, setValid] = useState({ w: true, h: true });
  const setWidth = (v: number) => { setW(v); if (lock) setH(Math.max(1, Math.round((v * ph) / pw))); };
  const setHeight = (v: number) => { setH(v); if (lock) setW(Math.max(1, Math.round((v * pw) / ph))); };
  const pctW = Math.round((w / pw) * 100);
  const pctH = Math.round((h / ph) * 100);
  const setPctW = (v: number) => setWidth(Math.max(1, Math.round((pw * v) / 100)));
  const setPctH = (v: number) => setHeight(Math.max(1, Math.round((ph * v) / 100)));
  const apply = () => {
    if (w === pw && h === ph) return close();
    run((d) => d.engine.resize_sprite(w, h));
    zoomFit();
    toast({ title: `Sprite escalado a ${w}×${h}`, action: { label: "Deshacer", onClick: undo } });
    close();
  };
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={`Tamaño de ${doc.name}`}
      size="md"
      onSubmit={apply}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={!valid.w || !valid.h}>Escalar</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="grid w-fit grid-cols-2 justify-items-end gap-x-6 gap-y-3">
          <NumberField label="Ancho" value={w} min={1} max={4096} unit="px" onChange={setWidth} onValidityChange={(v) => setValid((s) => ({ ...s, w: v }))} />
          <NumberField label="Alto" value={h} min={1} max={4096} unit="px" onChange={setHeight} onValidityChange={(v) => setValid((s) => ({ ...s, h: v }))} />
          <NumberField label="Escala horizontal" value={pctW} min={1} max={10000} unit="%" onChange={setPctW} />
          <NumberField label="Escala vertical" value={pctH} min={1} max={10000} unit="%" onChange={setPctH} />
        </div>
        <Checkbox label="Mantener la proporción" checked={lock} onChange={setLock} />
        <p className="text-sm text-text-muted" aria-live="polite">
          Ahora {pw}×{ph} píxeles. Cada píxel se copia del más cercano: sin mezclar colores.
          {sub > 1 ? " Los sub-píxeles se escalan con su píxel." : ""}
        </p>
      </div>
    </Dialog>
  );
}

/* ───────────── S21 Tamaño del lienzo ───────────── */

type Anchor = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
const anchorNames = ["arriba a la izquierda", "arriba", "arriba a la derecha", "a la izquierda", "en el centro", "a la derecha", "abajo a la izquierda", "abajo", "abajo a la derecha"];

function CanvasSizeDialog({ doc }: { doc: Doc }) {
  const sub = doc.meta.subdivision;
  const pw = doc.meta.width / sub;
  const ph = doc.meta.height / sub;
  const [w, setW] = useState(pw);
  const [h, setH] = useState(ph);
  const [anchor, setAnchor] = useState<Anchor>(4);
  const [valid, setValid] = useState({ w: true, h: true });
  const ax = anchor % 3;
  const ay = Math.floor(anchor / 3);
  const dw = w - pw;
  const dh = h - ph;
  const left = ax === 0 ? 0 : ax === 1 ? Math.floor(dw / 2) : dw;
  const top = ay === 0 ? 0 : ay === 1 ? Math.floor(dh / 2) : dh;
  const crops = dw < 0 || dh < 0;
  const apply = () => {
    if (dw === 0 && dh === 0) return close();
    run((d) => d.engine.resize_canvas(left, top, dw - left, dh - top));
    zoomFit();
    toast({ title: `Lienzo de ${w}×${h}`, action: { label: "Deshacer", onClick: undo } });
    close();
  };
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={`Lienzo de ${doc.name}`}
      size="sm"
      onSubmit={apply}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={!valid.w || !valid.h}>{crops ? "Recortar" : "Aplicar"}</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-6">
          <div className="flex flex-col gap-3">
            <NumberField label="Ancho" value={w} min={1} max={4096} unit="px" onChange={setW} onValidityChange={(v) => setValid((s) => ({ ...s, w: v }))} />
            <NumberField label="Alto" value={h} min={1} max={4096} unit="px" onChange={setH} onValidityChange={(v) => setValid((s) => ({ ...s, h: v }))} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span id="anchor-label" className="text-sm text-text-muted">Ancla</span>
            <div role="radiogroup" aria-labelledby="anchor-label" className="grid grid-cols-3 gap-1" onKeyDown={(e) => {
              // Intro aplica, como en el resto del diálogo; las flechas mueven el ancla.
              if (e.key === "Enter") { e.preventDefault(); e.currentTarget.closest("form")?.requestSubmit(); return; }
              const i = roving(e, "grid", 3);
              if (i >= 0) setAnchor(i as Anchor);
            }}>
              {anchorNames.map((n, i) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={anchor === i}
                  aria-label={`Contenido ${n}`}
                  data-roving
                  tabIndex={anchor === i ? 0 : -1}
                  onClick={() => setAnchor(i as Anchor)}
                  className={clsx(
                    "size-7 rounded-sm border outline-none focus-visible:ring-2 focus-visible:ring-focus",
                    anchor === i ? "border-accent bg-accent" : "border-border-input bg-surface-raised hover:bg-surface-hover",
                  )}
                />
              ))}
            </div>
          </div>
        </div>
        <p className={clsx("text-sm", crops ? "text-warning" : "text-text-muted")} aria-live="polite">
          {crops
            ? `Se recortará lo que quede fuera de ${w}×${h}. Podrás deshacerlo.`
            : dw === 0 && dh === 0 ? `El lienzo mide ${pw}×${ph} píxeles.` : `Se añaden ${dw} × ${dh} píxeles transparentes; el dibujo queda ${anchorNames[anchor]}.`}
        </p>
      </div>
    </Dialog>
  );
}

/* ───────────── Frames a exportar ───────────── */

type Range = "all" | "current" | `tag:${number}`;

function rangeOptions(doc: Doc) {
  return [
    { value: "all" as Range, label: `Todos (${doc.meta.frames.length})` },
    { value: "current" as Range, label: `Frame actual (${doc.frame + 1})` },
    ...doc.meta.tags.map((t, i) => ({ value: `tag:${i}` as Range, label: `${t.name} (${t.from + 1}–${t.to + 1})` })),
  ];
}

const tagOf = (doc: Doc, r: Range) => (r.startsWith("tag:") ? doc.meta.tags[Number(r.slice(4))] : undefined);

function framesOf(doc: Doc, r: Range): number[] {
  if (r === "current") return [doc.frame];
  const t = tagOf(doc, r);
  if (t) return Array.from({ length: t.to - t.from + 1 }, (_, i) => t.from + i);
  return doc.meta.frames.map((_, i) => i);
}

/** `frames` (los de `r`, o los que quedan) en el orden en que se reproducen. */
function played(doc: Doc, r: Range, frames: number[]): number[] {
  const t = tagOf(doc, r);
  return t && frames.length > 0 ? Array.from(Engine.play_order(0, frames.length - 1, t.direction), (i) => frames[i]) : frames;
}

function RangeField({ doc, value, onChange }: { doc: Doc; value: Range; onChange: (r: Range) => void }) {
  const opts = rangeOptions(doc);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-text-muted">Frames</span>
      {opts.length <= 4 ? (
        <Segmented label="Frames" value={value} onChange={onChange} items={opts} />
      ) : (
        <select aria-label="Frames" value={value} onChange={(e) => onChange(e.target.value as Range)} className="h-7 w-full rounded-sm border border-border-input bg-bg px-2 text-base text-text">
          {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}
    </div>
  );
}

function ResolutionField({ doc, value, onChange }: { doc: Doc; value: "pixel" | "subpixel"; onChange: (v: "pixel" | "subpixel") => void }) {
  const sub = doc.meta.subdivision;
  if (sub === 1) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm text-text-muted">Resolución</span>
      <Segmented label="Resolución" value={value} onChange={onChange} items={[{ value: "subpixel", label: `Sub-píxel (${sub}×)` }, { value: "pixel", label: "Píxel" }]} />
      <p className="text-sm text-text-muted">{value === "pixel" ? "Un píxel de salida por píxel: cada bloque toma su color mayoritario." : "Conserva el detalle fino: cada sub-píxel es un píxel de salida."}</p>
    </div>
  );
}

async function finish(title: string, path: string | null) {
  toast({ kind: "success", title, action: platform.native && path ? { label: "Mostrar en Finder", onClick: () => void platform.reveal(path) } : undefined });
}

/** Deja que la interfaz responda. Con la ventana oculta, los temporizadores van a uno por segundo. */
const breathe = () => new Promise<void>((done) => {
  if (!document.hidden) return void setTimeout(done);
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => done();
  port2.postMessage(null);
});

class Cancelled extends Error {}

/** Recorre los frames. `saved` dice qué queda guardado si se cancela con `n` hechos. */
type Each = (frames: number[], step: (frame: number, i: number) => void | Promise<void>, saved?: (n: number) => string) => Promise<void>;

/** Una exportación en curso: cómo va y cómo cancelarla (entre un frame y el siguiente). */
function useExport() {
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<{ n: number; of: number } | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const start = async (job: (each: Each, check: () => Promise<void>) => Promise<void>) => {
    if (running.current) return;
    const { signal } = (running.current = new AbortController());
    setBusy(true);
    await breathe();
    try {
      await job(async (frames, step, saved) => {
        const began = performance.now();
        let last = -Infinity;
        for (const [i, f] of frames.entries()) {
          if (performance.now() - last > 30) {
            // Si va a ser cosa de un momento, la barra solo molestaría.
            if (performance.now() - began > 300) setAt({ n: i, of: frames.length });
            await breathe();
            last = performance.now();
          }
          if (signal.aborted) throw new Cancelled(saved?.(i));
          await step(f, i);
        }
      }, async () => {
        // Por si se ha cancelado mientras se montaba el archivo.
        await breathe();
        if (signal.aborted) throw new Cancelled();
      });
    } catch (e) {
      if (e instanceof Cancelled) toast({ kind: "info", title: `Exportación cancelada. ${e.message || "No se ha guardado nada."}` });
      else toast({ kind: "error", title: `No se pudo exportar. ${errText(e)}` });
    } finally {
      running.current = null;
      setBusy(false);
      setAt(null);
    }
  };
  /** Cerrar el diálogo a media exportación la cancela, y el diálogo se queda. */
  const onOpenChange = (o: boolean) => {
    if (o) return;
    if (running.current) running.current.abort();
    else close();
  };
  return { busy, at, start, onOpenChange };
}

function ExportProgress({ at }: { at: { n: number; of: number } | null }) {
  if (!at) return null;
  return (
    <div className="mt-4 flex flex-col gap-1.5">
      <p className="text-sm text-text-muted tabular-nums">Frame {at.n + 1} de {at.of}</p>
      <ProgressBar label="Exportando los frames" value={Math.round((at.n / at.of) * 100)} />
    </div>
  );
}

/* ───────────── S24 Exportar ───────────── */

function ExportDialog({ doc }: { doc: Doc }) {
  const multi = doc.meta.frames.length > 1;
  const [format, setFormat] = useState<"png" | "gif" | "sequence" | "ase">(multi ? "gif" : "png");
  const [range, setRange] = useState<Range>(format === "png" ? "current" : "all");
  const [scale, setScale] = useState(4);
  const [validScale, setValidScale] = useState(true);
  const [res, setRes] = useState<"pixel" | "subpixel">("subpixel");
  const { busy, at, start, onOpenChange } = useExport();
  const sub = doc.meta.subdivision;
  const k = res === "pixel" ? 1 : sub;
  const ow = (doc.meta.width / sub) * k * scale;
  const oh = (doc.meta.height / sub) * k * scale;
  const base = stripExt(doc.name);
  const px = res === "pixel";
  const [skip, setSkip] = useState(false);
  const animated = format === "gif" || format === "sequence";
  const span = framesOf(doc, format === "png" ? "current" : range);
  const empty = useEmptyFrames(skip && animated, doc.engine, doc.meta.revision, span, px, format === "gif");
  const kept = span.filter((f) => !empty.includes(f));
  const frames = format === "gif" ? played(doc, range, kept) : kept;
  const nothing = frames.length === 0;

  const go = () => start(async (each, check) => {
    if (format === "png") {
      const t = await platform.pickSave(`${base}.png`, "png");
      if (!t) return;
      await platform.write(t, doc.engine.export_png(doc.frame, scale, px));
      close();
      await finish("PNG exportado", t.path);
    } else if (format === "gif") {
      const t = await platform.pickSave(`${base}.gif`, "gif");
      if (!t) return;
      const out = doc.engine.start_gif(scale, px);
      try {
        await each(frames, (f) => out.add(doc.engine, f));
        const gif = out.finish(doc.engine, t.name);
        await check();
        await platform.write(t, gif);
      } finally {
        out.free();
      }
      close();
      await finish("GIF exportado", t.path);
    } else if (format === "ase") {
      const t = await platform.pickSave(`${base}.ase`, "ase");
      if (!t) return;
      await platform.write(t, doc.engine.export_ase(px));
      close();
      await finish("Sprite exportado", t.path);
    } else {
      const t = await platform.pickSave(`${base}-1.png`, "png");
      if (!t) return;
      const stem = stripExt(t.name).replace(/-\d+$/, "");
      const digits = String(frames.length).length;
      await each(frames, async (f, i) => {
        const name = `${stem}-${String(i + 1).padStart(digits, "0")}.png`;
        const target = i === 0 && t.name === name ? t : platform.sibling(t, name);
        await platform.write(target, doc.engine.export_png(f, scale, px));
      }, (n) => (n === 0 ? "" : n === 1 ? `Se ha guardado 1 de ${frames.length} PNG.` : `Se han guardado ${n} de ${frames.length} PNG.`));
      close();
      await finish(`${frames.length} PNG exportados`, t.path);
    }
  });

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={`Exportar ${doc.name}`}
      keepOpen={busy}
      size="md"
      onSubmit={() => { if (!nothing) void go(); }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" loading={busy} disabled={nothing || (!validScale && format !== "ase")}>Exportar…</Button></>}
    >
      <div inert={busy} className={clsx("flex flex-col gap-4", busy && "opacity-60")}>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-text-muted">Formato</span>
          <Segmented label="Formato" value={format} onChange={(v) => { setFormat(v); if (v !== "png" && range === "current") setRange("all"); }} items={[
            { value: "png", label: "PNG (un frame)" }, { value: "gif", label: "GIF animado" }, { value: "sequence", label: "Secuencia PNG" }, { value: "ase", label: ".ase" },
          ]} />
        </div>
        {animated && <RangeField doc={doc} value={range} onChange={setRange} />}
        {animated && <SkipEmptyField checked={skip} onChange={setSkip} skipped={empty.length} of={span.length} />}
        {format !== "ase" && <div className="flex items-end gap-4">
          <NumberField label="Escala" value={scale} min={1} max={64} unit="×" onChange={setScale} onValidityChange={setValidScale} />
          <p className="pb-1 text-sm text-text-muted tabular-nums" aria-live="polite">
            {ow}×{oh} px{format !== "png" && ` · ${frames.length} ${frames.length === 1 ? "frame" : "frames"}`}
          </p>
        </div>}
        <ResolutionField doc={doc} value={res} onChange={setRes} />
        {format === "ase" && (
          <p className="text-sm text-text-muted">
            Para seguir en otro editor de pixel art: lleva las capas, los grupos, los frames, las etiquetas y la paleta.
            {doc.meta.layers.some((l) => l.clip) && " Las capas recortadas van ya recortadas."}
          </p>
        )}
        {format === "gif" && <p className="text-sm text-text-muted">El GIF guarda hasta 256 colores y la transparencia es total o nada. {range.startsWith("tag:") && "Se reproduce en la dirección de la etiqueta."}</p>}
      </div>
      <ExportProgress at={at} />
    </Dialog>
  );
}

/* ───────────── S25 Sprite sheet ───────────── */

function SheetDialog({ doc }: { doc: Doc }) {
  const [layout, setLayout] = useState<"horizontal" | "vertical" | "grid">("horizontal");
  const [range, setRange] = useState<Range>("all");
  const [padding, setPadding] = useState(0);
  const [pow2, setPow2] = useState(false);
  const [scale, setScale] = useState(1);
  const [res, setRes] = useState<"pixel" | "subpixel">("subpixel");
  const { busy, at, start, onOpenChange } = useExport();
  const sub = doc.meta.subdivision;
  const k = res === "pixel" ? 1 : sub;
  const fw = (doc.meta.width / sub) * k * scale;
  const fh = (doc.meta.height / sub) * k * scale;
  const [skip, setSkip] = useState(false);
  const span = framesOf(doc, range);
  const empty = useEmptyFrames(skip, doc.engine, doc.meta.revision, span, res === "pixel", false);
  const frames = span.filter((f) => !empty.includes(f));
  const n = frames.length;
  const lost = empty.length > 0 ? doc.meta.tags.filter((t) => Array.from({ length: t.to - t.from + 1 }, (_, i) => t.from + i).every((f) => empty.includes(f))).map((t) => `«${t.name}»`) : [];
  const cells = Math.max(1, n);
  const cols = layout === "horizontal" ? cells : layout === "vertical" ? 1 : Math.ceil(Math.sqrt(cells));
  const rows = Math.ceil(cells / cols);
  const up = (v: number) => (pow2 ? 2 ** Math.ceil(Math.log2(Math.max(1, v))) : v);
  const sw = up(cols * fw + padding * (cols - 1));
  const sh = up(rows * fh + padding * (rows - 1));
  const go = () => start(async (each, check) => {
    const t = await platform.pickSave(`${stripExt(doc.name)}-sheet.png`, "png");
    if (!t) return;
    const out = doc.engine.start_sheet(n, layout, padding, pow2, scale, res === "pixel");
    try {
      out.skip(new Uint32Array(empty));
      await each(frames, (f) => out.add(doc.engine, f));
      const png = out.finish(doc.engine, t.name);
      await check();
      await platform.write(t, png);
      await platform.write(platform.sibling(t, `${stripExt(t.name)}.json`), new TextEncoder().encode(out.json()));
    } finally {
      out.free();
    }
    close();
    await finish("Sprite sheet exportado (PNG + JSON)", t.path);
  });
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Exportar sprite sheet"
      keepOpen={busy}
      size="md"
      onSubmit={() => { if (n > 0) void go(); }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" loading={busy} disabled={n === 0}>Exportar…</Button></>}
    >
      <div inert={busy} className={clsx("flex flex-col gap-4", busy && "opacity-60")}>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-text-muted">Disposición</span>
          <Segmented label="Disposición" value={layout} onChange={setLayout} items={[{ value: "horizontal", label: "En fila" }, { value: "vertical", label: "En columna" }, { value: "grid", label: "Matriz" }]} />
        </div>
        <RangeField doc={doc} value={range} onChange={setRange} />
        <SkipEmptyField checked={skip} onChange={setSkip} skipped={empty.length} of={span.length} />
        <div className="flex gap-4">
          <NumberField label="Escala" value={scale} min={1} max={64} unit="×" onChange={setScale} />
          <NumberField label="Separación" value={padding} min={0} max={64} unit="px" onChange={setPadding} />
        </div>
        <Checkbox label="Tamaño en potencia de dos (64, 128, 256…)" checked={pow2} onChange={(v) => setPow2(v === true)} />
        <ResolutionField doc={doc} value={res} onChange={setRes} />
        {/* Alto fijo: si el texto crece al salir de un campo, el botón se mueve y el clic se pierde. */}
        <p className="min-h-[3lh] text-sm text-text-muted tabular-nums" aria-live="polite">
          {n > 0 && `${n} ${n === 1 ? "frame" : "frames"} de ${fw}×${fh} en ${cols}×${rows}: la imagen mide ${sw}×${sh}. Junto a ella se guarda un JSON con la posición y la duración de cada frame y las etiquetas.`}
          {n > 0 && lost.length > 0 && ` Sin frames, no ${lost.length === 1 ? "sale la etiqueta" : "salen las etiquetas"} ${lost.join(", ")}.`}
        </p>
      </div>
      <ExportProgress at={at} />
    </Dialog>
  );
}

/* ───────────── S26 Importar sprite sheet ───────────── */

/** Sitio para la vista previa de la hoja (px). */
const PREVIEW = { w: 448, h: 208 };

/** Corte más probable: cuadros del alto (o ancho) de la tira, o el múltiplo de 8 más grande que encaje. */
function guessCell(w: number, h: number): [number, number] {
  if (w > h && w % h === 0) return [h, h];
  if (h > w && h % w === 0) return [w, w];
  const k = [32, 16, 8].find((n) => w > n && h > n && w % n === 0 && h % n === 0);
  return k ? [k, k] : [w, h];
}

interface Cut { x: number; y: number; w: number; h: number; gap_x: number; gap_y: number }

/** La hoja con sus celdas marcadas, a escala entera si cabe. */
function SheetPreview({ name, sheet, w, h, cut: o, cols, rows }: { name: string; sheet: Engine; w: number; h: number; cut: Cut; cols: number; rows: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fit = Math.min(PREVIEW.w / w, PREVIEW.h / h);
  const k = fit >= 1 ? Math.floor(fit) : fit;
  useEffect(() => {
    const cv = canvas.current!;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.max(1, Math.round(w * k * dpr));
    cv.height = Math.max(1, Math.round(h * k * dpr));
    const ctx = cv.getContext("2d")!;
    const img = document.createElement("canvas");
    img.width = w;
    img.height = h;
    img.getContext("2d")!.putImageData(new ImageData(framePixels(sheet, 0).slice(), w, h), 0, 0);
    ctx.imageSmoothingEnabled = k < 1;
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    if (cols * rows > 2000) return;
    ctx.strokeStyle = getComputedStyle(cv).getPropertyValue("--color-focus");
    ctx.lineWidth = Math.max(1, Math.round(dpr));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const at = (v: number) => Math.round(v * k * dpr);
        const x = at(o.x + c * (o.w + o.gap_x)), y = at(o.y + r * (o.h + o.gap_y));
        ctx.strokeRect(x + 0.5, y + 0.5, at(o.w) - 1, at(o.h) - 1);
      }
    }
  }, [sheet, w, h, k, cols, rows, o]);
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={`${name}, cortada en ${cols} por ${rows}`}
      style={{ width: w * k, height: h * k, imageRendering: k >= 1 ? "pixelated" : "auto", background: "repeating-conic-gradient(var(--px-checker-a) 0 25%, var(--px-checker-b) 0 50%) 0 0 / 16px 16px" }}
    />
  );
}

function ImportSheetDialog({ name, sheet }: { name: string; sheet: Engine }) {
  const { width: w, height: h } = useMemo(() => readMeta(sheet), [sheet]);
  const [o, setO] = useState(() => {
    const [cw, ch] = guessCell(w, h);
    return { x: 0, y: 0, w: cw, h: ch, gap_x: 0, gap_y: 0, by_columns: false, skip_empty: true, duration_ms: 100 };
  });
  const change = (p: Partial<typeof o>) => setO((s) => ({ ...s, ...p }));
  const json = JSON.stringify(o);
  const [cols, rows, n] = useMemo(() => [...sheet.slice_info(json)], [sheet, json]);
  const left = cols ? w - o.x - cols * o.w - (cols - 1) * o.gap_x : 0;
  const below = rows ? h - o.y - rows * o.h - (rows - 1) * o.gap_y : 0;
  const rest = [left > 0 && `${left} px a la derecha`, below > 0 && `${below} px abajo`].filter(Boolean).join(" y ");

  const go = () => {
    try {
      const e = sheet.slice(json, newSeed());
      close();
      addDoc(e, stripExt(name));
    } catch (e) {
      toast({ kind: "error", title: errText(e) });
    }
  };
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Importar sprite sheet"
      size="md"
      onSubmit={() => { if (n > 0) go(); }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={n === 0}>{n === 1 ? "Importar 1 frame" : `Importar ${n} frames`}</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-center overflow-hidden rounded-sm border border-border p-2" style={{ height: PREVIEW.h + 18 }}>
          <SheetPreview name={name} sheet={sheet} w={w} h={h} cut={o} cols={cols} rows={rows} />
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-2 justify-items-end">
          <NumberField label="Ancho del frame" value={o.w} min={1} max={w} unit="px" onChange={(v) => change({ w: v })} />
          <NumberField label="Alto del frame" value={o.h} min={1} max={h} unit="px" onChange={(v) => change({ h: v })} />
          <NumberField label="Columnas" value={cols} min={1} max={w} onChange={(c) => change({ w: Math.max(1, Math.floor((w - o.x - (c - 1) * o.gap_x) / c)) })} />
          <NumberField label="Filas" value={rows} min={1} max={h} onChange={(r) => change({ h: Math.max(1, Math.floor((h - o.y - (r - 1) * o.gap_y) / r)) })} />
          <NumberField label="Empieza en X" value={o.x} min={0} max={w - 1} unit="px" onChange={(v) => change({ x: v })} />
          <NumberField label="Empieza en Y" value={o.y} min={0} max={h - 1} unit="px" onChange={(v) => change({ y: v })} />
          <NumberField label="Separación X" value={o.gap_x} min={0} max={w} unit="px" onChange={(v) => change({ gap_x: v })} />
          <NumberField label="Separación Y" value={o.gap_y} min={0} max={h} unit="px" onChange={(v) => change({ gap_y: v })} />
        </div>
        <div className="flex items-center justify-between gap-4">
          <Segmented label="Orden de los frames" size="sm" value={o.by_columns ? "columns" : "rows"} onChange={(v) => change({ by_columns: v === "columns" })} items={[{ value: "rows", label: "Por filas" }, { value: "columns", label: "Por columnas" }]} />
          <NumberField label="Cada frame dura" value={o.duration_ms} min={1} max={65535} unit="ms" onChange={(v) => change({ duration_ms: v })} />
        </div>
        <Checkbox label="Saltar las celdas vacías" checked={o.skip_empty} onChange={(v) => change({ skip_empty: v === true })} />
        <p className="text-sm text-text-muted tabular-nums" aria-live="polite">
          {n === 0 ? "Con esas medidas no sale ningún frame." : `La imagen mide ${w}×${h}: ${cols}×${rows} celdas de ${o.w}×${o.h}.`}
          {n > 0 && rest && ` Sobran ${rest}.`}
        </p>
      </div>
    </Dialog>
  );
}

/* ───────────── Imágenes como animación ───────────── */

/** El sprite, en bucle; quieto si se pide menos movimiento. */
function LoopPreview({ label, sprite, ms }: { label: string; sprite: Engine; ms: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width: w, height: h, frames } = useMemo(() => readMeta(sprite), [sprite]);
  const fit = Math.min(PREVIEW.w / w, PREVIEW.h / h);
  const k = fit >= 1 ? Math.floor(fit) : fit;
  const at = useRef(0);
  useEffect(() => {
    const show = () => canvas.current?.getContext("2d")!.putImageData(new ImageData(framePixels(sprite, at.current).slice(), w, h), 0, 0);
    show();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => {
      at.current = (at.current + 1) % frames.length;
      show();
    }, Math.max(16, ms));
    return () => clearInterval(t);
  }, [sprite, w, h, frames.length, ms]);
  return (
    <canvas
      ref={canvas}
      width={w}
      height={h}
      role="img"
      aria-label={label}
      style={{ width: w * k, height: h * k, imageRendering: k >= 1 ? "pixelated" : "auto", background: "repeating-conic-gradient(var(--px-checker-a) 0 25%, var(--px-checker-b) 0 50%) 0 0 / 16px 16px" }}
    />
  );
}

function SequenceDialog({ name, files, sprite, mixed, apart }: Extract<DialogState, { kind: "sequence" }>) {
  const [ms, setMs] = useState(100);
  const { width: w, height: h } = useMemo(() => readMeta(sprite), [sprite]);
  const n = files.length;
  const go = () => {
    try {
      const e = sequenceSprite(files, ms);
      close();
      addDoc(e, name);
    } catch (e) {
      toast({ kind: "error", title: errText(e) });
    }
  };
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Abrir como animación"
      size="md"
      onSubmit={go}
      actions={<>
        {apart && <Button variant="ghost" className="mr-auto" onClick={() => { close(); files.forEach(openFromFile); }}>Abrir por separado</Button>}
        <DialogClose asChild><Button>Cancelar</Button></DialogClose>
        <Button type="submit" variant="primary" data-autofocus>Abrir {n} frames</Button>
      </>}
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-center overflow-hidden rounded-sm border border-border p-2" style={{ height: PREVIEW.h + 18 }}>
          <LoopPreview label={`${name}, en movimiento`} sprite={sprite} ms={ms} />
        </div>
        <NumberField label="Cada frame dura" value={ms} min={1} max={65535} unit="ms" onChange={setMs} />
        <p className="text-sm text-text-muted tabular-nums">
          {n} imágenes por orden de nombre, de {files[0].name} a {files[n - 1].name}.
          {mixed ? ` No miden todas lo mismo: el sprite será de ${w}×${h} píxeles y cada una irá centrada.` : ` Miden ${w}×${h} píxeles.`}
        </p>
      </div>
    </Dialog>
  );
}

/* ───────────── S29 Cambios sin guardar ───────────── */

function UnsavedDialog({ docId, then }: { docId: string; then: "close" | "quit" }) {
  const doc = useApp((s) => s.docs.find((d) => d.id === docId));
  if (!doc) return null;
  const proceed = async () => {
    close();
    closeDoc(docId, true);
    if (then === "quit" && requestQuit()) {
      await recoveryIdle();
      await platform.quit();
    }
  };
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      role="alertdialog"
      size="sm"
      title={`¿Guardar los cambios de ${doc.name}?`}
      description="Si no los guardas, perderás lo que hiciste desde la última vez."
      onKeyDown={(e) => { if (e.metaKey && e.key === "Backspace") { e.preventDefault(); void proceed(); } }}
      actions={<>
        <Button variant="ghost" className="mr-auto" aria-keyshortcuts="Meta+Backspace" title="No guardar (⌘⌫)" onClick={() => void proceed()}>No guardar</Button>
        <DialogClose asChild><Button>Cancelar</Button></DialogClose>
        <Button variant="primary" data-autofocus onClick={async () => { if (await saveDoc(docId)) await proceed(); }}>Guardar</Button>
      </>}
    />
  );
}

function SaveErrorDialog({ docId, message }: { docId: string; message: string }) {
  const doc = useApp((s) => s.docs.find((d) => d.id === docId));
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      role="alertdialog"
      size="sm"
      title={`No se pudo guardar ${doc?.name ?? "el documento"}`}
      description={`${message} Tus cambios siguen abiertos.`}
      actions={<>
        <DialogClose asChild><Button className="mr-auto" variant="ghost">Cancelar</Button></DialogClose>
        <Button onClick={() => { close(); void saveDoc(docId); }}>Reintentar</Button>
        <Button variant="primary" data-autofocus onClick={() => { close(); void saveDoc(docId, true); }}>Guardar en otra ubicación…</Button>
      </>}
    />
  );
}

/* ───────────── S30 Recuperar trabajo ───────────── */

const when = new Intl.DateTimeFormat("es", { dateStyle: "long", timeStyle: "short" });

function RecoveryDialog() {
  const list = useApp((s) => s.recovery);
  const [busy, setBusy] = useState(false);
  const act = (f: () => Promise<unknown>) => async () => {
    setBusy(true);
    await f();
    setBusy(false);
    // Con la última resuelta no queda nada que decidir.
    if (useApp.getState().recovery.length === 0) close();
  };
  if (list.length === 0) {
    return (
      <Dialog open onOpenChange={onOpenChange} title="Recuperar trabajo sin guardar" size="sm" actions={<DialogClose asChild><Button variant="primary" data-autofocus>Cerrar</Button></DialogClose>}>
        <p className="text-base">No hay nada que recuperar.</p>
        <p className="mt-2 text-sm text-text-muted">Mientras dibujas, SpriteFox guarda una copia cada pocos segundos. Si se cierra de golpe, la encontrarás aquí.</p>
      </Dialog>
    );
  }
  const one = list.length === 1;
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={one ? "Hay un sprite sin guardar" : `Hay ${list.length} sprites sin guardar`}
      description={`SpriteFox se cerró antes de que ${one ? "lo guardaras" : "los guardaras"}. ${one ? "Esta copia tiene" : "Estas copias tienen"} los últimos cambios.`}
      actions={<>
        <DialogClose asChild><Button>Ahora no</Button></DialogClose>
        <Button variant="primary" data-autofocus loading={busy} onClick={act(async () => { for (const b of list) await restoreBackup(b); })}>{one ? "Recuperar" : "Recuperar todos"}</Button>
      </>}
    >
      <ul aria-label="Copias" className="flex flex-col divide-y divide-border rounded-sm ring-1 ring-border">
        {list.map((b) => (
          <li key={b.id} className="flex items-center gap-2 px-2.5 py-1.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base">{b.name}</span>
              <span className="block truncate text-sm text-text-muted">{when.format(b.savedAt)}</span>
            </span>
            {!one && <Button size="sm" disabled={busy} aria-label={`Recuperar ${b.name}`} onClick={act(() => restoreBackup(b))}>Recuperar</Button>}
            <Button size="sm" variant="danger" disabled={busy} aria-label={`Borrar la copia de ${b.name}`} onClick={act(() => discardBackup(b))}>Borrar</Button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/* ───────────── S14 Propiedades de capa ───────────── */

function LayerDialog({ doc, layerId }: { doc: Doc; layerId: number }) {
  const l = doc.meta.layers.find((x) => x.id === layerId);
  const [name, setName] = useState(l?.name ?? "");
  const [opacity, setOpacity] = useState(l?.opacity ?? 255);
  const [clip, setClip] = useState(l?.clip ?? false);
  const [onionIgnore, setOnionIgnore] = useState(l?.onion_ignore ?? false);
  const [blend, setBlend] = useState<string>(l?.blend ?? "normal");
  const guide = l?.reference;
  const [place, setPlace] = useState(guide && ([guide.x, guide.y, guide.w, guide.h] as Place));
  const [placeOk, setPlaceOk] = useState(true);
  if (!l) return null;
  const i = doc.meta.layers.findIndex((x) => x.id === layerId);
  const canClip = l.kind === "image" && !l.is_background && doc.meta.layers.slice(0, i).some((o) => o.parent === l.parent && o.kind === "image");
  const empty = name.trim() === "";
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={guide ? "Imagen de referencia" : l.kind === "group" ? "Propiedades del grupo" : "Propiedades de capa"}
      size="sm"
      onSubmit={() => { if (!empty && placeOk) { run((d) => d.engine.layer_set(layerId, JSON.stringify(guide ? { name, opacity, ...(String(place) !== String([guide.x, guide.y, guide.w, guide.h]) && { place }) } : { name, opacity, clip: clip && canClip, onion_ignore: onionIgnore, blend }))); close(); } }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={empty || !placeOk}>Aplicar</Button></>}
    >
      <div className="flex flex-col gap-4">
        <TextField label="Nombre" value={name} onChange={setName} maxLength={256} autoFocus error={empty ? "Escribe un nombre." : null} />
        <div className="flex items-end gap-3">
          <div className="flex flex-1 flex-col gap-1.5">
            <span className="text-sm text-text-muted">Opacidad</span>
            <Slider label="Opacidad" value={opacity} onChange={setOpacity} max={255} disabled={l.is_background} />
          </div>
          <NumberField label="Opacidad" hideLabel value={opacity} min={0} max={255} onChange={setOpacity} disabled={l.is_background} />
        </div>
        {guide && place ? (
          <ReferenceFields
            place={place}
            sub={doc.meta.subdivision}
            locked={isLocked(doc, l)}
            onChange={setPlace}
            onValidityChange={setPlaceOk}
            note={`Imagen de ${guide.image_width}×${guide.image_height}. Es una guía: no sale al exportar ni se puede pintar en ella.`}
          />
        ) : l.is_background ? <p className="text-sm text-text-muted">El fondo siempre es opaco.</p> : (
          <div className="flex flex-col gap-1.5">
            <Select label="Modo de fusión" value={blend} onChange={setBlend} options={BLEND_MODES.map(([value, label]) => ({ value, label }))} />
            <p className="text-sm text-text-muted">{l.kind === "group" ? "El grupo entero se mezcla así con lo que hay debajo." : "Cómo se mezclan sus colores con los de debajo."}</p>
          </div>
        )}
        {l.kind === "image" && (
          <div className="flex flex-col gap-2">
            <Switch
              label="Recortar a la capa de abajo"
              checked={clip && canClip}
              disabled={!canClip}
              onChange={setClip}
              description={canClip ? "Solo se ve donde la capa de abajo tiene píxeles: sombras y luces que no se salen." : "Hace falta una capa de imagen debajo, en el mismo grupo."}
            />
            <Switch label="Ignorar en el papel cebolla" checked={onionIgnore} onChange={setOnionIgnore} description="Sus píxeles no aparecen en los frames vecinos." />
          </div>
        )}
      </div>
    </Dialog>
  );
}

/* ───────────── S16 Duración del frame ───────────── */

function FrameDialog({ doc }: { doc: Doc }) {
  const [from, to] = frameSpan(doc);
  const durs = doc.meta.frames.slice(from, to + 1).map((f) => f.duration_ms);
  const mixed = durs.some((d) => d !== durs[0]);
  const [ms, setMs] = useState(durs[0] ?? 100);
  const [valid, setValid] = useState(true);
  const many = to > from;
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={many ? `Frames ${from + 1} a ${to + 1}` : `Frame ${from + 1}`}
      size="sm"
      onSubmit={() => { run((d) => d.engine.frame_set_duration_range(from, to, ms)); close(); }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={!valid}>Aplicar</Button></>}
    >
      <NumberField label="Duración" value={ms} min={1} max={65535} unit="ms" onChange={setMs} onValidityChange={setValid} />
      <p className="mt-2 text-sm text-text-muted">
        {many && mixed ? `Ahora duran entre ${Math.min(...durs)} y ${Math.max(...durs)} ms; todos pasarán a durar lo mismo. ` : many ? `Se aplica a los ${to - from + 1} frames. ` : ""}
        {Math.round(1000 / ms)} frames por segundo si todos duraran lo mismo.
      </p>
    </Dialog>
  );
}

const directions: { value: Direction; label: string }[] = [
  { value: "forward", label: "Hacia delante" },
  { value: "reverse", label: "Hacia atrás" },
  { value: "ping_pong", label: "Ida y vuelta" },
  { value: "ping_pong_reverse", label: "Vuelta e ida" },
];

/* ───────────── S15 Propiedades del cel ───────────── */

function CelDialog({ doc }: { doc: Doc }) {
  const cels = chosenCels(doc);
  const [opacity, setOpacity] = useState(cels[0]?.opacity ?? 255);
  if (!cels.length) return null;
  const many = cels.length > 1;
  const mixed = cels.some((c) => c.opacity !== cels[0].opacity);
  const layer = doc.meta.layers.find((l) => l.id === cels[0].layer)!;
  const faded = doc.meta.layers.some((l) => l.opacity < 255 && cels.some((c) => c.layer === l.id));
  const [from, to] = frameSpan(doc);
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={many ? `Propiedades de ${cels.length} cels` : "Propiedades del cel"}
      description={many ? undefined : `${layer.name}, frame ${cels[0].frame + 1}`}
      size="sm"
      onSubmit={() => { run((d) => d.engine.cels_opacity(new Uint32Array(cels.map((c) => c.layer)), from, to, opacity)); close(); }}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary">Aplicar</Button></>}
    >
      <div className="flex items-end gap-3">
        <div className="flex flex-1 flex-col gap-1.5">
          <span className="text-sm text-text-muted">Opacidad</span>
          <Slider label="Opacidad" value={opacity} onChange={setOpacity} max={255} />
        </div>
        <NumberField label="Opacidad" hideLabel value={opacity} min={0} max={255} onChange={setOpacity} />
      </div>
      <p className="mt-2 text-sm text-text-muted">
        {mixed && "Ahora no todos tienen la misma; pasarán a tenerla. "}
        {faded && "Se suma a la de la capa. "}
        {doc.meta.color_mode === "indexed" && "Este sprite usa solo los colores de su paleta: al mezclarse pueden salir otros. "}
        {!mixed && !faded && doc.meta.color_mode !== "indexed" && (many ? "Cada cel conserva su dibujo." : "Solo cambia este frame; los demás se quedan como están.")}
      </p>
    </Dialog>
  );
}

/** S17: crear una etiqueta o, con `index`, editarla. */
function TagDialog({ doc, index }: { doc: Doc; index?: number }) {
  const n = doc.meta.frames.length;
  const tag = index !== undefined ? doc.meta.tags[index] : undefined;
  const [a, b] = frameSpan(doc);
  const [name, setName] = useState(tag?.name ?? `Etiqueta ${doc.meta.tags.length + 1}`);
  const [from, setFrom] = useState((tag?.from ?? a) + 1);
  const [to, setTo] = useState((tag?.to ?? (b > a ? b : n - 1)) + 1);
  const [direction, setDirection] = useState<Direction>(tag?.direction ?? "forward");
  const [repeat, setRepeat] = useState(tag?.repeat ?? 0);
  const [color, setColor] = useState((tag?.color ?? TAG_COLORS[doc.meta.tags.length % TAG_COLORS.length]).slice(0, 7));
  const bad = from > to;
  const ok = !bad && !!name.trim();
  const submit = () => {
    if (!ok) return;
    const props = { name: name.trim(), from: from - 1, to: to - 1, direction, repeat, color };
    run((d) => {
      if (tag) {
        d.engine.tag_set(index!, JSON.stringify(props));
      } else {
        d.engine.tag_add(from - 1, to - 1, name.trim());
        d.engine.tag_set(JSON.parse(d.engine.meta()).tags.length - 1, JSON.stringify(props));
      }
    });
    close();
  };
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={tag ? "Propiedades de etiqueta" : "Nueva etiqueta"}
      size="sm"
      onSubmit={submit}
      actions={
        <>
          {tag && (
            <Button variant="danger" className="mr-auto" onClick={() => { run((d) => d.engine.tag_remove(index!)); close(); }}>Borrar etiqueta</Button>
          )}
          <DialogClose asChild><Button>Cancelar</Button></DialogClose>
          <Button type="submit" variant="primary" disabled={!ok}>{tag ? "Aplicar" : "Crear"}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField label="Nombre" value={name} onChange={setName} maxLength={256} autoFocus />
        <div className="flex flex-col items-start gap-2">
          <NumberField label="Desde el frame" value={from} min={1} max={n} onChange={setFrom} />
          <NumberField label="Hasta el frame" value={to} min={1} max={n} onChange={setTo} />
        </div>
        {bad && <p role="alert" className="text-sm text-danger">El primer frame tiene que ir antes que el último.</p>}
        <Select label="Dirección" value={direction} onChange={(v) => setDirection(v as Direction)} options={directions} width="w-36" />
        <div className="flex flex-col items-start gap-1">
          <NumberField label="Repeticiones" value={repeat} min={0} max={65535} onChange={setRepeat} />
          <p className="text-sm text-text-muted">{repeat === 0 ? "0: se repite sin fin." : `Al reproducir, se para tras ${repeat} ${repeat === 1 ? "vuelta" : "vueltas"}.`}</p>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm text-text-muted">Color</legend>
          <div role="radiogroup" aria-label="Color de la etiqueta" className="flex gap-1.5" onKeyDown={(e) => roving(e, "horizontal")}>
            {TAG_COLORS.map((c) => {
              const hex = c.slice(0, 7);
              const on = hex === color;
              return (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={TAG_COLOR_NAMES[c] ?? hex}
                  data-roving
                  tabIndex={on ? 0 : -1}
                  onClick={() => setColor(hex)}
                  className={clsx("size-6 rounded-sm", on && "ring-2 ring-text ring-offset-2 ring-offset-surface-raised")}
                  style={{ background: hex }}
                />
              );
            })}
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}

/* ───────────── S19 Propiedades del sprite ───────────── */

function SpriteInfoDialog({ doc }: { doc: Doc }) {
  const m = doc.meta;
  const rows: [string, string][] = [
    ["Tamaño", `${m.width / m.subdivision}×${m.height / m.subdivision} píxeles`],
    ["Subdivisión", m.subdivision === 1 ? "Ninguna" : `${m.subdivision}×${m.subdivision} (el archivo mide ${m.width}×${m.height})`],
    ["Modo de color", m.color_mode === "indexed" ? "Indexado" : m.color_mode === "grayscale" ? "Escala de grises" : "RGBA"],
    ["Capas", String(m.layers.length)],
    ["Frames", String(m.frames.length)],
    ["Duración total", `${m.frames.reduce((a, f) => a + f.duration_ms, 0)} ms`],
    ["Paleta", `${m.palette.length} colores`],
    ["Archivo", doc.path ?? (doc.target ? doc.target.name : "Sin guardar")],
  ];
  return (
    <Dialog open onOpenChange={onOpenChange} title={`Propiedades de ${doc.name}`} size="sm" actions={<DialogClose asChild><Button variant="primary" data-autofocus>Cerrar</Button></DialogClose>}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-text-muted">{k}</dt>
            <dd className="min-w-0 break-words tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}

/* ───────────── S22 Modo de color ───────────── */

function ColorModeDialog({ doc }: { doc: Doc }) {
  const from = doc.meta.color_mode;
  const [mode, setMode] = useState<"rgba" | "grayscale" | "indexed">(from === "rgba" ? "indexed" : "rgba");
  const [dither, setDither] = useState(false);
  const apply = () => {
    run((d) => d.engine.set_color_mode(mode, dither && mode === "indexed"));
    close();
  };
  const what =
    mode === from
      ? "Ya está en este modo."
      : mode === "rgba"
        ? "Ningún píxel cambia; a partir de ahora se puede pintar con cualquier color y transparencia."
        : mode === "grayscale"
          ? "Cada color pasa a su gris equivalente, también los de la paleta."
          : `Cada píxel pasa al color más parecido de la paleta (${doc.meta.palette.length} colores), sin transparencias a medias.`;
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Modo de color"
      size="sm"
      onSubmit={apply}
      actions={<><DialogClose asChild><Button>Cancelar</Button></DialogClose><Button type="submit" variant="primary" disabled={mode === from}>Convertir</Button></>}
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-muted">Ahora: {from === "indexed" ? "indexado" : from === "grayscale" ? "escala de grises" : "RGBA"}.</p>
        <Segmented label="Convertir a" value={mode} onChange={setMode} items={[{ value: "rgba", label: "RGBA" }, { value: "grayscale", label: "Escala de grises" }, { value: "indexed", label: "Indexado" }]} />
        <p className="text-sm text-text-muted" aria-live="polite">{what} Se deshace en un paso.</p>
        {mode === "indexed" && from !== "indexed" && (
          <Switch label="Tramado" description="Mezcla colores de la paleta en un patrón fino para imitar los que faltan, en lugar de dejar bandas" checked={dither} onChange={setDither} />
        )}
      </div>
    </Dialog>
  );
}

/* ───────────── Historial de deshacer ───────────── */

function HistoryDialog({ doc }: { doc: Doc }) {
  const rev = doc.meta.revision;
  const h = useMemo(() => JSON.parse(doc.engine.history()) as { undo: string[]; redo: string[] }, [doc, rev]);
  const n = h.undo.length;
  /** Ir al paso k: 0 = antes de todo, n = el estado actual, n + j = rehacer j. */
  const go = (k: number) => {
    run((d) => {
      for (let i = n; i > k; i--) d.engine.undo();
      for (let i = n; i < k; i++) d.engine.redo();
    });
  };
  const items = [
    { k: 0, label: "Al abrir o crear", done: true },
    ...h.undo.map((label, i) => ({ k: i + 1, label, done: true })),
    ...h.redo.map((label, i) => ({ k: n + i + 1, label, done: false })),
  ];
  return (
    <Dialog open onOpenChange={onOpenChange} title="Historial" size="sm" actions={<DialogClose asChild><Button variant="primary">Cerrar</Button></DialogClose>}>
      <p className="mb-2 text-sm text-text-muted">Elige un paso para volver a él. Los pasos en gris se pueden rehacer hasta que hagas un cambio nuevo.</p>
      <ol aria-label="Pasos" className="flex max-h-72 flex-col overflow-y-auto rounded-sm ring-1 ring-border" onKeyDown={(e) => roving(e, "vertical")}>
        {items.map((it) => (
          <li key={it.k}>
            <button
              type="button"
              data-roving
              tabIndex={it.k === n ? 0 : -1}
              aria-current={it.k === n ? "step" : undefined}
              data-autofocus={it.k === n ? true : undefined}
              onClick={() => go(it.k)}
              className={clsx(
                "flex w-full items-center gap-2 px-2.5 py-1 text-left text-sm hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
                it.k === n && "bg-surface-selected",
                !it.done && "text-text-muted",
              )}
            >
              <span className="w-6 shrink-0 text-right tabular-nums text-text-muted">{it.k}</span>
              <span className="truncate first-letter:uppercase">{it.label}</span>
            </button>
          </li>
        ))}
      </ol>
    </Dialog>
  );
}

/* ───────────── S11 Editar paleta ───────────── */

/** Paletas incluidas, o una de un archivo. */
function LoadPalette({ doc }: { doc: Doc }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover title="Cargar una paleta" side="top" open={open} onOpenChange={setOpen} trigger={<Button variant="ghost">Cargar…</Button>}>
      <div className="flex flex-col gap-0.5">
        {PALETTES.map((p) => (
          <button
            key={p.name}
            type="button"
            className="flex h-8 items-center gap-2 rounded-sm px-1.5 text-left text-sm hover:bg-surface-hover"
            onClick={() => { setOpen(false); applyPalette(doc.id, new TextEncoder().encode(p.colors.join("\n")), p.name); }}
          >
            <span className="min-w-0 flex-1 truncate">{p.name} <span className="text-text-muted">{p.about}</span></span>
            <span aria-hidden className="flex h-4 w-16 shrink-0 overflow-hidden rounded-xs">
              {p.colors.filter((_, i) => i % Math.ceil(p.colors.length / 16) === 0).map((c, i) => <span key={i} className="flex-1" style={{ background: c }} />)}
            </span>
          </button>
        ))}
        <Button variant="ghost" className="mt-1 justify-start" onClick={() => { setOpen(false); void loadPalette(); }}>Desde un archivo…</Button>
        <p className="px-1.5 pt-1 text-xs text-text-muted">
          Cambia la paleta entera: .gpl, .pal, .hex o los colores de una PNG.
          {doc.meta.color_mode === "indexed" && " Los píxeles pasan al color más parecido."}
        </p>
      </div>
    </Popover>
  );
}

function PaletteDialog({ doc }: { doc: Doc }) {
  const colors = doc.meta.palette.map(normColor);
  const fg = useApp((s) => s.fg);
  const [index, setIndex] = useState(Math.max(0, colors.indexOf(fg)));
  const [draft, setDraft] = useState(colors[index] ?? "#000000");
  const current = colors[index];
  // Una paleta nueva puede tener menos colores.
  useEffect(() => setIndex((i) => Math.max(0, Math.min(i, colors.length - 1))), [colors.length]);
  useEffect(() => setDraft(current ?? "#000000"), [index, current]);
  const changed = current !== undefined && draft !== current;
  const sections = paletteSections(doc.meta);
  const here = Math.max(0, sections.findIndex((s) => index >= s.start && index < s.start + s.colors.length));
  const pos = index - sections[here].start;
  /** Lo que se cambió al pasar a otro color, para poder deshacerlo aquí mismo. */
  const [applied, setApplied] = useState<{ index: number; rev: number } | null>(null);
  const undoable = applied !== null && doc.engine.revision() === applied.rev;
  const apply = () => {
    if (changed) run((d) => d.engine.set_palette_entry(index, withAlpha(draft)));
  };
  /** Pasa a otro color; lo retocado en este se queda. */
  const pick = (i: number) => {
    if (i === index) return;
    apply();
    setApplied(changed ? { index, rev: doc.engine.revision() } : null);
    setIndex(i);
  };
  const place = (section: number, at: number) => {
    apply();
    const to = run((d) => d.engine.palette_place(index, section, at));
    if (to !== undefined) setIndex(to);
  };
  /** Un paso antes o después; en el borde de un grupo, pasa al de al lado. */
  const size = sections[here].colors.length;
  const canMove = { before: pos > 0 || here > 0, after: pos < size - 1 || here < sections.length - 1 };
  const before = () => (pos > 0 ? place(here, pos - 1) : place(here - 1, 256));
  const after = () => (pos < size - 1 ? place(here, pos + 1) : place(here + 1, 0));
  const remove = () => {
    run((d) => d.engine.palette_remove(index));
    setIndex(Math.max(0, Math.min(index, colors.length - 2)));
  };
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Editar paleta"
      size="md"
      onSubmit={() => { if (changed) { apply(); setColor("fg", draft); } }}
      actions={<>
        <div className="mr-auto flex gap-1">
          <LoadPalette doc={doc} />
          <Button variant="ghost" onClick={() => void savePalette()}>Guardar…</Button>
        </div>
        <DialogClose asChild><Button>{changed ? "Descartar" : "Cerrar"}</Button></DialogClose>
        <Button type="submit" variant="primary" disabled={!changed}>Cambiar el color {index}</Button>
      </>}
    >
      <div className="flex gap-4">
        <div className="flex w-48 shrink-0 flex-col gap-2">
          <span className="text-sm text-text-muted">Elige una entrada</span>
          {sections.map((s) => (s.colors.length > 0 || sections.length === 1) && (
            <div key={s.id ?? "none"} className="flex flex-col gap-1">
              {s.id !== null && <span className="truncate text-xs text-text-muted">{s.name}</span>}
              <PaletteGrid colors={s.colors} offset={s.start} label={s.id === null ? undefined : `${s.name}, ${s.colors.length} colores`} fg={current === undefined ? -1 : index - s.start} bg={-1} onPick={(i) => pick(s.start + i)} />
            </div>
          ))}
          {current !== undefined && (
            <div className="flex items-center gap-1">
              <span className="mr-auto text-sm text-text-muted">Color {index}</span>
              <IconButton label="Mover antes" tooltipSide="bottom" disabled={!canMove.before} onClick={before}><ArrowLeft size={14} /></IconButton>
              <IconButton label="Mover después" tooltipSide="bottom" disabled={!canMove.after} onClick={after}><ArrowRight size={14} /></IconButton>
              <IconButton label={`Quitar el color ${index} de la paleta`} tooltipSide="bottom" onClick={remove}><Trash2 size={14} /></IconButton>
            </div>
          )}
          <div role="status" className="empty:hidden">
            {undoable && (
              <p className="flex items-center gap-2 text-sm">
                <span className="mr-auto">Color {applied.index} cambiado</span>
                <Button size="sm" variant="ghost" onClick={() => { undo(); setApplied(null); setIndex(applied.index); }}>Deshacer</Button>
              </p>
            )}
          </div>
          {current !== undefined && sections.length > 1 && (
            <Select
              label="Grupo"
              value={String(here)}
              onChange={(v) => place(Number(v), 256)}
              options={sections.map((s, i) => ({ value: String(i), label: s.id === null ? "Sin grupo" : s.name }))}
            />
          )}
          <p className="max-w-52 text-xs text-text-muted">
            {doc.meta.color_mode === "indexed"
              ? "Sprite indexado: cambiar un color recolorea sus píxeles; quitarlo los pasa al más parecido que quede."
              : "Quitar o mover un color no cambia los píxeles ya pintados."}
          </p>
        </div>
        <div className="min-w-0 flex-1">
          {current !== undefined && <ColorPicker key={index} value={draft} onChange={setDraft} />}
        </div>
      </div>
    </Dialog>
  );
}

/* ───────────── S27 Ajustes ───────────── */

/** Muestra de color que abre el selector (colores propios del damero). */
function ColorSwatchButton({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  return (
    <Popover
      title={label}
      side="bottom"
      trigger={<button type="button" aria-label={`${label}, ${value}. Cambiar`} className="size-7 rounded-xs ring-1 ring-border-input" style={{ background: value }} />}
    >
      <ColorPicker value={value} alpha={false} onChange={(hex) => onChange(hex.slice(0, 7))} />
    </Popover>
  );
}

function PrefsDialog() {
  const theme = useApp((s) => s.theme);
  const wheelZooms = useApp((s) => s.wheelZooms);
  const uiScale = useApp((s) => s.uiScale);
  const checker = useApp((s) => s.checker);
  const setChecker = (p: Partial<typeof checker>) => useApp.setState((s) => ({ checker: { ...s.checker, ...p } }));
  return (
    <Dialog open onOpenChange={onOpenChange} title="Ajustes" size="sm" actions={<DialogClose asChild><Button variant="primary" data-autofocus>Hecho</Button></DialogClose>}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-text-muted">Apariencia</span>
          <Segmented label="Apariencia" value={theme} onChange={(v) => useApp.setState({ theme: v })} items={[{ value: "dark", label: "Oscura" }, { value: "light", label: "Clara" }]} />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-text-muted">Tamaño de la interfaz</span>
          <Segmented
            label="Tamaño de la interfaz"
            value={String(uiScale)}
            onChange={(v) => useApp.setState({ uiScale: Number(v) })}
            items={[{ value: "0.9", label: "90 %" }, { value: "1", label: "100 %" }, { value: "1.1", label: "110 %" }, { value: "1.25", label: "125 %" }, { value: "1.5", label: "150 %" }]}
          />
          {!platform.native && <p className="text-xs text-text-muted">En el navegador, usa su propio zoom (⌘ +); aquí solo se guarda para la app.</p>}
        </div>
        <Switch label="Zoom con la rueda" description="Si está apagado, la rueda desplaza y ⌘ + rueda hace zoom" checked={wheelZooms} onChange={(v) => useApp.setState({ wheelZooms: v })} />
        <div className="h-px bg-border" />
        <div className="flex flex-col gap-3">
          <div>
            <p className="text-base">Damero de transparencia</p>
            <p className="text-sm text-text-muted">El fondo que se ve donde no hay color.</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-text-muted">Tamaño del cuadro</span>
            <Segmented
              label="Tamaño del cuadro"
              value={checker.size}
              onChange={(v) => setChecker({ size: v })}
              items={[{ value: "small", label: "Pequeño" }, { value: "medium", label: "Mediano" }, { value: "large", label: "Grande" }, { value: "pixel", label: "Un píxel" }]}
            />
            {checker.size === "pixel" && <p className="text-xs text-text-muted">Un cuadro por píxel del sprite: crece con el zoom.</p>}
          </div>
          <Select
            label="Colores"
            value={checker.colors}
            onChange={(v) => setChecker({ colors: v as typeof checker.colors })}
            width="w-48"
            options={[{ value: "theme", label: "Según la apariencia" }, { value: "dark", label: "Grises oscuros" }, { value: "light", label: "Grises claros" }, { value: "custom", label: "Elegir los colores" }]}
          />
          {checker.colors === "custom" && (
            <div className="flex items-center gap-2">
              <ColorSwatchButton label="Primer color del damero" value={checker.a} onChange={(a) => setChecker({ a })} />
              <ColorSwatchButton label="Segundo color del damero" value={checker.b} onChange={(b) => setChecker({ b })} />
              <span className="text-sm text-text-muted">Dos colores parecidos molestan menos al dibujar.</span>
            </div>
          )}
        </div>
        <div className="h-px bg-border" />
        <ClaudeSettings />
        <div className="h-px bg-border" />
        <p className="text-sm text-text-muted">SpriteFox {Engine.version()} · motor en Rust (wasm) · código abierto bajo AGPL-3.0 o posterior · código fuente en <span className="select-text">github.com/RafaelRojasCov/SpriteFox</span></p>
      </div>
    </Dialog>
  );
}

/** Texto para copiar, con su botón. */
function CopyBlock({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <span className="text-sm text-text-muted">{label}</span>
        <IconButton
          label={copied ? "Copiado" : `Copiar: ${label}`}
          tooltipSide="left"
          onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </IconButton>
      </div>
      <pre
        tabIndex={0}
        aria-label={label}
        className="max-h-32 overflow-auto rounded-sm bg-bg p-2 font-mono text-xs break-all whitespace-pre-wrap outline-none select-text ring-1 ring-border ring-inset focus-visible:ring-2 focus-visible:ring-focus"
      >
        {value}
      </pre>
    </div>
  );
}

/** Ajustes › Conexión con Claude (MCP). */
function ClaudeSettings() {
  const live = useApp((s) => s.claudeLive);
  const mode = useApp((s) => s.claudeMode);
  const [exe, setExe] = useState("");
  useEffect(() => void claudeSetup().then((s) => setExe(s.exe)), []);
  const cmds = claudeCommands(exe || "spritefox", mode === "files");
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-base">Conexión con Claude</p>
        <p className="text-sm text-text-muted">Claude puede leer y dibujar tus sprites con las herramientas de SpriteFox (MCP).</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm text-text-muted">Cómo se conecta</span>
        <Segmented
          label="Cómo se conecta Claude"
          value={mode}
          onChange={(v) => useApp.setState({ claudeMode: v })}
          items={[{ value: "live", label: "Con SpriteFox abierto" }, { value: "files", label: "Con archivos" }]}
        />
        <p className="text-xs text-text-muted">
          {mode === "live"
            ? "Claude trabaja en la pestaña activa y ves cada cambio al momento. Todo se deshace con ⌘Z."
            : "Claude abre y guarda archivos .spritefox por su cuenta, sin necesidad de tener SpriteFox abierto."}
        </p>
      </div>
      {mode === "live" && (
        <Switch
          label="Permitir que Claude use esta ventana"
          description="Solo desde este Mac: el puente escucha en 127.0.0.1 y pide un token que guarda SpriteFox."
          checked={live}
          onChange={(v) => useApp.setState({ claudeLive: v })}
        />
      )}
      <CopyBlock label="Claude Code (en la terminal)" value={cmds.code} />
      <CopyBlock label="Claude Desktop (claude_desktop_config.json)" value={cmds.desktop} />
    </div>
  );
}

/* ───────────── Anfitrión ───────────── */

export function DialogHost() {
  const dialog = useApp((s) => s.dialog);
  const doc = useApp((s) => s.docs.find((d) => d.id === s.activeId) ?? null);
  if (!dialog) return null;
  const needsDoc: DialogState["kind"][] = ["spriteSize", "canvasSize", "resolution", "export", "sheet", "layer", "frame", "tag", "spriteInfo", "palette"];
  if (needsDoc.includes(dialog.kind) && !doc) return null;
  switch (dialog.kind) {
    case "new": return <NewSpriteDialog />;
    case "resolution": return <ResolutionDialog doc={doc!} />;
    case "spriteSize": return <SpriteSizeDialog doc={doc!} />;
    case "canvasSize": return <CanvasSizeDialog doc={doc!} />;
    case "export": return <ExportDialog doc={doc!} />;
    case "sheet": return <SheetDialog doc={doc!} />;
    case "sequence": return <SequenceDialog {...dialog} />;
    case "importSheet": return <ImportSheetDialog name={dialog.name} sheet={dialog.sheet} />;
    case "unsaved": return <UnsavedDialog docId={dialog.docId} then={dialog.then} />;
    case "saveError": return <SaveErrorDialog docId={dialog.docId} message={dialog.message} />;
    case "layer": return <LayerDialog key={dialog.layerId} doc={doc!} layerId={dialog.layerId} />;
    case "frame": return <FrameDialog doc={doc!} />;
    case "tag": return <TagDialog key={dialog.index ?? "new"} doc={doc!} index={dialog.index} />;
    case "spriteInfo": return <SpriteInfoDialog doc={doc!} />;
    case "palette": return <PaletteDialog doc={doc!} />;
    case "colorMode": return <ColorModeDialog doc={doc!} />;
    case "recovery": return <RecoveryDialog />;
    case "history": return <HistoryDialog doc={doc!} />;
    case "prefs": return <PrefsDialog />;
    case "shortcuts": return <ShortcutsDialog />;
    case "cel": return <CelDialog doc={doc!} />;
  }
}

/* Para tests y depuración. */
export const _internal = { activeDoc, refresh };
