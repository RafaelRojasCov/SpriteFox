/**
 * Buscar comandos como los llamaría cualquiera: sin acentos, en español o en
 * inglés, y con los nombres de otros programas de dibujo. Y decir dónde está
 * cada cosa. Sin dependencias del resto de la app.
 */
import type { Command } from "./registry";

type Cmd = Pick<Command, "id" | "label" | "group" | "keys">;

/** Otros nombres de cada comando. */
export const KEYWORDS: Record<string, string> = {
  "file.new": "new sprite file create crear documento archivo lienzo canvas",
  "file.newFromSelection": "new sprite from selection crop extract copy recortar extraer sacar separar seleccionado trozo pestaña crear",
  "file.newFromClipboard": "new sprite from clipboard paste portapapeles pegar imagen image crear",
  "file.open": "open load import cargar importar imagen image png",
  "file.save": "save",
  "file.saveAs": "save as duplicar copia copy extensión formato tipo carpeta godot tres spriteframes asset",
  "file.close": "close tab pestaña",
  "file.export": "export png gif ase render imagen animación animation",
  "file.exportSheet": "export spritesheet atlas json texture hoja unity godot",
  "file.exportTileset": "export tileset tiles png godot tres atlas tilemap mapa de tiles baldosas exportar",
  "file.openSequence": "image sequence animation frames import secuencia numeradas importar cuadros fotogramas",
  "file.importSheet": "import spritesheet atlas slice cut grid tiles animation cortar hoja rejilla",
  "file.openAsLayers": "import images layers psd importar stack",
  "file.recovery": "recover recovery crash autosave backup autoguardado copia perdido restore",
  "app.quit": "quit exit cerrar",
  "edit.undo": "undo atrás back revertir",
  "edit.redo": "redo adelante",
  "edit.history": "history undo redo pasos",
  "edit.cut": "cut",
  "edit.copy": "copy clipboard portapapeles duplicate duplicar",
  "edit.paste": "paste clipboard portapapeles imagen image",
  "edit.clear": "delete clear erase eliminar vaciar",
  "edit.transform": "transform free scale rotate move girar escalar agrandar mover varios frames cels",
  "edit.invertColors": "invert colors negative negativo contrario complementario seleccionado",
  "edit.cancel": "cancel transform free escape",
  "edit.apply": "apply commit transform confirmar soltar",
  "edit.fitCanvas": "fit to canvas resize scale transform paste encajar escalar agrandar reducir tamaño imagen pegada grande sale",
  "edit.swapColors": "swap switch foreground background color frontal fondo",
  "select.all": "select all",
  "select.none": "deselect none quitar selección",
  "select.reselect": "reselect",
  "select.invert": "invert inverse selection",
  "select.magic": "magic object selection smart select subject auto tool ajustar ceñir objetos marco",
  "tool.pencil": "pencil brush draw pen pincel dibujar pintar",
  "tool.eraser": "eraser rubber goma borrar erase",
  "tool.pipette": "eyedropper pipette color picker gotero tomar color",
  "tool.bucket": "bucket fill flood paint rellenar cubo",
  "tool.line": "line straight recta",
  "tool.curve": "curve bezier arc spline bend arco doblar curvar",
  "tool.rectangle": "rectangle square shape cuadrado forma rounded corner radius esquinas redondeadas radio",
  "tool.ellipse": "ellipse circle oval shape círculo forma",
  "tool.contour": "contour freehand shape fill closed mano alzada forma cerrada relleno",
  "tool.polygon": "polygon shape vertices points triangle triángulo forma puntos esquinas",
  "tool.marquee": "select marquee rectangular transform scale rotate escalar transformar",
  "tool.lasso": "lasso freehand select selección libre mano alzada",
  "tool.wand": "magic wand select color similar selección por color",
  "tool.gradient": "gradient dithering dither bayer tramado linear radial ramp fundido",
  "tool.light": "light lighting lamp torch sun spotlight shade luz iluminar foco antorcha sol sombra brillo",
  "light.apply": "apply light commit aplicar luz foco iluminar",
  "light.discard": "discard cancel light descartar luz vista previa",
  "light.follow": "follow mouse cursor light seguir ratón puntero foco",
  "tool.move": "move layer desplazar capa",
  "tool.hand": "hand pan scroll desplazar vista",
  "tool.zoom": "zoom magnify lupa",
  "tool.unit": "subpixel sub pixel half detalle resolución",
  "tool.brushBigger": "brush size bigger increase tamaño grosor",
  "tool.brushSmaller": "brush size smaller decrease tamaño grosor",
  "brush.fromSelection": "custom brush stamp pattern new sello estampar patrón dibujo propio",
  "brush.save": "save custom brush preset favorite guardado favorito",
  "go.brush": "brush shape size round square angle forma grosor",
  "go.ink": "ink alpha lock transparency lock bloquear transparencia shading sombrear",
  "ink.shade": "shading ink shade ramp sombrear sombra luz rampa oscurecer aclarar darken lighten",
  "go.symmetry": "symmetry mirror espejo reflejar",
  "go.grids": "grid cuadrícula subgrid subpixel tile",
  "go.onion": "onion skin skinning fantasma tinte tint",
  "go.paletteGroup": "palette group color folder swatch carpeta muestra",
  "go.pressure": "pen pressure tablet stylus wacom tableta gráfica sensibilidad apretar dinámica dynamics",
  "pen.size": "pen pressure size tablet stylus wacom tableta gráfica grosor apretar",
  "pen.opacity": "pen pressure opacity tablet stylus wacom tableta gráfica transparencia apretar",
  "go.pixelPerfect": "pixel perfect stroke smooth esquinas limpio",
  "sprite.resolution": "subpixel subdivide resolution hd detalle",
  "sprite.properties": "properties info information color profile pixel aspect ratio relación aspecto",
  "sprite.size": "resize scale image escalar redimensionar cambiar",
  "sprite.to3d": "3d voxel volume model rotate turn spin glb light bloque volumen modelo girar giros luz tridimensional",
  "sprite.canvas": "canvas size resize ampliar redimensionar cambiar borde",
  "sprite.trim": "trim crop cortar ajustar",
  "sprite.center": "center centre align alinear contenido",
  "sprite.centerH": "center horizontal align alinear",
  "sprite.centerV": "center vertical align alinear",
  "sprite.flipH": "flip mirror horizontal canvas espejo invertir",
  "sprite.flipV": "flip mirror vertical canvas espejo invertir",
  "sprite.rotateCW": "rotate clockwise right rotar",
  "sprite.rotateCCW": "rotate counterclockwise left rotar",
  "sprite.rotate180": "rotate 180 rotar",
  "sprite.colorMode": "color mode rgb rgba indexed grayscale indexado grises dither",
  "cel.flipH": "flip mirror horizontal selection espejo invertir",
  "cel.flipV": "flip mirror vertical selection espejo invertir",
  "view.symmetryH": "symmetry mirror horizontal espejo reflejar",
  "view.symmetryV": "symmetry mirror vertical espejo reflejar",
  "view.symmetryDown": "symmetry mirror diagonal espejo reflejar mandala",
  "view.symmetryUp": "symmetry mirror diagonal espejo reflejar mandala",
  "view.symmetryCenter": "symmetry axis center",
  "view.silhouette": "silhouette black shape shadow sombra forma contorno negro",
  "view.silhouetteLayer": "silhouette black shape layer sombra forma negro capa",
  "view.preview": "preview window float navigator thumbnail animation miniatura animación flotante ver pequeño lejos alejada previsualizador ventana",
  "view.previewDock": "preview dock float pin anclar soltar fijar flotante previsualizador",
  "view.previewIn": "preview zoom in previsualizador",
  "view.previewOut": "preview zoom out lejos previsualizador",
  "view.previewPlay": "preview play pause animation animación miniatura",
  "view.grids": "grid show hide cuadrícula",
  "view.snap": "snap to grid align cuadrícula celda alinear imán pegar magnet",
  "view.onion": "onion skin skinning fantasma",
  "view.thumbnails": "thumbnails timeline cells miniatura celdas previsualizar dibujos",
  "view.tiled": "tiled mode tile seamless pattern wrap repeat patrón textura repetir azulejo continuo",
  "view.flip": "flip mirror view canvas voltear girar invertir vista",
  "view.zoomIn": "zoom in",
  "view.zoomOut": "zoom out",
  "view.zoomFit": "zoom fit screen center pantalla",
  "view.palette": "command palette search buscar",
  "layer.new": "new add layer crear añadir",
  "layer.addReference": "reference image guide trace photo sketch calcar guía foto boceto plantilla capa",
  "layer.properties": "layer properties opacity blend mode name rename opacidad fusión nombre renombrar multiply",
  "layer.duplicate": "duplicate copy clone layer clonar copiar",
  "layer.copy": "copy paste layer between sprites pegar documentos",
  "layer.delete": "delete remove layer eliminar quitar",
  "layer.up": "move layer up raise order orden",
  "layer.down": "move layer down lower order orden",
  "layer.group": "group folder layers carpeta juntar",
  "layer.ungroup": "ungroup folder layers carpeta separar",
  "layer.fold": "collapse expand group folder contraer expandir carpeta",
  "layer.blend": "blend mode multiply screen overlay multiplicar trama superponer mezcla sombras luces",
  "layer.merge": "merge flatten layers fusionar unir acoplar aplanar",
  "layer.mergeDown": "merge down layer fusionar unir acoplar",
  "layer.mergeVisible": "merge visible flatten all layers fusionar unir acoplar aplanar todo",
  "layer.clip": "clipping mask clip máscara recorte",
  "layer.onionIgnore": "onion skin ignore",
  "layer.solo": "solo isolate hide others aislar ocultar",
  "layer.background": "background layer convert",
  "layer.newTilemap": "new tilemap tile map layer tileset grid cells mosaic level map nueva capa mapa nivel cuadrícula celdas mosaico baldosas azulejos",
  "layer.newPattern": "auto automatic tileset pattern repeat tile seamless mirror symmetry guided wizard automático patrón repetir repetido espejo simetría asistente guiado",
  "layer.normalsCreate": "normal map create generate normals lighting light relief volume shape bevel mapa de normales crear generar luz iluminación relieve volumen forma bisel",
  "layer.normalsImport": "normal map import png load image mapa de normales importar cargar imagen",
  "view.normals": "normal map view show toggle normals lighting light mapa de normales ver mostrar luz iluminado",
  "layer.normalsInvertY": "normal map invert flip green y opengl directx mapa de normales invertir canal verde",
  "layer.normalsClear": "normal map delete remove clear mapa de normales borrar quitar eliminar",
  "layer.toTilemap": "convert to tilemap tile map layer tileset grid cells cut slice convertir mapa cuadrícula celdas trocear baldosas",
  "layer.toImage": "convert tilemap to image layer normal flatten raster convertir quitar tiles imagen",
  "tiles.mode": "tile mode pixel mode tilemap draw stamp place modo píxeles tiles poner estampar dibujar",
  "tiles.flipH": "flip tile horizontal mirror voltear espejo invertir",
  "tiles.flipV": "flip tile vertical mirror voltear espejo invertir",
  "tiles.flipD": "flip tile diagonal transpose voltear trasponer",
  "tiles.rotateCW": "rotate tile clockwise right turn rotar girar derecha",
  "tiles.rotateCCW": "rotate tile counterclockwise left turn rotar girar izquierda",
  "tiles.add": "add new empty tile tileset nuevo vacío añadir",
  "tiles.duplicate": "duplicate copy clone tile tileset duplicar copiar",
  "tiles.remove": "delete remove tile tileset eliminar quitar borrar",
  "tiles.removeUnused": "delete remove unused tiles clean purge tileset limpiar eliminar sin usar sobrantes",
  "tiles.properties": "tileset properties name rename first index base number propiedades nombre renombrar número índice",
  "cel.copy": "copy paste cel pegar celda",
  "cel.copyNext": "duplicate copy cel next frame",
  "cel.link": "link linked cels clone",
  "cel.unlink": "unlink cel",
  "cel.properties": "cel properties opacity opacidad",
  "frame.new": "new add frame animation animar animación crear añadir duplicar duplicate",
  "frame.newEmpty": "new blank empty frame animation crear",
  "frame.copy": "copy paste frame between sprites pegar documentos duplicar",
  "frame.delete": "delete remove frame eliminar quitar",
  "frame.moveLeft": "move frame left reorder ordenar",
  "frame.moveRight": "move frame right reorder ordenar",
  "motion.open": "motion movement curves animation graph keyframes tangents jump bounce float shake dash fall fade spin pulse pendulum godot unity anim tres movimiento mover curvas gráfico claves saltar rebotar flotar temblar embestida caída desvanecer girar latido péndulo trayectoria",
  "frame.properties": "frame duration speed fps timing velocidad tiempo milisegundos",
  "frame.prev": "previous frame",
  "frame.next": "next frame",
  "frame.first": "first frame",
  "frame.last": "last frame",
  "frame.play": "play stop pause animation animación parar",
  "tag.loop": "loop section repeat bucle ciclo repetir tramo",
  "tag.new": "tag animation label",
  "palette.manage": "palettes library presets manager gestor biblioteca mis paletas guardadas incluidas gameboy commodore spectrum",
  "palette.ramp": "ramp gradient blend shades interpolate degradado tonos sombras mezcla pasos",
  "palette.next": "next palette color swatch",
  "palette.prev": "previous palette color swatch",
  "palette.update": "update replace palette color swatch retocar cambiar reemplazar muestra",
  "palette.edit": "palette colors edit presets gameboy commodore spectrum colores",
  "palette.reset": "reset default palette colors original inicial predeterminada reiniciar volver",
  "palette.add": "add new palette second several extra nueva varias otra segunda tener",
  "palette.load": "load import palette colors swatches lospec hex gpl pal importar abrir colores muestras",
  "palette.save": "save export palette colors swatches hex gpl pal exportar colores muestras",
  "app.preferences": "preferences settings options theme dark light claude mcp scale tema oscuro claro escala opciones configuración preferencias",
  "help.shortcuts": "keyboard shortcuts hotkeys keys teclas",
  "help.claude": "help claude mcp ai ia inteligencia artificial server tools commands servidor herramientas comandos conectar connect conexión ayuda guía",
  "help.guide": "help guide tutorial tour start onboarding ayuda empezar guía",
};

