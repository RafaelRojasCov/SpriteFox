/**
 * Qué hacer cuando Claude no puede usar SpriteFox. Lo que va en `says` es el
 * principio de un aviso de verdad (de `src-tauri/src/mcp.rs` o de
 * `src/state/claude.ts`): la prueba F58-E2 comprueba que siga siendo así.
 */
export interface Trouble {
  title: string;
  /** Lo que Claude recibe. */
  says?: string;
  fix: string;
  /** Se arregla en Ajustes. */
  settings?: boolean;
}

export const TROUBLES: Trouble[] = [
  {
    title: "SpriteFox está cerrado",
    says: "SpriteFox no está abierto.",
    fix: "Ábrelo y repite lo que pediste. Si ya estaba abierto, ciérralo y vuelve a abrirlo. Para trabajar sin abrirlo, conecta el modo con archivos.",
  },
  {
    title: "La conexión está apagada",
    says: "La conexión con Claude está desactivada en Ajustes de SpriteFox.",
    fix: "En Ajustes, elige Con SpriteFox abierto y enciende «Permitir que Claude use esta ventana».",
    settings: true,
  },
  {
    title: "No hay ningún sprite delante",
    says: "No hay ningún sprite abierto en SpriteFox.",
    fix: "Abre un sprite, o pulsa su pestaña si estabas en Inicio. También puedes pedirle a Claude que cree uno.",
  },
  {
    title: "SpriteFox no contesta",
    says: "SpriteFox no respondió a tiempo",
    fix: "Mira si SpriteFox tiene una ventana esperando respuesta, contéstala y repite lo que pediste. Si sigue igual, cierra SpriteFox y vuelve a abrirlo.",
  },
  {
    title: "El token no coincide",
    says: "El token del puente no coincide",
    fix: "Cierra SpriteFox y vuelve a abrirlo.",
  },
  {
    title: "Claude no sabe nada de SpriteFox",
    fix: "Sal de Claude del todo y vuelve a abrirlo: solo busca conexiones nuevas al arrancar. En Claude Code, ábrelo en la misma carpeta en la que lo conectaste y mira la lista con /mcp. Si no está, repite los pasos de Conectar.",
  },
  {
    title: "Has reinstalado o actualizado SpriteFox",
    fix: "Sal de Claude y vuelve a abrirlo, para que use la versión nueva. Si además SpriteFox ha cambiado de carpeta, hay que conectarlo otra vez, porque Claude lo busca donde estaba. En Claude Code, quita antes la conexión vieja: escribe claude mcp remove spritefox en la terminal (o spritefox-archivos, si es la de archivos). En Claude Desktop, cambia la ruta en el archivo de configuración.",
  },
  {
    title: "Con archivos, no guarda los cambios",
    says: "Los cambios solo se guardan en archivos .spritefox",
    fix: "Claude puede leer una PNG, pero no dibujar en ella. Ábrela en SpriteFox, guárdala como .spritefox y dale ese archivo.",
  },
  {
    title: "Con archivos, no encuentra el archivo",
    says: "no es una ruta absoluta.",
    fix: "Dale la ruta completa. En el Finder, selecciona el archivo y pulsa ⌥⌘C para copiarla; luego pégala en lo que le pidas a Claude.",
  },
];
