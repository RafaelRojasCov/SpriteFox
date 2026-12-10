/**
 * Guardar: cómo se llama, de qué tipo y, en la app, en qué carpeta. Sale para el
 * documento (⌘S, ⇧⌘S) y, en la app, para cualquier archivo que se exporte.
 */
import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { platform, type FileKind, type SaveTarget } from "../platform";
import { badName, join } from "../platform/folders";
import { DOC_TYPES, saveAs, SCALES, type DocType } from "../state/save";
import { readName, useSaveRequest, type FileType, type SaveRequest } from "../state/saveRequest";
import { useApp, type Doc } from "../state/store";
import { Button } from "../ui/button";
import { Checkbox, NumberField, Select, TextField } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { ExportProgress, ResolutionField, useExport } from "./exporting";
import { FolderBrowser, rememberFolder, useFolder } from "./FolderBrowser";
import { exportRatio, RatioField } from "./SpriteProperties";

export function SaveDialog() {
  const request = useSaveRequest((s) => s.request);
  return request && <SaveForm request={request} />;
}

const withExts = (t: FileType) => `${t.label} (${[t.ext, ...(t.also ?? [])].map((e) => `.${e}`).join(" + ")})`;
const names = new Intl.ListFormat("es", { type: "conjunction" });
/** Cómo lo llama el navegador al descargarlo. */
const webKind: Record<DocType, FileKind> = { spritefox: "spritefox", godot: "tres", sheet: "png", png: "png", gif: "gif", ase: "ase" };

