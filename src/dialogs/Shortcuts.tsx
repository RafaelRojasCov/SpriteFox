/** Atajos de teclado (S28): verlos, buscarlos y cambiarlos. */
import { useEffect, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { clsx } from "clsx";
import { Button, IconButton } from "../ui/button";
import { TextField } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { commands, keysOf, recording, shortcut, type Command } from "../commands/registry";
import { prettyKeys, reservedFor, sameKeys, specOf } from "../commands/keys";
import { search } from "../commands/search";
import { useApp, type Keymap } from "../state/store";

/** Segundos atajos de otro comando: se cambian con él. */
const extra = (c: Command) => /(Menu|Ctrl|Y|Del)$/.test(c.id);
/** Los pone el sistema, o son un gesto que siempre hace lo mismo. */
const fixed = (c: Command) => /^(edit\.(cut|copy|paste|cancel|nudge\w+)|app\.quit)$/.test(c.id);

const setKeymap = (keymap: Keymap) => useApp.setState({ keymap });

interface Clash { id: string; spec: string; with: Command }

export function ShortcutsDialog() {
  const keymap = useApp((s) => s.keymap);
  const [q, setQ] = useState("");
  const [listening, setListening] = useState<string | null>(null);
  const [clash, setClash] = useState<Clash | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  /** Los que había antes de restablecerlos, por si fue sin querer. */
  const [before, setBefore] = useState<Keymap | null>(null);
  const [news, setNews] = useState("");
  const clashButton = useRef<HTMLButtonElement>(null);

  const all = commands.filter((c) => !extra(c));
  const query = q.trim().toLowerCase();
  // También por el atajo: «⌘j».
  const byKeys = query ? all.filter((c) => shortcut(c.id).toLowerCase() === query) : [];
  const list = byKeys.length ? byKeys : search(all, q);
  const groups = [...new Set(list.map((c) => c.group))];
  const changed = Object.keys(keymap).length;

  /** El foco, de vuelta al atajo: el botón que se pulsó ya no está. */
  const focusOn = (id: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-command="${id}"]`)?.focus());

  /** Pone el atajo («» lo quita) y se lo quita a quien lo tuviera. */
  const apply = (c: Command, spec: string) => {
    const next = { ...keymap };
    for (const o of commands) if (o.id !== c.id && sameKeys(keysOf(o), spec)) next[o.id] = "";
    if (sameKeys(spec, c.keys ?? "") || spec === (c.keys ?? "")) delete next[c.id];
    else next[c.id] = spec;
    setKeymap(next);
    setClash(null);
    setProblem(null);
    setBefore(null);
    focusOn(c.id);
    setNews(spec ? `${c.label}: ${prettyKeys(spec)}` : `${c.label}: sin atajo`);
  };
  const assign = (c: Command, spec: string) => {
    setClash(null);
    setProblem(null);
    const used = reservedFor(spec);
    if (used) return setProblem({ id: c.id, text: `${prettyKeys(spec)} no se puede usar: ${used}.` });
    const other = spec ? commands.find((o) => o.id !== c.id && sameKeys(keysOf(o), spec)) : undefined;
    if (other && fixed(other)) return setProblem({ id: c.id, text: `${prettyKeys(spec)} es fijo: «${other.label}».` });
    if (other) return setClash({ id: c.id, spec, with: other });
    apply(c, spec);
  };

  const onSpec = useRef<(spec: string) => void>(() => {});
  onSpec.current = (spec) => {
    const c = commands.find((x) => x.id === listening);
    setListening(null);
    if (c) assign(c, spec);
  };
  useEffect(() => {
    if (!listening) return;
    recording.on = true;
    const key = (e: KeyboardEvent) => {
      // Tab sigue sirviendo para salir de aquí.
      if (e.key === "Tab") return setListening(null);
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.key === "Escape") return setListening(null);
      const spec = specOf(e);
      if (spec) onSpec.current(spec);
    };
    const stop = () => setListening(null);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", stop);
    return () => {
      recording.on = false;
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", stop);
    };
  }, [listening]);
  useEffect(() => {
    if (clash) clashButton.current?.focus();
  }, [clash]);

  const keyButton = (c: Command) => {
    const on = listening === c.id;
    const spec = keysOf(c);
    return (
      <button
        type="button"
        data-command={c.id}
        aria-label={on ? `Pulsa el atajo nuevo para ${c.label}. Esc cancela` : `${c.label}: ${spec ? prettyKeys(spec) : "sin atajo"}. Cambiar`}
        onClick={() => {
          setClash(null);
          setProblem(null);
          setListening(on ? null : c.id);
        }}
        onBlur={() => on && setListening(null)}
        className={clsx(
          "h-6 min-w-20 rounded-sm border px-2 text-sm tabular-nums",
          on ? "border-focus bg-bg text-text ring-1 ring-focus" : "border-border-input bg-bg hover:bg-surface-hover",
          !on && (spec ? "text-text" : "text-text-muted"),
        )}
      >
        {on ? "Pulsa las teclas…" : spec ? prettyKeys(spec) : "Sin atajo"}
      </button>
    );
  };

  const row = (c: Command) => {
    const spec = keysOf(c);
    const own = keymap[c.id] !== undefined;
    return (
      <li key={c.id}>
        <div className="group flex h-7 items-center gap-1 text-sm">
          <span className="min-w-0 flex-1 truncate" title={c.label}>{c.label}</span>
          {fixed(c) ? (
            <span className="pr-13 text-text-muted" title="Este atajo no se puede cambiar">{prettyKeys(spec)}</span>
          ) : (
            <>
              {own && (
                <IconButton
                  label={`Volver a ${c.keys ? prettyKeys(c.keys) : "no tener atajo"} en ${c.label}`}
                  tooltipSide="left"
                  onClick={() => assign(c, c.keys ?? "")}
                >
                  <RotateCcw size={13} />
                </IconButton>
              )}
              {keyButton(c)}
              {spec ? (
                <IconButton
                  label={`Quitar el atajo de ${c.label}`}
                  tooltipSide="left"
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={() => apply(c, "")}
                >
                  <X size={13} />
                </IconButton>
              ) : <span className="size-6" />}
            </>
          )}
        </div>
        {clash?.id === c.id && (
          <div role="alert" className="mb-1.5 flex items-center justify-between gap-3 rounded-sm bg-surface-hover px-2 py-1.5 text-sm">
            <span>{prettyKeys(clash.spec)} ya es de «{clash.with.label}», que se quedaría sin atajo.</span>
            <span className="flex shrink-0 gap-1.5">
              <Button size="sm" variant="ghost" onClick={() => { setClash(null); focusOn(c.id); }}>Cancelar</Button>
              <Button ref={clashButton} size="sm" onClick={() => apply(c, clash.spec)}>Usarlo aquí</Button>
            </span>
          </div>
        )}
        {problem?.id === c.id && <p role="alert" className="mb-1.5 text-sm text-danger">{problem.text}</p>}
      </li>
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && useApp.setState({ dialog: null })}
      title="Atajos de teclado"
      size="md"
      actions={<>
        {before
          ? <Button variant="ghost" className="mr-auto" onClick={() => { setKeymap(before); setBefore(null); }}>Deshacer</Button>
          : <Button variant="ghost" className="mr-auto" disabled={!changed} onClick={() => { setBefore(keymap); setKeymap({}); setClash(null); setProblem(null); }}>Restablecer todos</Button>}
        <DialogClose asChild><Button variant="primary">Hecho</Button></DialogClose>
      </>}
    >
      <div className="flex flex-col gap-3">
        <TextField label="Buscar" value={q} onChange={setQ} autoFocus placeholder="Un comando o un atajo: frame, ⌘J…" />
        <div role="region" aria-label="Lista de atajos" tabIndex={0} className="h-80 overflow-y-auto rounded-sm pr-1 outline-none focus-visible:ring-2 focus-visible:ring-focus">
          {groups.length === 0 && <p className="text-sm text-text-muted">Ningún comando contiene «{q}».</p>}
          {groups.map((g) => (
            <section key={g} className="mb-3">
              <h3 className="mb-1 text-sm text-text-muted">{g}</h3>
              <ul>{list.filter((c) => c.group === g).map(row)}</ul>
            </section>
          ))}
        </div>
        <p className="text-sm text-text-muted">Pulsa un atajo y luego las teclas nuevas.{changed > 0 && ` ${changed === 1 ? "Has cambiado uno" : `Has cambiado ${changed}`}.`}</p>
        <span role="status" className="sr-only">{news}</span>
      </div>
    </Dialog>
  );
}
