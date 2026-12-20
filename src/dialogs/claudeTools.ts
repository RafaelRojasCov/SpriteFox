/**
 * Las herramientas del servidor MCP, explicadas para quien usa SpriteFox.
 *
 * Qué herramientas hay, qué parámetros llevan y cuáles son obligatorios sale
 * siempre del motor (`Engine.mcp_tools`). Aquí solo están los textos, porque
 * los del motor están escritos para Claude. Si a una herramienta le falta el
 * suyo, la ayuda enseña el del motor y la prueba F58-E1 avisa.
 */

export interface Schema {
  type?: string | string[];
  description?: string;
  enum?: (string | number)[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  items?: Schema;
  properties?: Record<string, Schema>;
}

/** Una herramienta, tal como la define el motor. */
export interface RawTool {
  name: string;
  description: string;
  inputSchema: { properties: Record<string, Schema>; required: string[] };
}

export interface ParamInfo {
  name: string;
  /** «número, de 1 a 64», «sí o no»… */
  kind: string;
  text: string;
  /** Con «files», solo lo es en el modo con archivos. */
  required: "yes" | "no" | "files";
}

export interface ToolInfo {
  name: string;
  group: string;
  title: string;
  text: string;
  mode: "both" | "live" | "files";
  params: ParamInfo[];
}

interface ToolText {
  title: string;
  text: string;
  params?: Record<string, string>;
}

export const GROUPS: { title: string; tools: string[] }[] = [
  { title: "Mirar", tools: ["get_document", "read_pixels", "render_png"] },
  { title: "Dibujar", tools: ["set_pixels", "draw", "fill", "set_palette"] },
  { title: "Capas", tools: ["add_layer", "set_layer", "remove_layer", "merge_layers", "generate_normals", "clear_normals"] },
  { title: "Luz", tools: ["apply_light"] },
  { title: "Tiles", tools: ["list_tilesets", "get_tile_grid", "set_tiles", "add_tilemap_layer"] },
  { title: "Animar", tools: ["add_frame", "remove_frame", "set_frame_duration"] },
  { title: "Archivos", tools: ["new_sprite", "open_file", "save_file", "export_png"] },
  { title: "Deshacer y elegir", tools: ["undo", "redo", "set_active"] },
];
const OTHERS = "Otras";

/** Los que significan lo mismo en casi todas. */
export const PARAMS: Record<string, string> = {
  file: "El archivo .spritefox con el que trabaja, con su ruta completa. Solo se pide en el modo con archivos.",
  layer: "En qué capa, por su nombre o su número. Si falta, en la activa; con archivos, en la más alta en la que se pueda dibujar.",
  frame: "En qué frame. Claude los cuenta desde 0: tu frame 1 es su 0. Si falta, en el activo; con archivos, en el primero.",
  color: "El color, como #6fcf6a. Con dos cifras más al final se le da transparencia.",
};

export const TOOLS: Record<string, ToolText> = {
  get_document: {
    title: "Ver cómo es el sprite",
    text: "El tamaño, las capas, los frames, la paleta y qué se puede deshacer. Claude suele empezar por aquí.",
  },
  read_pixels: {
    title: "Leer los colores",
    text: "El color de cada píxel de una zona, tal como se ve con todas las capas visibles. Como mucho, 128×128 píxeles cada vez.",
    params: {
      x: "Dónde empieza la zona, desde la izquierda. Si falta, en 0.",
      y: "Dónde empieza la zona, desde arriba. Si falta, en 0.",
      width: "El ancho de la zona. Si falta, hasta el borde.",
      height: "El alto de la zona. Si falta, hasta el borde.",
      frame: "Qué frame. Claude los cuenta desde 0: tu frame 1 es su 0. Si falta, el activo; con archivos, el primero.",
    },
  },
  render_png: {
    title: "Ver el dibujo",
    text: "Una imagen ampliada del frame, para que Claude compruebe cómo ha quedado. No guarda ningún archivo.",
    params: {
      frame: "Qué frame. Claude los cuenta desde 0: tu frame 1 es su 0. Si falta, el activo; con archivos, el primero.",
      scale: "Cuántas veces se amplía. Si falta, lo justo para que se vea bien.",
    },
  },
  set_pixels: {
    title: "Pintar píxel a píxel",
    text: "Pone un color exacto en cada píxel, en lugar del que hubiera. Claude elige entre decir los píxeles uno a uno (pixels) o dibujarlos con letras (rows y colors).",
    params: {
      pixels: "Los píxeles, uno a uno: dónde está cada uno y de qué color.",
      rows: "El dibujo hecho con letras: un texto por fila y una letra por píxel. Los puntos y los espacios no se tocan.",
      colors: "De qué color es cada letra de rows.",
      x: "Dónde empieza rows, desde la izquierda. Si falta, en 0.",
      y: "Dónde empieza rows, desde arriba. Si falta, en 0.",
    },
  },
  draw: {
    title: "Dibujar trazos y formas",
    text: "Lápiz, línea, rectángulo, elipse, polígono, curva o degradado, como con las herramientas de la barra.",
    params: {
      shape: "Qué dibuja: lápiz, línea, rectángulo, elipse, polígono, curva o degradado, por ese orden.",
      points: "Por qué puntos pasa. La línea, el rectángulo, la elipse y el degradado llevan dos; la curva, tres, y el polígono, uno por esquina.",
      color: "El color, como #6fcf6a. Hace falta siempre, menos si sombrea con ramp.",
      size: "El grosor, en píxeles. Si falta, 1.",
      filled: "Rellena el rectángulo, la elipse o el polígono.",
      radius: "Cuánto se redondean las esquinas del rectángulo. Si falta, son rectas.",
      color2: "El color en el que acaba el degradado. Si falta, se vuelve transparente.",
      radial: "El degradado va en círculos desde el primer punto.",
      dither: "El tramado del degradado: 0 funde los dos colores; 2, 4 y 8 los mezclan con un patrón de ese tamaño.",
      ramp: "Sombrea en vez de pintar: cada píxel que tenga uno de estos colores pasa al siguiente de la lista.",
      back: "Con ramp, pasa al color anterior.",
    },
  },
  fill: {
    title: "Rellenar con el bote",
    text: "Llena de color la zona que toca un punto.",
    params: {
      x: "Dónde está el punto, desde la izquierda.",
      y: "Dónde está el punto, desde arriba.",
      contiguous: "Con «no», cambia ese color en toda la capa. Si falta, solo en la zona que toca el punto.",
      tolerance: "Cuánto puede variar un color para rellenarlo también. Si falta, 0: tiene que ser el mismo.",
    },
  },
  set_palette: {
    title: "Cambiar la paleta",
    text: "Pone otros colores en la paleta del sprite. Lo ya pintado no cambia, pero los grupos de colores se deshacen.",
    params: { colors: "Los colores nuevos." },
  },
  add_layer: {
    title: "Añadir una capa",
    text: "Crea una capa vacía.",
    params: { name: "Cómo se llama.", above: "Encima de qué capa va. Si falta, de la activa; con archivos, arriba del todo." },
  },
  set_layer: {
    title: "Cambiar una capa",
    text: "Su nombre, si se ve, si está bloqueada, su opacidad y cómo se mezcla. Lo que no se diga se queda igual.",
    params: {
      layer: "Qué capa, por su nombre o su número.",
      name: "El nombre nuevo.",
      visible: "Si se ve.",
      locked: "Si está bloqueada.",
      opacity: "La opacidad, en tanto por ciento.",
      clip: "Si se recorta a la capa de abajo.",
      onion_ignore: "Si se queda fuera del papel cebolla.",
      blend: "Cómo se mezcla con las capas de abajo.",
    },
  },
  remove_layer: { title: "Borrar una capa", text: "Quita la capa y lo que tenga dibujado en todos los frames.", params: { layer: "Qué capa, por su nombre o su número." } },
  merge_layers: {
    title: "Combinar capas",
    text: "Junta varias capas en una, sin que cambie lo que se ve.",
    params: {
      layers: "Las capas que se juntan, por su nombre o su número.",
      mode: "Si no se dice qué capas: down junta una con la de abajo, y visible, todas las que se ven. Si falta, down.",
      layer: "Con down, qué capa se junta con la de abajo. Si falta, la activa; con archivos, la más alta en la que se pueda dibujar.",
    },
  },
  generate_normals: {
    title: "Crear el mapa de normales",
    text: "Crea (o rehace) el mapa de normales de una capa a partir de su forma y su luminosidad. El mapa no sale en el dibujo ni al exportarlo.",
    params: {
      preset: "El ajuste de partida: organic, hard, stone, architecture o beveled_flat. Si falta, organic.",
      shape: "Cuánto pesa la forma de la silueta, de 0 a 2. Si falta, el del ajuste.",
      detail: "Cuánto pesa la luminosidad del dibujo, de 0 a 2. Si falta, el del ajuste.",
      edge: "Cuántos píxeles mide el borde redondeado, de 1 a 16. Si falta, el del ajuste.",
      facets: "En cuántas direcciones se reparte la superficie; 0 las deja lisas. Si falta, el del ajuste.",
      join: "Si une los contornos que se tocan.",
      invert_x: "Si invierte el eje X de las normales.",
      invert_y: "Si invierte el eje Y de las normales (OpenGL o DirectX).",
      all_frames: "Si el mapa se hace en todos los frames de la capa. Si falta, solo en el activo.",
    },
  },
  clear_normals: {
    title: "Quitar el mapa de normales",
    text: "Quita el mapa de normales de una capa. Se puede deshacer.",
  },
  list_tilesets: {
    title: "Ver los tilesets",
    text: "Los tilesets del sprite: cómo se llaman, cuánto miden sus tiles, cuántos tienen y qué capas de tiles los usan.",
  },
  get_tile_grid: {
    title: "Leer los tiles de una capa",
    text: "Qué tile hay en cada celda de una capa de tiles, con sus volteos. Como mucho, 128×128 celdas cada vez.",
    params: {
      x: "En qué columna de celdas empieza la zona. Si falta, en 0.",
      y: "En qué fila de celdas empieza la zona. Si falta, en 0.",
      width: "Cuántas columnas de celdas. Si falta, hasta el borde.",
      height: "Cuántas filas de celdas. Si falta, hasta el borde.",
    },
  },
  set_tiles: {
    title: "Poner tiles en las celdas",
    text: "Pone un tile, volteado o no, en cada celda que se diga de una capa de tiles. Los tiles tienen que existir ya: se crean dibujando en la capa. Se deshace de una vez.",
    params: {
      tiles: "Las celdas, una a una: su columna, su fila, el número del tile y si va volteado.",
      rows: "Las celdas hechas con números: un texto por fila, con los números separados por espacios. Un punto no toca la celda y el 0 la vacía. Una h, una v o una d detrás del número lo voltean.",
      x: "En qué columna empieza rows. Si falta, en 0.",
      y: "En qué fila empieza rows. Si falta, en 0.",
    },
  },
  add_tilemap_layer: {
    title: "Añadir una capa de tiles",
    text: "Crea una capa de tiles vacía, con un tileset que ya existe o con uno nuevo.",
    params: {
      name: "Cómo se llama la capa.",
      above: "Encima de qué capa va. Si falta, de la activa; con archivos, arriba del todo.",
      tileset: "Qué tileset usa, por su nombre o su número. Si falta, se crea uno nuevo.",
      tile_width: "El ancho de los tiles del tileset nuevo, en píxeles. Si falta, 16.",
      tile_height: "El alto de los tiles del tileset nuevo, en píxeles. Si falta, 16.",
      tileset_name: "Cómo se llama el tileset nuevo.",
    },
  },
  apply_light: {
    title: "Poner luz",
    text: "Aclara lo dibujado con hasta cuatro focos, como la herramienta Luz: más cerca del foco, más claro. No cambia la transparencia. Se puede deshacer de una vez.",
    params: {
      scope: "Dónde: en la capa (lo normal), en todas las capas del frame o en todas las capas de todos los frames.",
      as_layer: "Deja la luz en una capa nueva recortada encima, sin tocar el dibujo.",
      preset: "Parte de un ajuste preparado: antorcha, luna, sol rasante, contraluz o neón. Lo demás que se diga lo cambia.",
      lights: "Los focos: dónde está cada uno, hasta dónde llega, a qué altura y de qué color e intensidad. Sin ellos, con un ajuste preparado, uno en el centro.",
      ambient: "La luz de todas partes: 1 deja el dibujo tal cual. Por debajo de 1 hace falta oscurecer.",
      darken: "Oscurece además de aclarar.",
      falloff: "Cómo se apaga hacia el borde del alcance. 2 es lo normal; menos, más dura.",
      steps: "En cuántos escalones se reparte la luz. Si falta, seguida.",
      dither: "Mezcla los escalones con una trama.",
      volume: "Sin mapa de normales, trata lo dibujado como plano o como redondeado según su forma.",
      palette_only: "Usa solo colores de la paleta. En un sprite indexado, siempre.",
      hue_shift: "Lleva las sombras a frío y las luces a cálido.",
      protect: "No toca los píxeles más oscuros que este valor, de 0 a 255 (por ejemplo, los contornos).",
      selection_only: "Con algo seleccionado, solo ahí. Si falta, sí.",
    },
  },
  add_frame: {
    title: "Añadir un frame",
    text: "Crea un frame, vacío o copiando el de antes.",
    params: {
      after: "Detrás de qué frame va. Claude los cuenta desde 0. Si falta, del activo; con archivos, del primero.",
      copy: "Si copia el dibujo del frame de antes.",
      duration_ms: "Cuánto dura, en milisegundos. Si falta, lo mismo que el de antes.",
    },
  },
  remove_frame: { title: "Borrar un frame", text: "Quita el frame y lo que tenga dibujado.", params: { frame: "Qué frame. Claude los cuenta desde 0: tu frame 1 es su 0." } },
  set_frame_duration: {
    title: "Cambiar lo que dura un frame",
    text: "Cuánto tiempo se queda en pantalla al reproducir la animación.",
    params: {
      frame: "Qué frame. Claude los cuenta desde 0: tu frame 1 es su 0. Si falta, el activo; con archivos, el primero.",
      duration_ms: "Cuánto dura, en milisegundos: 100 son diez frames por segundo.",
    },
  },
  new_sprite: {
    title: "Crear un sprite",
    text: "Con SpriteFox abierto, lo abre en una pestaña. Con archivos, crea el .spritefox; si ya hay uno con ese nombre, no lo toca.",
    params: {
      width: "El ancho, en píxeles.",
      height: "El alto, en píxeles.",
      background: "El fondo: transparente, blanco o negro. Si falta, transparente.",
      subdivision: "En cuántos sub-píxeles se parte cada píxel: 2 son 2×2. Si falta, 1: en ninguno.",
    },
  },
  open_file: {
    title: "Abrir un archivo",
    text: "Abre un .spritefox, una PNG, un GIF o un .ase en una pestaña nueva.",
    params: { path: "El archivo, con su ruta completa." },
  },
  save_file: {
    title: "Guardar el sprite",
    text: "Guarda el de la pestaña activa. No pregunta: si ya había un archivo en esa ruta, lo reemplaza.",
    params: { path: "Dónde se guarda: una ruta completa que acabe en .spritefox. Si falta, en su archivo de siempre." },
  },
  export_png: {
    title: "Exportar un PNG",
    text: "Guarda un frame como imagen. No pregunta: si ya había un archivo en esa ruta, lo reemplaza.",
    params: {
      path: "Dónde se guarda: una ruta completa que acabe en .png.",
      frame: "Qué frame. Claude los cuenta desde 0: tu frame 1 es su 0. Si falta, el activo; con archivos, el primero.",
      scale: "Cuántas veces se amplía. Si falta, 1: su tamaño real.",
      skip_empty: "Si el frame está vacío, no guarda nada.",
    },
  },
  undo: { title: "Deshacer", text: "Deshace el último cambio, sea tuyo o de Claude. Con archivos no hay nada que deshacer: cada cambio queda guardado." },
  redo: { title: "Rehacer", text: "Vuelve a hacer lo último que se deshizo. Con archivos no hay nada que rehacer." },
  set_active: {
    title: "Elegir capa y frame",
    text: "Cambia la capa y el frame que tienes delante en SpriteFox.",
    params: { layer: "Qué capa, por su nombre o su número.", frame: "Qué frame. Claude los cuenta desde 0: tu frame 1 es su 0." },
  },
};

/** Lo que aún no tiene herramienta: repásalo al añadir una. */
export const CANNOT = "Exportar GIF, sprite sheets o para Godot, seleccionar, mover o girar lo dibujado, cambiar el tamaño del sprite y marcar secciones de loop. Eso te toca a ti, en SpriteFox.";

const list = (l: (string | number)[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} o ${l.at(-1)}`);

/** Qué clase de valor es, dicho en claro. */
export function kindOf(s: Schema): string {
  if (s.enum) return list(s.enum);
  if (Array.isArray(s.type)) return "número o texto";
  switch (s.type) {
    case "boolean": return "sí o no";
    case "string": return "texto";
    case "integer":
    case "number":
      if (s.minimum !== undefined && s.maximum !== undefined) return `número, de ${s.minimum} a ${s.maximum}`;
      return s.minimum !== undefined ? `número, desde ${s.minimum}` : "número";
    case "array": {
      const many = s.maxItems ? `, ${s.maxItems} como mucho` : (s.minItems ?? 0) > 1 ? `, ${s.minItems} o más` : "";
      if (s.items?.type === "array") return `lista de puntos [x, y]${many}`;
      if (s.items?.properties) return `lista de { ${Object.keys(s.items.properties).join(", ")} }${many}`;
      return `lista${many}`;
    }
    default: return "varios valores con nombre";
  }
}

/** Junta las de los dos modos en una sola lista, en el orden de `GROUPS`. */
export function describeTools(live: RawTool[], files: RawTool[]): ToolInfo[] {
  const names = [...new Set([...GROUPS.flatMap((g) => g.tools), ...live.map((t) => t.name), ...files.map((t) => t.name)])];
  return names.flatMap((name) => {
    const a = live.find((t) => t.name === name);
    const b = files.find((t) => t.name === name);
    const raw = a ?? b;
    if (!raw) return [];
    const own = TOOLS[name];
    const schemas = { ...b?.inputSchema.properties, ...a?.inputSchema.properties };
    const params = Object.entries(schemas).map(([p, s]): ParamInfo => {
      // Solo cuenta el modo en el que el parámetro existe.
      const needed = [a, b].map((t) => t && t.inputSchema.required.includes(p));
      return {
        name: p,
        kind: kindOf(s),
        text: own?.params?.[p] ?? PARAMS[p] ?? s.description ?? "",
        required: needed[0] || (needed[1] && !a) ? "yes" : needed[1] ? "files" : "no",
      };
    });
    // Primero los obligatorios; dentro, en el orden en que se explican (el motor los da por orden alfabético).
    const need = { yes: 0, files: 1, no: 2 };
    const told = Object.keys(own?.params ?? {});
    const at = (p: ParamInfo) => (told.includes(p.name) ? told.indexOf(p.name) : told.length);
    return [{
      name,
      group: GROUPS.find((g) => g.tools.includes(name))?.title ?? OTHERS,
      title: own?.title ?? name,
      text: own?.text ?? raw.description,
      mode: a && b ? "both" as const : a ? "live" as const : "files" as const,
      params: params.sort((x, y) => need[x.required] - need[y.required] || at(x) - at(y)),
    }];
  });
}