function SaveForm({ request }: { request: SaveRequest }) {
  const doc = useApp((s) => s.docs.find((d) => d.id === request.docId));
  const [typeId, setTypeId] = useState(request.type);
  const [name, setName] = useState(request.name);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Los que ya están y se van a reemplazar, si se dice que sí. */
  const [replace, setReplace] = useState<string[] | null>(null);
  const [scales, setScales] = useState(SCALES);
  const [validScale, setValidScale] = useState(true);
  const [res, setRes] = useState<"pixel" | "subpixel">("subpixel");
  const [ratio, setRatio] = useState(true);
  const [project, setProject] = useState(true);
  const folder = useFolder(request.dir);
  const { busy, at, start, onOpenChange } = useExport(() => request.answer(null), setError);
  const checking = useRef(false);
  const form = useRef<HTMLDivElement>(null);

  const type = request.types.find((t) => t.id === typeId) ?? request.types[0];
  const copy = !!doc && type.id !== "spritefox";
  const scale = doc ? scales[type.id] : undefined;
  const stem = name.trim().normalize("NFC");
  const bad = badName(name);
  const file = `${stem}.${type.ext}`;
  const dir = folder.opened?.contents ? folder.opened.dir : null;

  // Se ha cerrado el documento que se iba a guardar.
  const gone = !!request.docId && !doc;
  useEffect(() => {
    if (gone) request.answer(null);
  }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Los archivos que se van a escribir en la carpeta. */
  const written = () => {
    if (!doc) return request.files?.(file) ?? [file];
    return [file, ...(type.also ?? []).map((e) => `${stem}.${e}`), ...(copy && project && !doc.target ? [`${stem}.spritefox`] : [])];
  };

  const rename = (text: string) => {
    const r = readName(text, request.types, type);
    setName(r.name);
    setTypeId(r.type.id);
    setError(null);
  };

  /** El nombre de uno de la lista, aunque no sea de un tipo que se pueda elegir. */
  const takeName = (text: string) => {
    rename(text);
    setName(readName(text, [...request.types, ...DOC_TYPES], type).name);
  };

  const go = () => {
    setReplace(null);
    if (dir) rememberFolder(dir);
    const target: SaveTarget | null = dir ? { name: file, path: join(dir, file) } : null;
    if (!doc) return target && request.answer({ target, project: false });
    void start(async (each, check) => {
      const t = target ?? (await platform.pickSave(file, webKind[type.id as DocType]));
      if (!t) return;
      const saved = await saveAs(doc.id, type.id as DocType, t, { scale: scale ?? 1, pixel: res === "pixel", ratio }, project, each, check);
      request.answer({ target: t, project: saved });
    });
  };

  const submit = async () => {
    setTried(true);
    setError(null);
    if (bad) return form.current?.querySelector("input")?.focus();
    if (!platform.folders) return go();
    if (!dir || checking.current) return;
    checking.current = true;
    try {
      const all = written();
      const found = await platform.folders.check(dir, all);
      const folders = all.filter((_, i) => found[i] === "folder");
      const files = all.filter((_, i) => found[i] === "file");
      if (folders.length) setError(`Ya hay una carpeta que se llama ${folders[0]}. Elige otro nombre.`);
      else if (files.length) setReplace(files);
      else go();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      checking.current = false;
    }
  };

  if (gone) return null;
  return (
    <>
      <Dialog
        open
        over
        keepOpen
        onOpenChange={onOpenChange}
        title={request.title}
        size={platform.native ? "lg" : "md"}
        onSubmit={() => void submit()}
        // ⌘S otra vez: ya se está guardando.
        onKeyDown={(e) => { if (e.metaKey && e.key.toLowerCase() === "s") e.preventDefault(); }}
        actions={<>
          <DialogClose asChild><Button>Cancelar</Button></DialogClose>
          <Button type="submit" variant="primary" loading={busy} disabled={(platform.native && !dir) || (scale !== undefined && !validScale)}>Guardar</Button>
        </>}
      >
        <div ref={form} inert={busy} className={clsx("flex flex-col gap-4", busy && "opacity-60")}>
          <TextField label="Nombre" value={name} onChange={rename} suffix={`.${type.ext}`} error={tried || name ? bad : null} autoFocus />
          {request.types.length > 1 ? (
            <Select label="Tipo" width="w-80" value={type.id} onChange={(v) => { setTypeId(v); setError(null); }} options={request.types.map((t) => ({ value: t.id, label: withExts(t) }))} />
          ) : (
            <p className="text-sm text-text-muted">Tipo: <span className="text-base text-text">{withExts(type)}</span></p>
          )}
          {platform.native && <FolderBrowser folder={folder} onFile={takeName} />}
          {copy && (
            <div className="flex flex-col gap-3">
              {scale !== undefined && (
                <div className="flex items-end gap-4">
                  <NumberField label="Escala" value={scale} min={1} max={64} unit="×" onChange={(v) => setScales((s) => ({ ...s, [type.id]: v }))} onValidityChange={setValidScale} />
                  <Size doc={doc} type={type.id} scale={scale} pixel={res === "pixel"} ratio={ratio} />
                </div>
              )}
              <ResolutionField doc={doc} value={res} onChange={setRes} />
              {scale !== undefined && <RatioField doc={doc} value={ratio} onChange={setRatio} />}
              {type.id === "godot" && (
                <p className="text-sm text-text-muted">
                  Los frames para un AnimatedSprite2D, con una animación por etiqueta. Lleva los dos archivos juntos a tu proyecto y, para verlo nítido, pon en Godot el filtro de texturas en Nearest.
                </p>
              )}
              <div className="flex flex-col gap-1.5">
                <Checkbox label="Guardar también el proyecto (.spritefox)" checked={project} onChange={setProject} />
                <p className="text-sm text-text-muted">
                  {!project ? "Solo sale una copia: las capas y lo demás siguen sin guardar."
                    : doc.target ? `En su archivo, ${doc.target.name}.`
                    : "Al lado y con el mismo nombre, para no perder las capas."}
                </p>
              </div>
            </div>
          )}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        </div>
        <ExportProgress at={at} />
      </Dialog>
      {replace && (
        <Dialog
          open
          over
          onOpenChange={(o) => { if (!o) setReplace(null); }}
          role="alertdialog"
          size="sm"
          title={`¿Reemplazar ${names.format(replace)}?`}
          description={replace.length > 1 ? "Ya hay archivos con esos nombres en esta carpeta. Si sigues, se pierde lo que tienen." : "Ya hay un archivo con ese nombre en esta carpeta. Si sigues, se pierde lo que tiene."}
          actions={<>
            <DialogClose asChild><Button data-autofocus>Cancelar</Button></DialogClose>
            <Button variant="danger" onClick={go}>Reemplazar</Button>
          </>}
        />
      )}
    </>
  );
}

/** Lo que va a medir. */
function Size({ doc, type, scale, pixel, ratio }: { doc: Doc; type: string; scale: number; pixel: boolean; ratio: boolean }) {
  const { width, height, subdivision, frames } = doc.meta;
  const [rx, ry] = exportRatio(doc, ratio);
  const k = (pixel ? 1 / subdivision : 1) * scale;
  const size = `${width * k * rx}×${height * k * ry} px`;
  return (
    <p className="pb-1 text-sm text-text-muted tabular-nums" aria-live="polite">
      {type === "png" ? size : `${frames.length} ${frames.length === 1 ? "frame" : "frames"} de ${size}`}
    </p>
  );
}
