/**
 * Registro de comandos: id (el mismo que el menú nativo), nombre, atajo y
 * acción. Lo usan el teclado, el menú de macOS y la paleta de comandos.
 */
import { brushFromSelection, brushName, currentBrush, toggleSaved } from "../state/brushes";
import { platform } from "../platform";
import { choosing } from "../state/openRequest";
import { addReference } from "../state/reference";
import { deleteFrames, nudgeFrames, foldGroup, groupLayers, ungroupLayers, toggleLoop } from "../state/timeline";
import { withAlpha } from "../engine/engine";
import { recoveryIdle, showRecovery } from "../state/recovery";
import { accelerator, matches, prettyKeys } from "./keys";
import { holdBegin, holdCancel, holdEnd } from "../state/tempTool";
import {
  activeDoc, addFrame, addLayer, closeDoc, frameSpan, mergeLayers, openDialog, redo, requestQuit, run, saveDoc, say, setFrame, undo, useApp,
  dropFiles, flipView, chosenCels, chosenLayers, importSheet, loadPalette, openAsLayers, openRequested, openSequence, savePalette, toast, zoomFit, zoomStep, zoomTo, type DialogState, type Keymap, type ToolId,
} from "../state/store";
import {
  cancelFloating, center, clearSelection, commitFloating, copy, deselect, flipCels, invertColors, invertSelection, newFromClipboard, newFromSelection, nudge, paste, reselect, selectAll, toggleMagicSelect, transform,
} from "../state/selection";
import { fitCanvas } from "../state/fitCanvas";
import { previewZoom, setPreview } from "../state/preview";
import { stepColor } from "../state/palettes";
import { resetPalette } from "../state/spritePalettes";
import { toggleShading } from "../state/shading";
import { togglePressure } from "../state/pen";
import { afterOverlay } from "../ui/afterOverlay";
import { copyCels, copyFrames, copyLayers, duplicateLayers } from "../state/clip";
import { tileCommands } from "./tiles";
import { normalCommands } from "./normals";
import { lightCommands } from "./light";
import { pixel3dCommands } from "./pixel3d";
import { motionCommands } from "./motion";
import { rigCommands } from "./rig";
import { aiCommands } from "./ai";
import { openRotateHq } from "../state/rotateHq";

export interface Command {
  id: string;
  label: string;
  /** Atajo: "mod+z", "shift+mod+z", "alt+n", "b", "f3"… (mod = ⌘ en macOS). */
  keys?: string;
  group: string;
  run: () => void;
  enabled?: () => boolean;
  /** Qué falta cuando está desactivado, si no es un sprite abierto. */
  needs?: string;
  /** Usa la API de una IA: lleva la etiqueta «IA requerida». */
  ai?: boolean;
  /** El menú nativo de la app de escritorio ya captura este atajo. */
  native?: boolean;
}

const set = useApp.setState;
const hasDoc = () => !!activeDoc();
const dialog = (d: DialogState) => () => set({ dialog: d });
const tool = (t: ToolId) => () => set({ tool: t });

/** Cuando el buscador de comandos ya ha devuelto el foco: si no, al volver cierra la ventanita recién abierta. */
const afterSearch = (fn: () => void) => () => afterOverlay(fn);

/** Va a un control de la ventana y lo pulsa; si hace falta, con la herramienta que lo enseña. */
const go = (label: string, t?: ToolId) => () => {
  const find = () => document.querySelector<HTMLElement>(`button[aria-label^="${label}"]`);
  if (t && !find()) set({ tool: t });
  afterSearch(() => find()?.click())();
};

const resizeBrush = (by: number) => {
  if (useApp.getState().brushImage) say("Un pincel con dibujo no cambia de tamaño");
  else set((s) => ({ brushSize: Math.max(1, Math.min(64, s.brushSize + by)) }));
};

const celProperties = () => {
  const d = activeDoc()!;
  if (chosenCels(d).length) return set({ dialog: { kind: "cel" } });
  const background = chosenLayers(d).some((id) => d.meta.layers.find((l) => l.id === id)?.is_background);
  say(background ? "El fondo siempre es opaco" : "Aquí no hay nada dibujado: elige un cel con contenido");
};

const saveBrush = () => {
  const n = useApp.getState().brushes.length;
  toggleSaved();
  const s = useApp.getState();
  if (s.brushes.length !== n) say(`${s.brushes.length > n ? "Pincel guardado" : "Quitado de los pinceles guardados"}: ${brushName(currentBrush(s)).toLowerCase()}`);
};

