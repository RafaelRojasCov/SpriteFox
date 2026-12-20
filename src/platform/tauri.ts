import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { askFiles } from "../state/openRequest";
import { askWhere } from "../state/saveRequest";
import { staleThumb } from "../state/recentThumbs";
import { tauriFolders } from "./folders";
import { baseName, isSprite, stripExt, type FileKind, type Platform, type SaveTarget } from "./index";

/** Qué se guarda, y con qué extensiones. */
const saves: Record<FileKind, { title: string; types: Record<string, string> }> = {
  spritefox: { title: "Guardar el proyecto", types: { spritefox: "Proyecto de SpriteFox" } },
  png: { title: "Guardar la imagen", types: { png: "Imagen PNG" } },
  gif: { title: "Guardar el GIF", types: { gif: "GIF animado" } },
  ase: { title: "Guardar el sprite", types: { ase: "Sprite con sus capas" } },
  json: { title: "Guardar el JSON", types: { json: "JSON" } },
  tres: { title: "Guardar para Godot", types: { tres: "Recurso de Godot" } },
  anim: { title: "Guardar para Unity", types: { anim: "Animación de Unity" } },
  glb: { title: "Guardar el modelo 3D", types: { glb: "Modelo 3D (GLB)" } },
  spritefox3d: { title: "Guardar el modelo", types: { spritefox3d: "Modelo de SpriteFox" } },
  palette: { title: "Guardar la paleta", types: { gpl: "Paleta GPL", pal: "Paleta PAL", hex: "Paleta HEX" } },
};

export const tauriPlatform: Platform = {
  native: true,
  async openFiles(kind = "sprite", multiple = true) {
    const paths = await askFiles(kind, multiple);
    return Promise.all(paths.map((p) => this.readPath(p)));
  },
  async readPath(path, max) {
    const buf = await invoke<ArrayBuffer>("file_read", { path, max });
    return { name: baseName(path), path, bytes: new Uint8Array(buf) };
  },
  async sequence(path) {
    return invoke<string[]>("file_sequence", { path });
  },
  async copiedImage() {
    const b = new Uint8Array(await invoke<ArrayBuffer>("clipboard_image"));
    return b.length ? b : null;
  },
  async copied(png) {
    await invoke("clipboard_copied", png ?? new Uint8Array());
  },
  async pickSave(suggested, kind, files) {
    const types = Object.entries(saves[kind].types).map(([ext, label]) => ({ id: ext, ext, label }));
    const type = types.find((t) => suggested.toLowerCase().endsWith(`.${t.ext}`)) ?? types[0];
    return (await askWhere({ title: saves[kind].title, name: stripExt(suggested), types, type: type.id, files }))?.target ?? null;
  },
  folders: tauriFolders,
  async write(target, bytes) {
    await invoke("file_write_atomic", bytes, { headers: { path: encodeURIComponent(target.path!) } });
    staleThumb(target.path!);
  },
  sibling(target, name): SaveTarget {
    const dir = target.path!.slice(0, target.path!.length - target.name.length);
    return { name, path: dir + name };
  },
  async reveal(path) {
    await invoke("reveal_in_finder", { path });
  },
  onMenu(cb) {
    const p = listen<string>("menu:command", (e) => cb(e.payload));
    return () => void p.then((un) => un());
  },
  onCloseRequested(cb) {
    void getCurrentWindow().onCloseRequested((e) => {
      if (!cb()) e.preventDefault();
    });
  },
  onFileDrop(cb) {
    const p = getCurrentWebview().onDragDropEvent(async (e) => {
      if (e.payload.type !== "drop") return;
      const paths = e.payload.paths.filter(isSprite);
      cb(await Promise.all(paths.map((p) => this.readPath(p))));
    });
    return () => void p.then((un) => un());
  },
  onOpenRequest(cb) {
    // Las rutas esperan en el lado nativo: al arrancar llegan antes de que se escuche.
    const take = async () => {
      const paths = await invoke<string[]>("opened_take");
      if (paths.length) cb(paths);
    };
    const p = listen("files:opened", () => void take());
    void p.then(take);
    return () => void p.then((un) => un());
  },
  async quit() {
    await getCurrentWindow().destroy();
  },
  setTitle(title) {
    void getCurrentWindow().setTitle(title);
  },
  setMenuState(state) {
    void invoke("menu_set_state", { state });
  },
  setMenuKeys(keys) {
    void invoke("menu_set_keys", { keys });
  },
  onPen(cb) {
    // WKWebView da el lápiz por un ratón sin presión: la lee el lado nativo.
    const p = listen<[number, number, number]>("tablet:pen", (e) => cb(...e.payload));
    void invoke("tablet_listen", { on: true });
    return () => {
      void invoke("tablet_listen", { on: false });
      void p.then((un) => un());
    };
  },
  setScale(scale) {
    // El zoom del webview escala todo y mantiene la nitidez: el lienzo lo ve
    // como un devicePixelRatio mayor.
    void getCurrentWebview().setZoom(scale);
  },
};
