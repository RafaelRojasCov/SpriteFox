/**
 * Recuperación tras un cierre (S30). Cada pocos segundos, los sprites con
 * cambios sin guardar dejan una copia; al guardarlos o cerrarlos, la copia se
 * borra. Si al arrancar quedan copias de una sesión anterior, se ofrecen.
 */
import { Engine, newSeed } from "../engine/engine";
import { backups, type Backup } from "../platform";
import { addDoc, toast, useApp } from "./store";

/** Copiar no ocupa más de una parte de cada cincuenta del tiempo. */
const COST = 50;

const get = useApp.getState;
/** Última revisión copiada de cada documento. */
const copied = new Map<string, number>();
let nextAt = 0;
let warned = false;

/* Las operaciones van en fila: borrar una copia nunca adelanta a escribirla. */
let queue: Promise<unknown> = Promise.resolve();
function enqueue(op: () => Promise<unknown>) {
  queue = queue.then(op).catch((e) => {
    console.warn("copia de recuperación:", e);
    if (warned) return;
    warned = true;
    toast({ kind: "error", title: "SpriteFox no puede guardar copias de seguridad ahora mismo. Guarda a menudo." });
  });
}

/** Espera a que terminen las copias y los borrados pendientes (antes de salir). */
export const recoveryIdle = () => queue;

/** Copia lo que haya cambiado. Con `now`, sin esperar el turno. */
export function backupDocs(now = false) {
  const t0 = performance.now();
  if (!now && t0 < nextAt) return;
  for (const d of get().docs) {
    const rev = d.engine.revision();
    if (!d.engine.is_dirty() || copied.get(d.id) === rev || d.engine.stroke_active()) continue;
    let bytes: Uint8Array;
    try {
      bytes = d.engine.backup();
    } catch (e) {
      console.warn("copia de recuperación:", e);
      continue;
    }
    copied.set(d.id, rev);
    const info = { name: d.name, path: d.path };
    enqueue(() => backups.write(d.id, info, bytes));
  }
  nextAt = performance.now() + (performance.now() - t0) * COST;
}

/* Guardado, o cerrado sin guardar a propósito: su copia sobra. */
useApp.subscribe((s, p) => {
  if (s.docs === p.docs) return;
  for (const id of [...copied.keys()]) {
    const d = s.docs.find((x) => x.id === id);
    if (d?.meta.dirty) continue;
    copied.delete(id);
    enqueue(() => backups.remove(id));
  }
});

async function reload() {
  const recovery = await backups.list();
  useApp.setState({ recovery });
  return recovery;
}

/** Abre la ventana de recuperación con la lista al día. */
export async function showRecovery() {
  try {
    await reload();
  } catch (e) {
    console.warn("copia de recuperación:", e);
  }
  useApp.setState({ dialog: { kind: "recovery" } });
}

/** Abre una copia como sprite con cambios sin guardar. Devuelve si se pudo. */
export async function restoreBackup(b: Backup): Promise<boolean> {
  try {
    const e = Engine.open(await backups.read(b.id), newSeed());
    e.mark_unsaved();
    addDoc(e, b.name, { path: b.path, target: b.path ? { name: b.name, path: b.path } : null });
  } catch (err) {
    toast({ kind: "error", title: `No se pudo abrir la copia de ${b.name}. ${String((err as Error).message ?? err)}` });
    return false;
  }
  // La copia vieja se borra cuando la nueva ya está a salvo.
  backupDocs(true);
  await recoveryIdle();
  await discardBackup(b);
  return true;
}

export async function discardBackup(b: Backup) {
  await backups.discard(b.id);
  await reload();
}

let installed = false;
export function installRecovery() {
  if (installed) return;
  installed = true;
  reload()
    .then((r) => {
      if (r.length && !get().dialog) useApp.setState({ dialog: { kind: "recovery" } });
    })
    .catch((e) => console.warn("copia de recuperación:", e));
  backups.every(() => backupDocs());
  window.addEventListener("blur", () => backupDocs());
  document.addEventListener("visibilitychange", () => document.hidden && backupDocs(true));
}