export const commands: Command[] = [
  { id: "file.new", label: "Nuevo sprite…", keys: "mod+n", group: "Archivo", run: dialog({ kind: "new" }), native: true },
  { id: "file.newFromClipboard", label: "Nuevo sprite con lo copiado", group: "Archivo", run: () => void newFromClipboard() },
  { id: "file.newFromSelection", label: "Nuevo sprite desde la selección", group: "Archivo", run: newFromSelection, enabled: () => !!activeDoc()?.meta.selection, needs: "selecciona antes lo que quieras llevarte", native: true },
  { id: "file.open", label: "Abrir…", keys: "mod+o", group: "Archivo", run: () => void openDialog(), native: true },
  { id: "file.save", label: "Guardar", keys: "mod+s", group: "Archivo", run: () => { const d = activeDoc(); if (d) void saveDoc(d.id); }, enabled: hasDoc, native: true },
  { id: "file.saveAs", label: "Guardar como…", keys: "shift+mod+s", group: "Archivo", run: () => { const d = activeDoc(); if (d) void saveDoc(d.id, true); }, enabled: hasDoc, native: true },
  { id: "file.close", label: "Cerrar documento", keys: "mod+w", group: "Archivo", run: () => { const d = activeDoc(); if (d) closeDoc(d.id); }, enabled: hasDoc, native: true },
  { id: "file.export", label: "Exportar…", keys: "alt+shift+mod+s", group: "Archivo", run: dialog({ kind: "export" }), enabled: hasDoc, native: true },
  { id: "file.exportSheet", label: "Exportar sprite sheet…", keys: "mod+e", group: "Archivo", run: dialog({ kind: "sheet" }), enabled: hasDoc, native: true },
  { id: "file.exportTileset", label: "Exportar tileset…", group: "Archivo", run: dialog({ kind: "tileset" }), enabled: () => (activeDoc()?.meta.tilesets.length ?? 0) > 0, needs: "crea antes una capa de tiles", native: true },
  { id: "file.openSequence", label: "Abrir imágenes como animación…", group: "Archivo", run: () => void openSequence() },
  { id: "file.importSheet", label: "Importar sprite sheet…", group: "Archivo", run: () => void importSheet() },
  { id: "file.openAsLayers", label: "Abrir imágenes como capas…", group: "Archivo", run: () => void openAsLayers() },
  { id: "file.recovery", label: "Recuperar trabajo sin guardar…", group: "Archivo", run: () => void showRecovery() },
  { id: "app.quit", label: "Salir", keys: "mod+q", group: "Archivo", run: () => { if (requestQuit()) void recoveryIdle().then(() => platform.quit()); }, native: true },

  { id: "edit.undo", label: "Deshacer", keys: "mod+z", group: "Edición", run: undo, enabled: hasDoc, native: true },
  { id: "edit.redo", label: "Rehacer", keys: "shift+mod+z", group: "Edición", run: redo, enabled: hasDoc, native: true },
  { id: "edit.redoY", label: "Rehacer", keys: "mod+y", group: "Edición", run: redo, enabled: hasDoc },
  { id: "edit.history", label: "Historial…", keys: "alt+mod+z", group: "Edición", run: dialog({ kind: "history" }), enabled: hasDoc },
  { id: "edit.cut", label: "Cortar", keys: "mod+x", group: "Edición", run: () => copy(true), enabled: hasDoc },
  { id: "edit.copy", label: "Copiar", keys: "mod+c", group: "Edición", run: () => copy(false), enabled: hasDoc },
  { id: "edit.paste", label: "Pegar", keys: "mod+v", group: "Edición", run: () => void paste() },
  { id: "edit.clear", label: "Borrar", keys: "backspace", group: "Edición", run: clearSelection, enabled: hasDoc },
  { id: "edit.clearDel", label: "Borrar", keys: "delete", group: "Edición", run: clearSelection, enabled: hasDoc },
  { id: "edit.transform", label: "Transformar lo seleccionado o los cels elegidos", keys: "mod+t", group: "Edición", run: transform, enabled: hasDoc, native: true },
  { id: "edit.invertColors", label: "Invertir los colores", keys: "mod+i", group: "Edición", run: invertColors, enabled: hasDoc, native: true },
  { id: "edit.cancel", label: "Cancelar la transformación", keys: "escape", group: "Edición", run: () => void cancelFloating() },
  { id: "edit.apply", label: "Aplicar la transformación", group: "Edición", run: () => commitFloating(), enabled: hasDoc },
  { id: "edit.fitCanvas", label: "Ajustar al lienzo lo que se transforma", group: "Edición", run: fitCanvas, enabled: () => !!activeDoc()?.meta.floating, needs: "pega algo o pulsa ⌘T antes" },
  ...([["Left", -1, 0, "a la izquierda"], ["Right", 1, 0, "a la derecha"], ["Up", 0, -1, "hacia arriba"], ["Down", 0, 1, "hacia abajo"]] as const).map(([k, dx, dy, where]): Command => ({
    id: `edit.nudge${k}`, label: `Mover la selección ${where}`,
    keys: `arrow${k.toLowerCase()}`, group: "Edición", run: () => nudge(dx, dy), enabled: hasDoc,
  })),

  { id: "select.all", label: "Seleccionar todo", keys: "mod+a", group: "Seleccionar", run: selectAll, enabled: hasDoc, native: true },
  { id: "select.none", label: "Deseleccionar", keys: "mod+d", group: "Seleccionar", run: deselect, enabled: hasDoc, native: true },
  { id: "select.reselect", label: "Volver a seleccionar", keys: "shift+mod+d", group: "Seleccionar", run: reselect, enabled: hasDoc, native: true },
  { id: "select.invert", label: "Invertir la selección", keys: "shift+mod+i", group: "Seleccionar", run: invertSelection, enabled: hasDoc, native: true },
  { id: "select.magic", label: "Selección mágica (o no)", group: "Seleccionar", run: toggleMagicSelect, enabled: hasDoc },
  { id: "edit.swapColors", label: "Intercambiar colores", keys: "x", group: "Edición", run: () => set((s) => ({ fg: s.bg, bg: s.fg })) },

  { id: "tool.pencil", label: "Lápiz", keys: "b", group: "Herramientas", run: tool("pencil") },
  { id: "tool.eraser", label: "Borrador", keys: "e", group: "Herramientas", run: tool("eraser") },
  { id: "tool.pipette", label: "Cuentagotas", keys: "i", group: "Herramientas", run: tool("pipette") },
  { id: "tool.bucket", label: "Bote de pintura", keys: "g", group: "Herramientas", run: tool("bucket") },
  { id: "tool.gradient", label: "Degradado", keys: "shift+g", group: "Herramientas", run: tool("gradient") },
  { id: "tool.light", label: "Luz sobre el lienzo", keys: "k", group: "Herramientas", run: tool("light") },
  { id: "tool.bones", label: "Huesos del esqueleto", keys: "j", group: "Herramientas", run: tool("bones") },
  { id: "tool.line", label: "Línea", keys: "l", group: "Herramientas", run: tool("line") },
  { id: "tool.curve", label: "Curva", keys: "shift+l", group: "Herramientas", run: tool("curve") },
  { id: "tool.rectangle", label: "Rectángulo", keys: "u", group: "Herramientas", run: () => set((s) => ({ tool: s.tool === "rectangle" ? "ellipse" : "rectangle" })) },
  { id: "tool.ellipse", label: "Elipse", keys: "shift+u", group: "Herramientas", run: tool("ellipse") },
  { id: "tool.contour", label: "Contorno", keys: "d", group: "Herramientas", run: tool("contour") },
  { id: "tool.polygon", label: "Polígono", keys: "shift+d", group: "Herramientas", run: tool("polygon") },
  { id: "tool.marquee", label: "Selección rectangular", keys: "m", group: "Herramientas", run: tool("marquee") },
  { id: "tool.lasso", label: "Lazo", keys: "q", group: "Herramientas", run: tool("lasso") },
  { id: "tool.wand", label: "Varita mágica", keys: "w", group: "Herramientas", run: tool("wand") },
  { id: "tool.move", label: "Mover cel", keys: "v", group: "Herramientas", run: tool("move") },
  { id: "tool.hand", label: "Mano", keys: "h", group: "Herramientas", run: tool("hand") },
  { id: "tool.zoom", label: "Zoom", keys: "z", group: "Herramientas", run: tool("zoom") },
  { id: "tool.unit", label: "Alternar pincel píxel / sub-píxel", keys: "s", group: "Herramientas", run: () => {
    const d = activeDoc();
    if (d && d.meta.subdivision > 1) set((s) => ({ unit: s.unit === "pixel" ? "subpixel" : "pixel" }));
  } },
  { id: "tool.brushBigger", label: "Pincel más grande", keys: "+", group: "Herramientas", run: () => resizeBrush(1) },
  { id: "tool.brushSmaller", label: "Pincel más pequeño", keys: "-", group: "Herramientas", run: () => resizeBrush(-1) },
  { id: "brush.fromSelection", label: "Pincel con lo seleccionado", keys: "mod+b", group: "Edición", run: brushFromSelection, enabled: hasDoc },
  { id: "brush.save", label: "Guardar este pincel (o quitarlo de los guardados)", group: "Herramientas", run: saveBrush },

  { id: "sprite.resolution", label: "Resolución (subdivisión)…", group: "Sprite", run: dialog({ kind: "resolution" }), enabled: hasDoc },
  { id: "sprite.properties", label: "Propiedades del sprite…", group: "Sprite", run: dialog({ kind: "spriteInfo" }), enabled: hasDoc },
  { id: "sprite.size", label: "Tamaño del sprite…", keys: "mod+alt+i", group: "Sprite", run: dialog({ kind: "spriteSize" }), enabled: hasDoc, native: true },
  { id: "sprite.canvas", label: "Tamaño del lienzo…", keys: "mod+alt+c", group: "Sprite", run: dialog({ kind: "canvasSize" }), enabled: hasDoc, native: true },
  { id: "sprite.trim", label: "Recortar al contenido", group: "Sprite", enabled: hasDoc, run: () => {
    const r = run((d) => d.engine.trim());
    if (r === false) say("El contenido ya ocupa todo el lienzo");
    else if (r) { zoomFit(); toast({ title: "Lienzo recortado al contenido", action: { label: "Deshacer", onClick: undo } }); }
  } },
  { id: "sprite.center", label: "Centrar en el lienzo", keys: "shift+c", group: "Sprite", enabled: hasDoc, run: () => center() },
  { id: "sprite.centerH", label: "Centrar en horizontal", group: "Sprite", enabled: hasDoc, run: () => center(true, false) },
  { id: "sprite.centerV", label: "Centrar en vertical", group: "Sprite", enabled: hasDoc, run: () => center(false, true) },
  { id: "sprite.flipH", label: "Voltear sprite en horizontal", group: "Sprite", enabled: hasDoc, run: () => run((d) => d.engine.flip(true, undefined, 0, 0, 0)) },
  { id: "sprite.flipV", label: "Voltear sprite en vertical", group: "Sprite", enabled: hasDoc, run: () => run((d) => d.engine.flip(false, undefined, 0, 0, 0)) },
  { id: "sprite.rotateCW", label: "Girar 90° a la derecha", group: "Sprite", enabled: hasDoc, run: () => { run((d) => d.engine.rotate(1)); zoomFit(); } },
  { id: "sprite.rotateCCW", label: "Girar 90° a la izquierda", group: "Sprite", enabled: hasDoc, run: () => { run((d) => d.engine.rotate(3)); zoomFit(); } },
  { id: "sprite.rotate180", label: "Girar 180°", group: "Sprite", enabled: hasDoc, run: () => run((d) => d.engine.rotate(2)) },
  { id: "cel.flipH", label: "Voltear la selección o el cel en horizontal", keys: "shift+h", group: "Capa", enabled: hasDoc, run: () => flipCels(true) },
  { id: "cel.flipV", label: "Voltear la selección o el cel en vertical", keys: "shift+v", group: "Capa", enabled: hasDoc, run: () => flipCels(false) },
  { id: "sprite.rotateHq", label: "Girar sin perder calidad…", group: "Sprite", run: openRotateHq, enabled: hasDoc },
  { id: "sprite.colorMode", label: "Modo de color…", group: "Sprite", run: dialog({ kind: "colorMode" }), enabled: hasDoc },
  { id: "view.symmetryH", label: "Simetría de izquierda a derecha", keys: "shift+mod+h", group: "Ver", run: () => set((s) => ({ symmetry: { ...s.symmetry, h: !s.symmetry.h } })) },
  { id: "view.symmetryV", label: "Simetría de arriba abajo", keys: "shift+mod+j", group: "Ver", run: () => set((s) => ({ symmetry: { ...s.symmetry, v: !s.symmetry.v } })) },
  { id: "view.symmetryDown", label: "Simetría en diagonal ↘", group: "Ver", run: () => set((s) => ({ symmetry: { ...s.symmetry, down: !s.symmetry.down } })) },
  { id: "view.symmetryUp", label: "Simetría en diagonal ↗", group: "Ver", run: () => set((s) => ({ symmetry: { ...s.symmetry, up: !s.symmetry.up } })) },
  { id: "view.symmetryCenter", label: "Centrar los ejes de simetría", group: "Ver", run: () => set((s) => ({ symmetry: { ...s.symmetry, x: null, y: null } })) },
  { id: "view.silhouette", label: "Silueta en negro (o no)", keys: "n", group: "Ver", run: () => set((s) => ({ silhouette: !s.silhouette })), enabled: hasDoc },
  { id: "view.silhouetteLayer", label: "Silueta solo de la capa", group: "Ver", run: () => set({ silhouette: true, silhouetteLayer: true }), enabled: hasDoc },
  { id: "view.preview", label: "Vista previa (o no)", keys: "f7", group: "Ver", run: () => set((s) => ({ preview: { ...s.preview, open: !s.preview.open }, previewPlaying: true })), enabled: hasDoc, native: true },
  { id: "view.previewDock", label: "Anclar o soltar la vista previa", group: "Ver", run: () => setPreview({ open: true, docked: !useApp.getState().preview.docked }), enabled: hasDoc },
  { id: "view.previewIn", label: "Acercar la vista previa", group: "Ver", run: () => { setPreview({ open: true }); previewZoom(1); }, enabled: hasDoc },
  { id: "view.previewOut", label: "Alejar la vista previa", group: "Ver", run: () => { setPreview({ open: true }); previewZoom(-1); }, enabled: hasDoc },
  { id: "view.previewPlay", label: "Reproducir o pausar la vista previa", keys: "shift+enter", group: "Ver", run: () => set((s) => (s.preview.open ? { previewPlaying: !s.previewPlaying } : { preview: { ...s.preview, open: true }, previewPlaying: true })), enabled: hasDoc },

  { id: "layer.new", label: "Nueva capa", keys: "shift+n", group: "Capa", run: addLayer, enabled: hasDoc },
  { id: "layer.newMenu", label: "Nueva capa", keys: "shift+mod+n", group: "Capa", run: addLayer, enabled: hasDoc, native: true },
  { id: "layer.addReference", label: "Añadir imagen de referencia…", group: "Capa", run: addReference, enabled: hasDoc },
  { id: "layer.properties", label: "Propiedades de capa…", keys: "shift+p", group: "Capa", run: () => { const d = activeDoc(); if (d) set({ dialog: { kind: "layer", layerId: d.layer } }); }, enabled: hasDoc },
  { id: "layer.duplicate", label: "Duplicar capa (o las elegidas)", keys: "mod+j", group: "Capa", run: duplicateLayers, enabled: hasDoc, native: true },
  { id: "layer.copy", label: "Copiar capa (o las elegidas)", group: "Capa", run: copyLayers, enabled: hasDoc },
  { id: "layer.delete", label: "Borrar capa", group: "Capa", run: () => run((d) => d.engine.layer_remove(d.layer)), enabled: hasDoc },
  { id: "layer.up", label: "Subir capa", group: "Capa", run: () => run((d) => d.engine.layer_move(d.layer, 1)), enabled: hasDoc },
  { id: "layer.down", label: "Bajar capa", group: "Capa", run: () => run((d) => d.engine.layer_move(d.layer, -1)), enabled: hasDoc },
  { id: "layer.merge", label: "Combinar capas (las elegidas o con la de abajo)", keys: "shift+mod+e", group: "Capa", run: () => mergeLayers("auto"), enabled: hasDoc },
  { id: "layer.mergeDown", label: "Combinar hacia abajo", group: "Capa", run: () => mergeLayers("down"), enabled: hasDoc },
  { id: "layer.mergeVisible", label: "Combinar las capas visibles", keys: "alt+shift+mod+e", group: "Capa", run: () => mergeLayers("visible"), enabled: hasDoc },
  { id: "layer.clip", label: "Recortar a la capa de abajo (o quitar el recorte)", keys: "alt+mod+g", group: "Capa", enabled: hasDoc, run: () => run((d) => {
    const l = d.meta.layers.find((x) => x.id === d.layer);
    if (l) d.engine.layer_set(d.layer, JSON.stringify({ clip: !l.clip }));
  }) },
  { id: "layer.onionIgnore", label: "Ignorar la capa en el papel cebolla (o no)", group: "Capa", enabled: hasDoc, run: () => run((d) => {
    const l = d.meta.layers.find((x) => x.id === d.layer);
    if (l) d.engine.layer_set(d.layer, JSON.stringify({ onion_ignore: !l.onion_ignore }));
  }) },
  { id: "layer.group", label: "Agrupar capas (las elegidas o la activa)", keys: "mod+g", group: "Capa", run: groupLayers, enabled: hasDoc },
  { id: "layer.ungroup", label: "Desagrupar capas", keys: "shift+mod+g", group: "Capa", run: () => ungroupLayers(), enabled: hasDoc },
  { id: "layer.fold", label: "Plegar o desplegar el grupo", group: "Capa", enabled: hasDoc, run: () => {
    const d = activeDoc();
    const l = d?.meta.layers.find((x) => x.id === d.layer);
    const g = l?.kind === "group" ? l : d?.meta.layers.find((x) => x.id === l?.parent);
    if (g) foldGroup(g.id, !g.collapsed);
    else say("Elige un grupo, o una capa que esté en uno.");
  } },
  { id: "layer.blend", label: "Modo de fusión…", group: "Capa", run: () => { const d = activeDoc(); if (d) set({ dialog: { kind: "layer", layerId: d.layer } }); }, enabled: hasDoc },
  { id: "layer.solo", label: "Ver solo esta capa (o todas)", group: "Capa", run: () => run((d) => d.engine.layer_solo(d.layer)), enabled: hasDoc },
  { id: "layer.background", label: "Convertir en fondo / en capa", group: "Capa", enabled: hasDoc, run: () => run((d) => {
    const l = d.meta.layers.find((x) => x.id === d.layer);
    if (l?.is_background) d.engine.background_to_layer(d.layer);
    else d.engine.layer_to_background(d.layer, withAlpha(useApp.getState().bg));
  }) },
  ...tileCommands,
  ...normalCommands,
  ...lightCommands,
  ...pixel3dCommands,
  ...motionCommands,
  ...rigCommands,
  ...aiCommands,
  { id: "cel.copy", label: "Copiar cel (o los elegidos)", group: "Capa", run: copyCels, enabled: hasDoc },
  { id: "cel.copyNext", label: "Duplicar el cel en el frame siguiente", group: "Capa", enabled: hasDoc, run: () => run((d) => {
    if (d.frame + 1 >= d.meta.frames.length) d.engine.frame_add(d.frame, false);
    d.engine.cel_copy(d.layer, d.frame, d.frame + 1);
  }) },
  { id: "cel.link", label: "Vincular los cels de los frames elegidos", group: "Capa", enabled: hasDoc, run: () => run((d) => {
    const [a, b] = frameSpan(d);
    if (a === b) throw new Error("Elige al menos dos frames en la timeline (⇧ + clic)");
    d.engine.cel_link(d.layer, a, b);
  }) },
  { id: "cel.unlink", label: "Desvincular el cel", group: "Capa", enabled: hasDoc, run: () => run((d) => d.engine.cel_unlink(d.layer, d.frame)) },
  { id: "cel.properties", label: "Propiedades del cel…", group: "Capa", enabled: hasDoc, run: celProperties },

  { id: "frame.new", label: "Nuevo frame", keys: "alt+n", group: "Frame", run: () => addFrame(true), enabled: hasDoc, native: true },
  { id: "frame.newEmpty", label: "Nuevo frame vacío", keys: "alt+shift+n", group: "Frame", run: () => addFrame(false), enabled: hasDoc, native: true },
  { id: "frame.copy", label: "Copiar frame (o los elegidos)", group: "Frame", run: copyFrames, enabled: hasDoc },
  { id: "frame.delete", label: "Borrar frame (o los elegidos)", keys: "alt+backspace", group: "Frame", run: deleteFrames, enabled: hasDoc },
  { id: "frame.moveLeft", label: "Mover frame a la izquierda", group: "Frame", run: () => nudgeFrames(-1), enabled: hasDoc },
  { id: "frame.moveRight", label: "Mover frame a la derecha", group: "Frame", run: () => nudgeFrames(1), enabled: hasDoc },
  { id: "frame.properties", label: "Duración del frame…", keys: "p", group: "Frame", run: dialog({ kind: "frame" }), enabled: hasDoc },
  { id: "frame.prev", label: "Frame anterior", keys: ",", group: "Frame", run: () => { const d = activeDoc(); if (d) setFrame(d.frame - 1); }, enabled: hasDoc },
  { id: "frame.next", label: "Frame siguiente", keys: ".", group: "Frame", run: () => { const d = activeDoc(); if (d) setFrame(d.frame + 1); }, enabled: hasDoc },
  { id: "frame.first", label: "Primer frame", keys: "home", group: "Frame", run: () => setFrame(0), enabled: hasDoc },
  { id: "frame.last", label: "Último frame", keys: "end", group: "Frame", run: () => setFrame(-1), enabled: hasDoc },
  { id: "frame.play", label: "Reproducir / detener", keys: "enter", group: "Frame", enabled: hasDoc, run: () => {
    // Con algo flotando, ↩ lo deja en su sitio.
    if (activeDoc()?.meta.floating) commitFloating();
    else set((s) => ({ playing: !s.playing }));
  } },
  { id: "tag.loop", label: "Sección de loop con los frames elegidos (o quitarla)", keys: "f2", group: "Frame", run: toggleLoop, enabled: hasDoc },
  { id: "tag.new", label: "Nueva etiqueta…", keys: "shift+f2", group: "Frame", run: dialog({ kind: "tag" }), enabled: hasDoc },

  { id: "view.grids", label: "Mostrar u ocultar las rejillas", keys: "mod+'", group: "Ver", run: () => set((s) => { const on = !(s.grid.show || s.grid.pixel); return { grid: { ...s.grid, show: on, pixel: on } }; }), native: true },
  { id: "view.snap", label: "Ajustar a la rejilla (o no)", keys: "shift+s", group: "Ver", run: () => {
    set((s) => ({ grid: { ...s.grid, snap: !s.grid.snap } }));
    const g = useApp.getState().grid;
    say(g.snap ? `Ajuste a la rejilla: celdas de ${g.size} px` : "Sin ajuste a la rejilla");
  } },
  { id: "view.onion", label: "Papel cebolla", keys: "f3", group: "Ver", run: () => set((s) => ({ onion: !s.onion })), native: true },
  { id: "view.thumbnails", label: "Miniaturas en la timeline", group: "Ver", run: () => set((s) => ({ cells: s.cells === "dots" ? "small" : "dots" })) },
  { id: "view.tiled", label: "Modo mosaico (repetir el sprite alrededor)", group: "Ver", run: () => set((s) => ({ tiled: s.tiled === "off" ? "both" : "off" })), enabled: hasDoc },
  { id: "view.flip", label: "Vista en espejo (sin cambiar el dibujo)", keys: "f", group: "Ver", run: flipView, enabled: hasDoc },
  { id: "view.zoomIn", label: "Acercar", keys: "mod+=", group: "Ver", run: () => zoomStep(1), enabled: hasDoc, native: true },
  { id: "view.zoomOut", label: "Alejar", keys: "mod+-", group: "Ver", run: () => zoomStep(-1), enabled: hasDoc, native: true },
  { id: "view.zoomFit", label: "Ajustar a la ventana", keys: "mod+0", group: "Ver", run: zoomFit, enabled: hasDoc, native: true },
  ...[1, 2, 4, 8, 16, 32].map((z, i): Command => ({
    id: `view.zoom${z}`, label: `Zoom ${z * 100} %`, keys: String(i + 1), group: "Ver", run: () => zoomTo(z), enabled: hasDoc,
  })),
  { id: "view.palette", label: "Paleta de comandos", keys: "mod+k", group: "Ver", run: () => set({ palette: true }) },
  { id: "view.paletteCtrl", label: "Paleta de comandos", keys: "ctrl+space", group: "Ver", run: () => set({ palette: true }) },
  { id: "palette.manage", label: "Paletas…", group: "Ver", run: afterSearch(() => set({ paletteManager: "list" })), enabled: hasDoc },
  { id: "palette.ramp", label: "Rampa entre el color frontal y el de fondo…", group: "Ver", run: afterSearch(() => set({ paletteManager: "ramp" })), enabled: hasDoc },
  { id: "palette.next", label: "Color siguiente de la paleta", keys: "]", group: "Ver", run: () => stepColor(1), enabled: hasDoc },
  { id: "palette.prev", label: "Color anterior de la paleta", keys: "[", group: "Ver", run: () => stepColor(-1), enabled: hasDoc },
  { id: "palette.update", label: "Actualizar el color de la paleta", group: "Ver", run: go("Actualizar el color"), enabled: hasDoc },
  { id: "palette.reset", label: "Restablecer la paleta por defecto", group: "Ver", run: resetPalette, enabled: hasDoc },
  { id: "palette.add", label: "Añadir otra paleta…", group: "Ver", run: go("Añadir paleta"), enabled: hasDoc },
  { id: "palette.load", label: "Cargar paleta…", group: "Ver", run: () => void loadPalette(), enabled: hasDoc },
  { id: "palette.save", label: "Guardar paleta…", group: "Ver", run: () => void savePalette(), enabled: hasDoc },
  { id: "palette.edit", label: "Editar paleta…", keys: "f4", group: "Ver", run: dialog({ kind: "palette" }), enabled: hasDoc },

  { id: "go.brush", label: "Tipo de pincel…", group: "Herramientas", run: go("Tipo de pincel", "pencil"), enabled: hasDoc },
  { id: "go.ink", label: "Tinta: bloquear alfa, reemplazar…", group: "Herramientas", run: go("Tinta", "pencil"), enabled: hasDoc },
  { id: "ink.shade", label: "Tinta de sombreado (o quitarla)", group: "Herramientas", run: toggleShading, enabled: hasDoc },
  { id: "go.symmetry", label: "Simetría…", group: "Herramientas", run: go("Simetría", "pencil"), enabled: hasDoc },
  { id: "go.pixelPerfect", label: "Trazo limpio (pixel-perfect)", group: "Herramientas", run: () => set((s) => ({ pixelPerfect: !s.pixelPerfect })) },
  { id: "go.pressure", label: "Presión del lápiz…", group: "Herramientas", run: go("Presión del lápiz", "pencil"), enabled: hasDoc },
  { id: "pen.size", label: "Presión del lápiz: tamaño", group: "Herramientas", run: () => togglePressure("size") },
  { id: "pen.opacity", label: "Presión del lápiz: opacidad", group: "Herramientas", run: () => togglePressure("opacity") },
  { id: "go.grids", label: "Rejillas y subdivisión…", group: "Ver", run: go("Rejillas"), enabled: hasDoc },
  { id: "go.onion", label: "Ajustes del papel cebolla…", group: "Ver", run: go("Ajustes del papel cebolla"), enabled: hasDoc },
  { id: "go.paletteGroup", label: "Nuevo grupo de colores…", group: "Ver", run: go("Nuevo grupo de colores"), enabled: hasDoc },

  { id: "app.preferences", label: "Ajustes…", keys: "mod+,", group: "SpriteFox", run: dialog({ kind: "prefs" }), native: true },
  { id: "help.guide", label: "Primeros pasos", group: "Ayuda", run: () => set({ guide: 0 }), enabled: hasDoc },
  { id: "help.claude", label: "Usar SpriteFox con Claude (MCP)", group: "Ayuda", run: dialog({ kind: "claudeHelp" }), native: true },
  { id: "help.shortcuts", label: "Atajos de teclado", keys: "alt+shift+mod+k", group: "Ayuda", run: dialog({ kind: "shortcuts" }), native: true },
];

