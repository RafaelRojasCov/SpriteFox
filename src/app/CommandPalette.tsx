/** Paleta de comandos (S32): busca cualquier cosa, la hace y dice dónde está. */
import { useEffect, useMemo, useRef, useState } from "react";
import { AiBadge } from "../ui/aiBadge";
import { Dialog } from "../ui/overlays";
import { commands, execute, shortcut, type Command } from "../commands/registry";
import { search, whereIs } from "../commands/search";
import { platform } from "../platform";
import { useApp } from "../state/store";

export function CommandPalette() {
  const open = useApp((s) => s.palette);
  if (!open) return null;
  return <Palette />;
}

/** Qué falta para poder usar un comando desactivado. */
const missing = (c: Command) => (c.needs && !c.enabled?.() ? c.needs.charAt(0).toUpperCase() + c.needs.slice(1) : undefined);

function Palette() {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const ul = useRef<HTMLUListElement>(null);
  const byKey = useRef(false);
  const list = useMemo(() => search(commands, q), [q]);
  const close = () => useApp.setState({ palette: false });
  const runAt = (i: number) => {
    const c = list[i];
    if (!c) return;
    close();
    setTimeout(() => execute(c.id), 0);
  };
  const step = (to: number) => {
    byKey.current = true;
    setSel(Math.max(0, Math.min(list.length - 1, to)));
  };
  useEffect(() => {
    if (byKey.current) ul.current?.children[sel]?.scrollIntoView({ block: "nearest" });
    byKey.current = false;
  }, [sel]);
  return (
    <Dialog open onOpenChange={(o) => !o && close()} title="Comandos" size="md" actions={null}>
      <input
        autoFocus
        data-autofocus
        role="combobox"
        aria-expanded
        aria-controls="cmd-list"
        aria-activedescendant={list[sel] ? `cmd-${list[sel].id}` : undefined}
        aria-label="Buscar un comando"
        placeholder="Qué quieres hacer: exportar, máscara, merge…"
        value={q}
        onChange={(e) => { setQ(e.target.value); setSel(0); ul.current?.scrollTo(0, 0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); step(sel + 1); }
          if (e.key === "ArrowUp") { e.preventDefault(); step(sel - 1); }
          if (e.key === "Enter") { e.preventDefault(); runAt(sel); }
        }}
        className="h-8 w-full rounded-sm border border-border-input bg-bg px-2 text-base text-text outline-none focus-visible:border-focus focus-visible:ring-1 focus-visible:ring-focus"
      />
      <ul ref={ul} id="cmd-list" role="listbox" aria-label="Comandos" className="mt-2 max-h-80 overflow-y-auto">
        {list.length === 0 && <li className="px-2 py-3 text-sm text-text-muted">Ningún comando responde a «{q}». Prueba con otra palabra, en español o en inglés.</li>}
        {list.map((c, i) => (
          <li
            key={c.id}
            id={`cmd-${c.id}`}
            role="option"
            aria-selected={i === sel}
            aria-disabled={missing(c) ? true : undefined}
            onPointerMove={() => setSel(i)}
            onClick={() => runAt(i)}
            className={`flex cursor-default items-center justify-between gap-4 rounded-xs px-2 py-1 ${i === sel ? "bg-surface-hover" : ""}`}
          >
            <span className="min-w-0">
              <span className={`block truncate text-base ${missing(c) ? "text-text-muted" : ""}`}>{c.label}</span>
              <span className="block truncate text-xs text-text-muted">{missing(c) ?? whereIs(c, platform.native)}</span>
            </span>
            {c.ai && <AiBadge className="ml-auto" />}
            {shortcut(c.id) && <kbd className="shrink-0 font-sans text-sm text-text-muted">{shortcut(c.id)}</kbd>}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
