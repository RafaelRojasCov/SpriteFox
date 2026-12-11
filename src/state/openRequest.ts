/**
 * Preguntar qué se abre. Como `saveRequest`, pero al revés: quien lo necesita
 * espera las rutas y `OpenDialog` las da. Sin dependencias del resto de la app.
 */
import { create } from "zustand";
import type { OpenKind } from "../platform";
import { useSaveRequest } from "./saveRequest";

export interface OpenRequest {
  kind: OpenKind;
  /** Se pueden elegir varios. */
  multiple: boolean;
  /** Rutas absolutas; ninguna si se cancela. */
  answer(paths: string[]): void;
}

export const useOpenRequest = create<{ request: OpenRequest | null }>(() => ({ request: null }));

/** ¿Se está eligiendo un archivo, para abrir o para guardar? */
export const choosing = () => useOpenRequest.getState().request !== null || useSaveRequest.getState().request !== null;

/** Pregunta. Nada si se cancela, o si ya se estaba preguntando otra cosa. */
export function askFiles(kind: OpenKind, multiple: boolean): Promise<string[]> {
  if (choosing()) return Promise.resolve([]);
  return new Promise((resolve) => {
    useOpenRequest.setState({
      request: {
        kind,
        multiple,
        answer(paths) {
          useOpenRequest.setState({ request: null });
          resolve(paths);
        },
      },
    });
  });
}