/* Alias del menú nativo con otro id. */
const aliases: Record<string, string> = { "layer.new": "layer.newMenu" };
export const byId = (id: string) => commands.find((c) => c.id === (aliases[id] ?? id)) ?? commands.find((c) => c.id === id);

export function execute(id: string) {
  const c = byId(id);
  if (!c) return;
  if (c.enabled && !c.enabled()) {
    say(`${c.label}: ${c.needs ?? "abre o crea un sprite primero"}`);
    return;
  }
  c.run();
}

/* ───────────── Teclado ───────────── */

/** El atajo de un comando: el que ha elegido quien usa SpriteFox o, si no, el suyo. «» = ninguno. */
export const keysOf = (c: Command) => useApp.getState().keymap[c.id] ?? c.keys ?? "";

/** El atajo de un comando, para enseñarlo: «⌘J», o «» si no tiene. */
export function shortcut(id: string) {
  const c = commands.find((x) => x.id === id);
  return c ? prettyKeys(keysOf(c)) : "";
}

/** `shortcut`, en un componente que se repinta si cambian los atajos. */
export function useShortcuts() {
  useApp((s) => s.keymap);
  return shortcut;
}

/** Mientras se elige un atajo nuevo, los demás no responden (tampoco los del menú). */
export const recording = { on: false };