/** El menú de macOS donde está. Debe coincidir con `src-tauri/src/lib.rs`. */
export const MENU: Record<string, string> = Object.fromEntries(
  Object.entries({
    SpriteFox: "app.preferences app.quit",
    Archivo: "file.new file.newFromClipboard file.newFromSelection file.open file.openAsLayers file.openSequence file.importSheet file.recovery file.close file.save file.saveAs file.export file.exportSheet file.exportTileset",
    Edición: "edit.undo edit.redo edit.history edit.cut edit.copy edit.paste edit.clear edit.transform edit.invertColors tool.light light.apply brush.fromSelection cel.flipH cel.flipV",
    Seleccionar: "select.all select.none select.reselect select.invert",
    Sprite: "sprite.size sprite.canvas sprite.trim sprite.center sprite.rotateCW sprite.rotateCCW sprite.rotate180 sprite.flipH sprite.flipV sprite.resolution sprite.colorMode sprite.properties sprite.to3d",
    Capa: "layer.new layer.newTilemap layer.newPattern layer.addReference layer.properties layer.duplicate layer.delete layer.group layer.ungroup layer.merge layer.mergeVisible layer.clip layer.normalsCreate layer.normalsImport view.normals layer.normalsInvertY layer.normalsClear",
    Frame: "frame.new frame.newEmpty frame.copy frame.delete frame.properties tag.loop tag.new motion.open frame.play",
    Ver: "view.grids view.snap view.onion view.thumbnails view.silhouette view.preview view.tiled view.flip view.zoomIn view.zoomOut view.zoomFit",
    Ayuda: "help.shortcuts help.guide help.claude view.palette",
  }).flatMap(([menu, ids]) => ids.split(" ").map((id) => [id, menu])),
);

