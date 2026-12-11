/**
 * Las carpetas del Mac: sitios, ruta y lo que hay dentro. Para guardar (elegir
 * una o crear otra) y, con `choose`, para abrir (elegir archivos).
 */
import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { clsx } from "clsx";
import { ArrowUp, ChevronRight, Cloud, Download, File, FileText, Folder, FolderPlus, HardDrive, House, Monitor } from "lucide-react";
import { platform } from "../platform";
import { badName, join, parent, trail, type Contents, type Place } from "../platform/folders";
import { Button, IconButton } from "../ui/button";
import { TextField } from "../ui/controls";
import { roving } from "../ui/roving";

const LAST = "spritefox.folder";
export const rememberFolder = (dir: string) => localStorage.setItem(LAST, dir);

const errText = (e: unknown) => String((e as Error)?.message ?? e);

interface Opened {
  dir: string;
  /** null: no se ha podido mirar, por `error`. */
  contents: Contents | null;
  error: string | null;
}

/** La carpeta abierta. Empieza en `start`, en la última que se usó, en Documentos o en la de inicio: la primera que se deje. */
export function useFolder(start?: string) {
  const [places, setPlaces] = useState<Place[]>([]);
  const [opened, setOpened] = useState<Opened | null>(null);
  const turn = useRef(0);
  const fs = platform.folders;

  const go = async (...dirs: string[]) => {
    const mine = ++turn.current;
    let failed: Opened | null = null;
    for (const dir of dirs) {
      let next: Opened;
      try {
        next = { dir, contents: await fs!.list(dir), error: null };
      } catch (e) {
        next = { dir, contents: null, error: errText(e) };
      }
      // Mientras se miraba, se ha pedido otra.
      if (mine !== turn.current) return;
      if (next.contents) return setOpened(next);
      failed ??= next;
    }
    if (failed) setOpened(failed);
  };

  useEffect(() => {
    if (!fs) return;
    const turns = turn;
    void fs.places().catch(() => []).then((found) => {
      setPlaces(found);
      const of = (kind: Place["kind"]) => found.find((p) => p.kind === kind)?.path;
      void go(...[start, localStorage.getItem(LAST), of("documents"), of("home"), "/"].filter((d): d is string => !!d));
    });
    return () => void turns.current++;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return { places, opened, go };
}

const placeIcon = { home: House, desktop: Monitor, documents: FileText, downloads: Download, cloud: Cloud, disk: HardDrive };
/** Con más, la lista iría a tirones. */
const MAX_ROWS = 1000;

/** Elegir archivos de la carpeta. */
export interface Choose {
  /** Lo que se enseña, si no es todo. */
  folders: string[];
  files: string[];
  selected: string[];
  /** Qué decir si no hay nada que enseñar. */
  empty: string;
  multiple: boolean;
  onPick(name: string, how: "only" | "toggle" | "range"): void;
  onOpen(name: string): void;
  onAll(): void;
}

type Props = { folder: ReturnType<typeof useFolder> } & ({ onFile: (name: string) => void; choose?: undefined } | { choose: Choose; onFile?: undefined });

export function FolderBrowser({ folder, onFile, choose }: Props) {
  const { places, opened, go } = folder;
  const box = useRef<HTMLDivElement>(null);
  /** Al cambiar de carpeta desde la lista, el teclado sigue en ella: en esta fila o en la primera. */
  const follow = useRef<string | null>(null);
  /** La fila del primer clic: el segundo de un doble clic puede caer en otra, si ha cambiado la carpeta. */
  const pressed = useRef("");
  const [making, setMaking] = useState<string | null>(null);
  const [makeError, setMakeError] = useState<string | null>(null);

  useEffect(() => {
    if (follow.current === null) return;
    const rows = [...(box.current?.querySelectorAll<HTMLElement>("[data-roving]") ?? [])];
    (rows.find((r) => r.dataset.name === follow.current) ?? rows[0] ?? box.current)?.focus();
    follow.current = null;
  }, [opened]);

  const dir = opened?.dir ?? "";
  const up = dir ? parent(dir) : null;
  const steps = dir ? trail(dir, places) : [];
  const shown = steps.slice(-4);
  const here = steps.at(-1)?.name ?? "";
  const shownHere = opened?.contents && (choose ?? opened.contents);
  const rows = [
    ...(shownHere?.folders ?? []).map((name) => ({ name, dir: true })),
    ...(shownHere?.files ?? []).map((name) => ({ name, dir: false })),
  ];
  const label = (path: string, name: string) => places.find((p) => p.path === path)?.name ?? name;

  const goUp = () => {
    if (!up) return;
    follow.current = dir.slice(dir.lastIndexOf("/") + 1);
    void go(up);
  };
  const stopMaking = () => {
    setMaking(null);
    setMakeError(null);
  };
  const make = async () => {
    const name = (making ?? "").trim().normalize("NFC");
    const path = join(dir, name);
    const bad = badName(name);
    if (bad) return setMakeError(bad);
    try {
      await platform.folders!.create(path);
    } catch (e) {
      return setMakeError(errText(e));
    }
    stopMaking();
    follow.current = "";
    void go(path);
  };
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Backspace" || (e.metaKey && e.key === "ArrowUp")) {
      e.preventDefault();
      goUp();
    } else if (choose && e.metaKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      choose.onAll();
    } else if (!e.metaKey) roving(e, "vertical");
  };

  return (
    <div className="flex gap-3">
      <nav aria-label="Sitios" className="flex w-36 shrink-0 flex-col gap-0.5" onKeyDown={(e) => roving(e, "vertical")}>
        {places.map((p, i) => {
          const Icon = placeIcon[p.kind];
          const on = p.path === dir;
          // Una sola parada del tabulador: el sitio abierto o, si no es ninguno, el primero.
          const stop = places.some((x) => x.path === dir) ? on : i === 0;
          return (
            <button
              key={p.path}
              type="button"
              data-roving
              tabIndex={stop ? 0 : -1}
              aria-current={on || undefined}
              onClick={() => void go(p.path)}
              className={clsx("flex h-7 items-center gap-2 rounded-sm px-2 text-left text-base", on ? "bg-surface-selected" : "text-text-muted hover:bg-surface-hover hover:text-text")}
            >
              <Icon size={14} className="shrink-0" aria-hidden />
              <span className="truncate">{p.name}</span>
            </button>
          );
        })}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center gap-1">
          <IconButton label="Carpeta superior" tooltipSide="top" disabled={!up} onClick={() => up && void go(up)}><ArrowUp size={14} /></IconButton>
          <nav aria-label="Ruta" className="flex min-w-0 flex-1 items-center">
            {steps.length > shown.length && <span className="px-1 text-sm text-text-muted">…</span>}
            {shown.map((s, i) => (
              <Fragment key={s.path}>
                {(i > 0 || steps.length > shown.length) && <ChevronRight size={12} aria-hidden className="shrink-0 text-text-muted" />}
                <button
                  type="button"
                  aria-current={s.path === dir ? "location" : undefined}
                  onClick={() => void go(s.path)}
                  className={clsx("h-6 min-w-0 truncate rounded-xs px-1 text-sm hover:bg-surface-hover", s.path === dir ? "font-medium" : "text-text-muted hover:text-text")}
                >
                  {s.name}
                </button>
              </Fragment>
            ))}
          </nav>
          {!choose && (
            <Button size="sm" variant="ghost" disabled={!opened?.contents || making !== null} onClick={() => setMaking("")}>
              <FolderPlus size={14} aria-hidden />Nueva carpeta
            </Button>
          )}
        </div>
        {making !== null && (
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <TextField
                label="Nombre de la carpeta"
                value={making}
                onChange={(v) => { setMaking(v); setMakeError(null); }}
                error={makeError}
                autoFocus
                dirty
                onKeyDown={(e) => {
                  // Intro crea la carpeta; Esc la olvida. Ni guardan ni cierran el diálogo.
                  if (e.key === "Enter") { e.preventDefault(); void make(); }
                  if (e.key === "Escape") stopMaking();
                }}
              />
            </div>
            <Button className="mt-5.5" onClick={() => void make()}>Crear</Button>
            <Button className="mt-5.5" variant="ghost" onClick={stopMaking}>Cancelar</Button>
          </div>
        )}
        <div
          ref={box}
          role="group"
          data-rows
          tabIndex={rows.length ? -1 : 0}
          aria-label={`Contenido de ${here}`}
          onKeyDown={onListKey}
          className={clsx("overflow-y-auto rounded-sm border border-border-input bg-bg p-1 outline-none focus-visible:border-focus", choose ? "h-64" : "h-44")}
        >
          {opened?.error && <p role="alert" className="p-2 text-sm text-danger">{opened.error}</p>}
          {opened?.contents && rows.length === 0 && <p className="p-2 text-sm text-text-muted">{choose?.empty ?? "La carpeta está vacía."}</p>}
          {rows.slice(0, MAX_ROWS).map((r, i) => {
            const path = join(dir, r.name);
            const name = r.dir ? label(path, r.name) : r.name;
            const on = !r.dir && !!choose?.selected.includes(r.name);
            return (
              <button
                key={(r.dir ? "d:" : "f:") + r.name}
                type="button"
                data-roving
                data-name={r.name}
                tabIndex={i === 0 ? 0 : -1}
                aria-label={`${r.dir ? "Carpeta" : "Archivo"} ${name}`}
                aria-pressed={choose && !r.dir ? on : undefined}
                title={onFile && !r.dir ? "Usar este nombre" : undefined}
                onClick={(e) => {
                  const again = e.detail > 1;
                  if (again && pressed.current !== path) return;
                  pressed.current = path;
                  if (r.dir) {
                    if (again) return;
                    follow.current = "";
                    void go(path);
                  } else if (onFile) onFile(r.name);
                  else if (again) choose.onOpen(r.name);
                  // Con la barra espaciadora (sin clic) se añade o se quita.
                  else choose.onPick(r.name, e.shiftKey ? "range" : e.metaKey || e.detail === 0 ? "toggle" : "only");
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || r.dir || !choose) return;
                  e.preventDefault();
                  choose.onOpen(r.name);
                }}
                className={clsx(
                  "flex h-6 w-full items-center gap-2 rounded-xs px-2 text-left text-base",
                  on ? "bg-surface-selected" : "hover:bg-surface-hover",
                  onFile && !r.dir && "text-text-muted",
                )}
              >
                {r.dir ? <Folder size={14} className="shrink-0" aria-hidden /> : <File size={14} className="shrink-0" aria-hidden />}
                <span className="truncate">{name}</span>
              </button>
            );
          })}
          {rows.length > MAX_ROWS && <p className="p-2 text-sm text-text-muted">Y {rows.length - MAX_ROWS} más.</p>}
        </div>
      </div>
    </div>
  );
}