/** Los atajos cambiados que tienen sitio en el menú de macOS: { id del menú: atajo o null }. */
let sent: string[] = [];
function syncMenu(keymap: Keymap) {
  const ids = Object.keys(keymap);
  const keys: Record<string, string | null> = {};
  for (const id of new Set([...ids, ...sent])) {
    const c = commands.find((x) => x.id === id);
    // «Nueva capa» del menú es `layer.newMenu`, que tiene su propio atajo.
    if (c && id !== "layer.new") keys[id === "layer.newMenu" ? "layer.new" : id] = accelerator(keysOf(c));
  }
  sent = ids;
  if (Object.keys(keys).length) platform.setMenuKeys(keys);
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, [contenteditable=true], [role=combobox]");

export function installKeyboard() {
  /** Lo último que se hizo con el teclado: si el menú manda lo mismo enseguida, es la misma pulsación. */
  let lastKey = { id: "", at: -Infinity };
  const onKey = (e: KeyboardEvent) => {
    const s = useApp.getState();
    // Con un diálogo o un popover abierto, los atajos son suyos.
    if (s.dialog || s.palette || document.querySelector("[role=dialog],[role=alertdialog],[role=menu]")) return;
    if (typing(e.target)) return;
    // "Intro" sobre un botón enfocado es pulsar ese botón, no reproducir; menos en un frame o un cel ya elegidos, o para parar.
    if (e.key === "Enter" && e.target instanceof HTMLElement && e.target.closest("button,[role=tab],[role=gridcell]") && !e.target.matches(s.playing ? "[data-frame]" : "[data-frame]:is([aria-pressed=true],[aria-current],[aria-selected=true])")) return;
    // Borrar sobre una pestaña la cierra; las flechas en la timeline, las pestañas o un grupo con flechas son suyas.
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (/^(Backspace|Delete)$/.test(e.key) && el?.closest("[role=tab]")) return;
    if (e.key.startsWith("Arrow") && el?.closest("[role=tab],[role=tablist],[role=grid],[role=gridcell],[role=radiogroup],[role=toolbar],[role=slider],[role=menu],[role=listbox],[data-roving],nav")) return;
    for (const c of commands) {
      const keys = keysOf(c);
      if (!keys || !matches(keys, e)) continue;
      // Mantener pulsada una tecla solo repite lo que tiene sentido repetir.
      if (e.repeat && !/^(frame\.(prev|next)|view\.zoom|edit\.(undo|redo|nudge)|tool\.brush|palette\.(next|prev))/.test(c.id)) return;
      // El menú de macOS atiende los suyos, salvo los que se han cambiado.
      if (platform.native && c.native && useApp.getState().keymap[c.id] === undefined) return;
      lastKey = { id: c.id, at: e.timeStamp };
      e.preventDefault();
      const prev = s.tool;
      execute(c.id);
      if (c.id.startsWith("tool.") && /^[a-z]$/i.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) holdBegin(e.key, prev);
      return;
    }
  };
  const onKeyUp = (e: KeyboardEvent) => holdEnd(e.key);
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", holdCancel);
  // Edición › Cortar / Copiar / Pegar del menú nativo llegan como eventos del
  // sistema. Sobre un campo de texto se dejan pasar; si no, son del sprite.
  // («before*» habilita esas entradas del menú en WebKit sin texto seleccionado.)
  const clip = (kind: "cut" | "copy" | "paste") => (e: Event) => {
    const s = useApp.getState();
    if (typing(e.target) || typing(document.activeElement) || s.dialog || (kind !== "paste" && !activeDoc())) return;
    e.preventDefault();
    if (e.type.startsWith("before")) return;
    execute(kind === "cut" ? "edit.cut" : kind === "copy" ? "edit.copy" : "edit.paste");
  };
  const clipEvents = (["cut", "copy", "paste"] as const).flatMap((k) => [[k, clip(k)], [`before${k}`, clip(k)]] as const);
  for (const [name, fn] of clipEvents) document.addEventListener(name, fn);
  const offMenu = platform.onMenu((id) => {
    if (recording.on) return;
    // Mientras se elige qué abrir o dónde guardar, el menú no cambia lo de debajo; «Seleccionar todo» es del campo.
    if (choosing()) return void (id === "select.all" && (document.activeElement as Partial<HTMLInputElement>).select?.());
    const c = byId(id);
    if (c && c.id === lastKey.id && performance.now() - lastKey.at < 250) return;
    execute(id);
  });
  syncMenu(useApp.getState().keymap);
  const offKeymap = useApp.subscribe((s, p) => {
    if (s.keymap !== p.keymap) syncMenu(s.keymap);
  });
  platform.onCloseRequested(() => !choosing() && requestQuit());
  const offDrop = platform.onFileDrop(dropFiles);
  const offOpen = platform.onOpenRequest((paths) => void openRequested(paths));
  return () => {
    offDrop();
    offOpen();
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", holdCancel);
    for (const [name, fn] of clipEvents) document.removeEventListener(name, fn);
    offMenu();
    offKeymap();
  };
}