const TOOLS = "Barra de herramientas, a la izquierda";
const OPTIONS = "Barra de opciones, encima del lienzo";
const LAYERS = "Cabecera de las capas, abajo a la izquierda";
const LAYER_MENU = "Clic derecho en la capa";
const CEL_MENU = "Clic derecho en una celda de la timeline";
const FRAME_MENU = "Clic derecho en el número del frame";
const PLAYER = "Barra de reproducción, debajo del lienzo";
const STATUS = "Barra de estado, abajo del todo";
const TILESET = "Panel del tileset, a la derecha, con una capa de tiles";

/** En qué parte de la ventana está. */
const PLACE: Record<string, string> = {
  "file.exportTileset": "Archivo, junto a Exportar sprite sheet",
  "file.close": "Cruz de la pestaña",
  "edit.swapColors": "Flechas junto a los dos colores, a la derecha",
  "edit.invertColors": `${OPTIONS}, con algo seleccionado`,
  "edit.cancel": OPTIONS,
  "edit.apply": OPTIONS,
  "edit.fitCanvas": `${OPTIONS}, al transformar o pegar`,
  "select.magic": `${OPTIONS}, con la selección rectangular`,
  "light.apply": `${OPTIONS}, con la herramienta Luz`,
  "light.discard": `${OPTIONS}, con la herramienta Luz`,
  "light.follow": "Panel Luz, a la derecha, con la herramienta Luz",
  "tool.unit": OPTIONS,
  "tool.brushBigger": OPTIONS,
  "tool.brushSmaller": OPTIONS,
  "brush.save": `${OPTIONS}, con el lápiz, en Tipo de pincel`,
  "go.brush": `${OPTIONS}, con el lápiz`,
  "go.ink": `${OPTIONS}, con el lápiz`,
  "ink.shade": `${OPTIONS}, con el lápiz, en Tinta`,
  "go.symmetry": `${OPTIONS}, con el lápiz`,
  "go.pressure": `${OPTIONS}, con el lápiz`,
  "pen.size": `${OPTIONS}, con el lápiz, en Presión del lápiz`,
  "pen.opacity": `${OPTIONS}, con el lápiz, en Presión del lápiz`,
  "go.pixelPerfect": `${OPTIONS}, con el lápiz`,
  "go.grids": "Arriba a la derecha del lienzo",
  "go.onion": LAYERS,
  "go.paletteGroup": "Cabecera de la paleta, a la derecha",
  "palette.manage": "Nombre de la paleta, a la derecha",
  "palette.ramp": "Nombre de la paleta, a la derecha",
  "palette.next": "Paleta, a la derecha",
  "palette.prev": "Paleta, a la derecha",
  "palette.update": "Cabecera de la paleta, a la derecha",
  "palette.edit": "Cabecera de la paleta, a la derecha",
  "palette.reset": "Nombre de la paleta, a la derecha",
  "palette.add": "Debajo de la paleta, a la derecha",
  "palette.load": "Editar paleta (F4)",
  "palette.save": "Editar paleta (F4)",
  "sprite.resolution": "Rejillas, arriba a la derecha del lienzo",
  "view.symmetryH": `Simetría, en la barra de opciones`,
  "view.symmetryV": `Simetría, en la barra de opciones`,
  "view.symmetryDown": `Simetría, en la barra de opciones`,
  "view.symmetryUp": `Simetría, en la barra de opciones`,
  "view.symmetryCenter": `Simetría, en la barra de opciones`,
  "view.snap": "Rejillas, arriba a la derecha del lienzo",
  "view.onion": "Arriba a la derecha del lienzo",
  "view.silhouette": "Arriba a la derecha del lienzo",
  "view.preview": "Arriba a la derecha del lienzo",
  "view.previewDock": "Cabecera de la vista previa",
  "view.previewIn": "Debajo de la vista previa",
  "view.previewOut": "Debajo de la vista previa",
  "view.silhouetteLayer": "Sobre el lienzo, con la silueta encendida",
  "view.thumbnails": "Encima de las capas, en la timeline",
  "view.tiled": "Rejillas, arriba a la derecha del lienzo",
  "view.flip": STATUS,
  "view.zoomIn": STATUS,
  "view.zoomOut": STATUS,
  "layer.new": LAYERS,
  "layer.up": LAYERS,
  "layer.down": LAYERS,
  "layer.delete": LAYERS,
  "layer.properties": LAYER_MENU,
  "layer.group": LAYERS,
  "layer.ungroup": LAYER_MENU,
  "layer.copy": LAYER_MENU,
  "layer.duplicate": LAYER_MENU,
  "layer.blend": LAYER_MENU,
  "layer.merge": LAYER_MENU,
  "layer.mergeDown": LAYER_MENU,
  "layer.mergeVisible": LAYER_MENU,
  "layer.clip": LAYER_MENU,
  "layer.onionIgnore": LAYER_MENU,
  "layer.solo": LAYER_MENU,
  "layer.background": LAYER_MENU,
  "layer.newTilemap": LAYERS,
  "layer.toTilemap": LAYER_MENU,
  "layer.toImage": LAYER_MENU,
  "tiles.mode": TILESET,
  "tiles.flipH": TILESET,
  "tiles.flipV": TILESET,
  "tiles.flipD": TILESET,
  "tiles.rotateCW": TILESET,
  "tiles.rotateCCW": TILESET,
  "tiles.add": TILESET,
  "tiles.duplicate": TILESET,
  "tiles.remove": TILESET,
  "tiles.removeUnused": TILESET,
  "tiles.properties": TILESET,
  "cel.copy": CEL_MENU,
  "cel.properties": CEL_MENU,
  "cel.copyNext": FRAME_MENU,
  "cel.link": FRAME_MENU,
  "cel.unlink": FRAME_MENU,
  "frame.new": "Botón + al final de los frames",
  "frame.copy": FRAME_MENU,
  "frame.delete": FRAME_MENU,
  "frame.moveLeft": FRAME_MENU,
  "frame.moveRight": FRAME_MENU,
  "frame.properties": FRAME_MENU,
  "tag.loop": FRAME_MENU,
  "tag.new": FRAME_MENU,
  "frame.prev": PLAYER,
  "frame.next": PLAYER,
  "frame.first": PLAYER,
  "frame.last": PLAYER,
  "frame.play": PLAYER,
  "motion.open": "Menú Frame, o en la timeline",
  "help.claude": "Ajustes, en Conexión con Claude",
};

