/**
 * Build del navegador: abrir con un <input type=file>; guardar con la API de
 * acceso a archivos si existe (guardar de nuevo sobrescribe), si no, descarga.
 */
import { isSprite, OPEN_KINDS, type FileKind, type Platform, type SaveTarget } from "./index";

const mime: Record<FileKind, string> = { spritefox: "application/zip", png: "image/png", gif: "image/gif", ase: "application/octet-stream", json: "application/json", tres: "text/plain", anim: "text/plain", palette: "text/plain", glb: "model/gltf-binary", spritefox3d: "application/zip" };
const ext: Record<FileKind, string> = { spritefox: ".spritefox", png: ".png", gif: ".gif", ase: ".ase", json: ".json", tres: ".tres", anim: ".anim", palette: ".gpl", glb: ".glb", spritefox3d: ".spritefox3d" };

type Picker = (o: object) => Promise<{ name: string; createWritable: () => Promise<{ write: (b: Blob) => Promise<void>; close: () => Promise<void> }> }>;
const showSave = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;

/*
 * Las descargas van en cola, separadas: Safari descarta las que llegan en el
 * mismo instante que otra (secuencia PNG, sprite sheet + JSON).
 */
let queue: Promise<void> = Promise.resolve();
const GAP_MS = 250;

function download(name: string, bytes: Uint8Array, type: string): Promise<void> {
  queue = queue.then(
    () =>
      new Promise<void>((done) => {
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        setTimeout(done, GAP_MS);
      }),
  );
  return queue;
}

const kindOf = (name: string): FileKind => (name.endsWith(".png") ? "png" : name.endsWith(".gif") ? "gif" : name.endsWith(".ase") ? "ase" : name.endsWith(".json") ? "json" : name.endsWith(".tres") ? "tres" : name.endsWith(".anim") || name.endsWith(".meta") ? "anim" : name.endsWith(".glb") ? "glb" : name.endsWith(".spritefox3d") ? "spritefox3d" : "spritefox");

const readAll = (files: File[]) =>
  Promise.all(files.map(async (f) => ({ name: f.name, path: null, bytes: new Uint8Array(await f.arrayBuffer()) })));

/** El navegador no dice qué se copió antes: en cuanto se copia algo en SpriteFox, manda lo suyo. */
let ours = false;

/** El navegador puede recolectar un `<input>` suelto antes de mostrar el selector, y entonces no se abre: hay que retenerlo. */
const picking = new Set<HTMLInputElement>();

export const webPlatform: Platform = {
  native: false,
  folders: null,
  openFiles(kind = "sprite", multiple = true) {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      picking.add(input);
      const done = (files: Parameters<typeof resolve>[0]) => {
        picking.delete(input);
        resolve(files);
      };
      input.type = "file";
      input.multiple = multiple;
      input.accept = OPEN_KINDS[kind].extensions.map((e) => `.${e}`).join(",");
      input.onchange = async () => done(await readAll([...(input.files ?? [])]));
      input.addEventListener("cancel", () => done([]));
      input.click();
    });
  },
  async readPath() {
    throw new Error("En el navegador no se pueden abrir rutas.");
  },
  async sequence() {
    return [];
  },
  async copiedImage() {
    if (ours) return null;
    for (const item of (await navigator.clipboard?.read?.()) ?? []) {
      if (item.types.includes("image/png")) return new Uint8Array(await (await item.getType("image/png")).arrayBuffer());
    }
    return null;
  },
  async copied(png) {
    ours = true;
    if (png) await navigator.clipboard?.write?.([new ClipboardItem({ "image/png": new Blob([png as BlobPart], { type: "image/png" }) })]);
  },
  async pickSave(suggested, kind) {
    if (showSave) {
      try {
        const handle = await showSave({ suggestedName: suggested, types: [{ description: kind.toUpperCase(), accept: { [mime[kind]]: [ext[kind]] } }] });
        return { name: handle.name, path: null, handle };
      } catch (e) {
        if ((e as DOMException).name === "AbortError") return null;
      }
    }
    return { name: suggested, path: null };
  },
  async write(target: SaveTarget, bytes) {
    const h = target.handle as Awaited<ReturnType<Picker>> | undefined;
    if (h) {
      const w = await h.createWritable();
      await w.write(new Blob([bytes as BlobPart]));
      await w.close();
    } else {
      await download(target.name, bytes, mime[kindOf(target.name)]);
    }
  },
  sibling(_t, name) {
    return { name, path: null };
  },
  async reveal() {},
  onMenu() {
    return () => {};
  },
  onCloseRequested(cb) {
    window.addEventListener("beforeunload", (e) => {
      if (!cb()) e.preventDefault();
    });
  },
  onFileDrop(cb) {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = async (e: DragEvent) => {
      e.preventDefault();
      cb(await readAll([...(e.dataTransfer?.files ?? [])].filter((f) => isSprite(f.name))));
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  },
  onOpenRequest() {
    return () => {};
  },
  async quit() {},
  setTitle(title) {
    document.title = title;
  },
  setMenuState() {},
  setMenuKeys() {},
  // En el navegador, la presión viene en los propios eventos del puntero.
  onPen() {
    return () => {};
  },
  // En el navegador, la escala la pone el zoom del propio navegador (⌘+).
  setScale() {},
};
