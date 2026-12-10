/**
 * Dónde viven las copias de recuperación. En la app, archivos en su carpeta de
 * datos (src-tauri/src/recovery.rs). En el navegador, IndexedDB, con un Web
 * Lock por pestaña: si el bloqueo ya no existe, esa pestaña se cerró.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface Backup {
  id: string;
  name: string;
  /** Archivo del que salió, si tenía. */
  path: string | null;
  /** Milisegundos desde 1970. */
  savedAt: number;
}

export interface BackupStore {
  /** Llama a `cb` cada 4 segundos. */
  every(cb: () => void): void;
  write(key: string, info: { name: string; path: string | null }, bytes: Uint8Array): Promise<void>;
  remove(key: string): Promise<void>;
  /** Copias de sesiones que se cerraron sin limpiar, la más reciente primero. */
  list(): Promise<Backup[]>;
  read(id: string): Promise<Uint8Array>;
  discard(id: string): Promise<void>;
}

export const tauriBackups: BackupStore = {
  // Con la ventana tapada, macOS congela setInterval: el ritmo lo marca Rust.
  every: (cb) => void listen("recovery:tick", cb),
  write: (key, info, bytes) => invoke("recovery_write", bytes, { headers: { key, info: encodeURIComponent(JSON.stringify(info)) } }),
  remove: (key) => invoke("recovery_remove", { key }),
  list: () => invoke<Backup[]>("recovery_list"),
  read: async (id) => new Uint8Array(await invoke<ArrayBuffer>("recovery_read", { id })),
  discard: (id) => invoke("recovery_discard", { id }),
};

type Row = Backup & { session: string; bytes: Uint8Array };

const session = crypto.randomUUID();
const lockName = (s: string) => `spritefox-session-${s}`;
let dbPromise: Promise<IDBDatabase> | null = null;

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

function db() {
  return (dbPromise ??= (async () => {
    // El bloqueo dura lo que dure la página.
    await new Promise<void>((ready) => void navigator.locks.request(lockName(session), () => { ready(); return new Promise(() => {}); }));
    const req = indexedDB.open("spritefox-recovery", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("copies", { keyPath: "id" });
    return done(req);
  })());
}
const copies = async (mode: IDBTransactionMode) => (await db()).transaction("copies", mode).objectStore("copies");

export const webBackups: BackupStore = {
  every: (cb) => void setInterval(cb, 4000),
  async write(key, info, bytes) {
    const row: Row = { id: `${session}/${key}`, session, ...info, savedAt: Date.now(), bytes };
    await done((await copies("readwrite")).put(row));
  },
  async remove(key) {
    await done((await copies("readwrite")).delete(`${session}/${key}`));
  },
  async list() {
    const rows = (await done((await copies("readonly")).getAll())) as Row[];
    const live = new Set((await navigator.locks.query()).held?.map((l) => l.name));
    return rows
      .filter((r) => !live.has(lockName(r.session)))
      .sort((a, b) => b.savedAt - a.savedAt)
      .map(({ id, name, path, savedAt }) => ({ id, name, path, savedAt }));
  },
  async read(id) {
    const r = (await done((await copies("readonly")).get(id))) as Row | undefined;
    if (!r) throw new Error("Esa copia ya no existe.");
    return r.bytes;
  },
  async discard(id) {
    await done((await copies("readwrite")).delete(id));
  },
};