/** Dónde está un comando, para encontrarlo la próxima vez sin buscar. */
export function whereIs(c: Cmd, native: boolean): string {
  const place = PLACE[c.id] ?? (c.group === "Herramientas" ? TOOLS : undefined);
  const menu = native && MENU[c.id] ? `Menú ${MENU[c.id]}` : undefined;
  if (menu && place) return `${menu}. También: ${place.charAt(0).toLowerCase()}${place.slice(1)}`;
  return menu ?? place ?? (c.keys ? "Con su atajo o desde aquí" : "Solo desde aquí");
}

/** Sin acentos ni mayúsculas, para comparar. */
export const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (s: string) => plain(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const FILLER = new Set(words("a al con de del el en la las lo los o para que un una y the to of an and"));

/** Los comandos que responden a `q`, los más probables primero. */
export function search<T extends Cmd>(list: T[], q: string): T[] {
  const seen = new Set<string>();
  const unique = list.filter((c) => {
    const key = c.group + c.label;
    return !seen.has(key) && seen.add(key);
  });
  const all = words(q);
  if (all.length === 0) return unique;
  const important = all.filter((w) => !FILLER.has(w));
  const tokens = important.length ? important : all;
  const starts = (hay: string[]) => tokens.every((t) => hay.some((w) => w.startsWith(t)));
  const rank = (c: T) => {
    const label = words(c.label);
    if (label.join(" ") === all.join(" ")) return -1;
    if (label.join(" ").startsWith(all.join(" "))) return 0;
    if (starts(label)) return 1;
    const group = [...label, ...words(c.group)];
    if (starts(group)) return 2;
    if (starts([...group, ...words(KEYWORDS[c.id] ?? "")])) return 3;
    const text = group.join(" ");
    return tokens.every((t) => t.length > 2 && text.includes(t)) ? 4 : 9;
  };
  return unique
    .map((c) => ({ c, r: rank(c) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r)
    .map((x) => x.c);
}
