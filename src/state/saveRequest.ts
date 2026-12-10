/**
 * Preguntar dónde se guarda. Quien lo necesita espera la respuesta y
 * `SaveDialog` la da; va aparte de `state.dialog` porque puede salir encima de
 * otro diálogo (el de exportar, el de cerrar sin guardar…). Sin dependencias
 * del resto de la app.
 */
import { create } from "zustand";
import type { SaveTarget } from "../platform";

export interface FileType {
  id: string;
  label: string;
  ext: string;
  /** Extensiones de los archivos que van a su lado. */
  also?: string[];
}

export interface Answer {
  target: SaveTarget;
  /** El proyecto ha quedado guardado. */
  project: boolean;
}

export interface SaveQuestion {
  title: string;
  /** Sin extensión. */
  name: string;
  types: FileType[];
  type: string;
  /** Carpeta en la que empezar; si no, la última que se usó. */
  dir?: string;
  /** Los archivos que se escribirán con ese nombre, si no es solo ese. */
  files?: (name: string) => string[];
  /** Es un documento: lo guarda el propio diálogo. */
  docId?: string;
}

export interface SaveRequest extends SaveQuestion {
  /** null: se ha cancelado. */
  answer(a: Answer | null): void;
}

export const useSaveRequest = create<{ request: SaveRequest | null }>(() => ({ request: null }));

/** ¿Se está preguntando? */
export const choosing = () => useSaveRequest.getState().request !== null;

/** Pregunta. null si se cancela, o si ya se estaba preguntando otra cosa. */
export function askWhere(q: SaveQuestion): Promise<Answer | null> {
  if (choosing()) return Promise.resolve(null);
  return new Promise((resolve) => {
    useSaveRequest.setState({
      request: {
        ...q,
        answer(a) {
          useSaveRequest.setState({ request: null });
          resolve(a);
        },
      },
    });
  });
}

/** El tipo que corresponde a lo escrito y el nombre sin su extensión, si es una de las que se pueden elegir. */
export function readName(text: string, types: FileType[], current: FileType): { name: string; type: FileType } {
  const m = /^(.*)\.([a-z0-9]+)$/i.exec(text);
  const ext = m?.[2].toLowerCase();
  // Si sirve la de ahora, esa; si no, mejor un tipo de un solo archivo.
  const type = [current, ...types.filter((t) => !t.also), ...types].find((t) => t.ext === ext);
  return m && type ? { name: m[1], type } : { name: text, type: current };
}
