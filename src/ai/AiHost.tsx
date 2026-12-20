/** Ventanas de la IA: Ajustes › IA, el aviso previo, Generar con IA y el asistente. Se monta una vez en App. */
import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { X } from "lucide-react";
import { Button } from "../ui/button";
import { AiBadge } from "../ui/aiBadge";
import { Dialog } from "../ui/overlays";
import { Checkbox, NumberField, Select, TextField } from "../ui/controls";
import { activeDoc, say } from "../state/store";
import { transport, type ProviderInfo } from "./transport";
import { ready, refreshProviders, resolve, setModel, setPrefs, SUGGESTED, useAi } from "./store";
import { isAbort, openAiSettings } from "./index";
import { generateLayer, LIMITS } from "./generate";
import { ask, clearChat, undoAnswer, useChat } from "./assistant";

const inputCls = "h-7 w-full rounded-sm border border-border-input bg-bg px-2 text-base text-text outline-none hover:border-text-muted focus-visible:border-focus focus-visible:ring-1 focus-visible:ring-focus";

export function AiHost() {
  const dialog = useAi((s) => s.dialog);
  const chat = useAi((s) => s.chatOpen);
  return (
    <>
      {dialog === "settings" && <SettingsDialog />}
      <ConsentDialog />
      {dialog === "generate" && <GenerateDialog />}
      {chat && <ChatPanel />}
    </>
  );
}

const close = () => useAi.setState({ dialog: null });

/* ───────────── Aviso previo ───────────── */

function ConsentDialog() {
  const c = useAi((s) => s.consent);
  if (!c) return null;
  const p = c.provider;
  const answer = (ok: boolean) => { c.done(ok); };
  return (
    <Dialog
      open
      over
      keepOpen
      role="alertdialog"
      onOpenChange={(v) => !v && answer(false)}
      title={`Enviar a ${p.name}`}
      description={`Lo que pidas, y las imágenes de tu sprite si hacen falta, se envían a ${p.host}. Puede costar dinero en tu cuenta de ${p.name}.`}
      actions={<>
        <Button onClick={() => answer(false)}>Cancelar</Button>
        <Button variant="primary" data-autofocus onClick={() => answer(true)}>Entiendo, enviar</Button>
      </>}
    >
      <ul className="list-disc pl-5 text-sm text-text-muted">
        <li>Se envían solo cuando tú lo pides con un botón.</li>
        <li>Tu clave se queda en el Llavero de macOS; la ventana nunca la lee.</li>
        <li>Este aviso no vuelve a salir para {p.name}.</li>
      </ul>
    </Dialog>
  );
}

/* ───────────── Ajustes › IA ───────────── */

function statusText(p: ProviderInfo) {
  if (p.error) return p.error;
  if (!p.needs_key) return "Lista (no necesita clave)";
  return p.has_key ? "Lista: clave guardada en el Llavero" : "Sin clave";
}

/** Formulario del proveedor elegido. `picked`: la persona lo eligió en el selector, no es el que sale al abrir. */
function ProviderForm({ p, picked }: { p: ProviderInfo; picked: boolean }) {
  const prefs = useAi((s) => s.prefs);
  const chat = ready(p, "chat", prefs);
  const image = ready(p, "image", prefs);
  // Pasa a usarse al elegirlo o al terminar de configurarlo. Mirar uno a medio configurar no reemplaza al que ya funciona.
  const before = useRef(picked ? { chat: false, image: false } : { chat, image });
  useEffect(() => { if (chat && !before.current.chat) setPrefs({ textProvider: p.id }); }, [chat, p.id]);
  useEffect(() => { if (image && !before.current.image) setPrefs({ imageProvider: p.id }); }, [image, p.id]);
  const [key, setKey] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const job = useRef(0);
  const url = p.id === "custom" ? prefs.customUrl : undefined;
  const t = transport();
  const guard = async (f: () => Promise<string>) => {
    setBusy(true);
    setNote(null);
    try { setNote({ ok: true, text: await f() }); } catch (e) { setNote({ ok: false, text: String((e as Error).message ?? e) }); } finally { setBusy(false); void refreshProviders(); }
  };
  const save = () => guard(async () => {
    const k = key;
    setKey(""); // la clave sale de la memoria de la ventana en cuanto se manda a Rust
    await t.setKey(p.id, k, url);
    return "Clave guardada en el Llavero.";
  });
  const test = () => guard(async () => {
    const list = await t.models(++job.current + 1_000_000, p.id, url);
    return `Funciona. ${list.length} modelos disponibles.`;
  });
  const remove = () => guard(async () => { 
    await t.deleteKey(p.id, url);
    const now = useAi.getState().prefs;
    setPrefs({ textProvider: now.textProvider === p.id ? "" : now.textProvider, imageProvider: now.imageProvider === p.id ? "" : now.imageProvider });
    return "Clave borrada.";
  });
  const m = prefs.models[p.id] ?? {};
  const sug = SUGGESTED[p.id] ?? {};
  return (
    <section aria-label={p.name} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className={clsx("text-sm", p.error ? "text-danger" : "text-text-muted")} data-testid={`ai-status-${p.id}`}>{statusText(p)}</p>
        <span className="text-xs text-text-muted">{p.host}</span>
      </div>
      {p.id === "custom" && (
        <TextField label="Dirección (https; http solo en este equipo)" value={prefs.customUrl} placeholder="https://mi-servidor/v1" onChange={(v) => setPrefs({ customUrl: v.trim() })} />
      )}
      {p.needs_key && (
        <div className="flex flex-col gap-1">
          <label className="text-sm text-text-muted" htmlFor={`k-${p.id}`}>Clave de API de {p.name}</label>
          <input id={`k-${p.id}`} type="password" autoComplete="off" spellCheck={false} className={inputCls} value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && key && void save()} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        {p.chat && <TextField label="Modelo de texto" value={m.chat ?? ""} placeholder={sug.chat ?? "nombre del modelo"} onChange={(v) => setModel(p.id, "chat", v.trim())} />}
        {p.image && <TextField label="Modelo de imágenes" value={m.image ?? ""} placeholder={sug.image ?? "nombre del modelo"} onChange={(v) => setModel(p.id, "image", v.trim())} />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {p.needs_key && <Button size="sm" variant="primary" disabled={!key || busy} onClick={() => void save()}>Guardar clave</Button>}
        {p.id !== "kling" && <Button size="sm" disabled={busy || (p.needs_key && !p.has_key)} onClick={() => void test()}>Probar</Button>}
        {p.needs_key && <Button size="sm" variant="danger" disabled={busy || !p.has_key} onClick={() => void remove()}>Borrar clave</Button>}
      </div>
      {note && <p role="status" className={clsx("text-sm", note.ok ? "text-text-muted" : "text-danger")}>{note.text}</p>}
    </section>
  );
}

/** Qué se usaría ahora mismo para cada cosa. */
function inUse(cap: "chat" | "image") {
  const r = resolve(cap);
  return r ? `${r.provider.name} (${r.model})` : "sin configurar";
}

function SettingsDialog() {
  const providers = useAi((s) => s.providers);
  const prefs = useAi((s) => s.prefs);
  const [picked, setPicked] = useState<string | null>(null);
  const app = transport().available;
  useEffect(() => void refreshProviders(), [prefs.customUrl]);
  // Lo que sale al abrir se fija una vez: si no, el formulario cambiaría solo al guardar o borrar una clave.
  const first = useRef<string | null>(null);
  if (!first.current && providers.length) first.current = (resolve("chat") ?? resolve("image"))?.provider.id ?? providers[0].id;
  const shown = providers.find((p) => p.id === (picked ?? first.current));
  const painters = providers.filter((p) => ready(p, "image", prefs));
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && close()}
      title="Proveedores de IA"
      description="Opcional. SpriteFox no incluye ninguna IA: usa tu propia cuenta y tu clave. La clave solo la usa la app, desde el Llavero de macOS."
      size="md"
      actions={<Button variant="primary" data-autofocus onClick={close}>Cerrar</Button>}
    >
      {!app ? (
        <p className="text-base text-text-muted" data-testid="ai-needs-app">La IA necesita la app de SpriteFox para el Mac: en el navegador no se pueden guardar claves de forma segura.</p>
      ) : shown && (
        <div className="flex flex-col gap-4">
          <Select label="Proveedor" width="w-64" value={shown.id} onChange={setPicked} options={providers.map((p) => ({ value: p.id, label: ready(p, "chat", prefs) || ready(p, "image", prefs) ? `${p.name} · conectado` : p.name }))} />
          <ProviderForm key={shown.id} p={shown} picked={picked !== null} />
          <div className="flex flex-col gap-2 border-t border-border pt-3 text-sm text-text-muted">
            <p data-testid="ai-use-chat">Texto y asistente: <span className="text-text">{inUse("chat")}</span></p>
            {painters.length > 1 ? (
              <Select label="Imágenes:" width="w-56" value={resolve("image")?.provider.id ?? ""} onChange={(v) => setPrefs({ imageProvider: v })} options={painters.map((p) => ({ value: p.id, label: p.name }))} />
            ) : (
              <p data-testid="ai-use-image">Imágenes: <span className="text-text">{inUse("image")}</span></p>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

/* ───────────── Generar con IA ───────────── */

function GenerateDialog() {
  const [prompt, setPrompt] = useState("");
  const [w, setW] = useState(32);
  const [h, setH] = useState(32);
  const [colors, setColors] = useState(16);
  const [bg, setBg] = useState(true);
  const [pal, setPal] = useState(false);
  const [from, setFrom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const doc = activeDoc();
  const ready = !!resolve("image");
  const hasPalette = !!doc && doc.meta.palette.length > 0;
  useEffect(() => () => ctl.current?.abort(), []);
  const go = async () => {
    if (!ready) { openAiSettings(); return; }
    const c = new AbortController();
    ctl.current = c;
    setBusy(true);
    setErr(null);
    try {
      await generateLayer({ prompt, width: w, height: h, usePalette: pal, maxColors: colors, removeBackground: bg, fromCurrent: from, signal: c.signal });
      close();
    } catch (e) {
      if (isAbort(e)) say("Generar con IA cancelado: no se cambió nada.");
      else setErr(String((e as Error).message ?? e));
    } finally { setBusy(false); }
  };
  return (
    <Dialog
      open
      keepOpen={busy}
      onOpenChange={(v) => { if (!v) { ctl.current?.abort(); close(); } }}
      title="Generar con IA"
      description="La imagen que devuelve la IA se convierte en pixel art y entra como una capa nueva."
      onSubmit={() => !busy && prompt.trim() && void go()}
      actions={<>
        <Button onClick={() => { ctl.current?.abort(); if (!busy) close(); }}>{busy ? "Cancelar petición" : "Cancelar"}</Button>
        <Button variant="primary" loading={busy} disabled={!prompt.trim()} onClick={() => void go()}>{ready ? "Generar" : "Conectar un proveedor…"}</Button>
      </>}
    >
      <div className="flex flex-col gap-3">
        <AiBadge className="self-start" />
        {!ready && <p className="text-sm text-text-muted" data-testid="ai-not-ready">Falta un proveedor de imágenes con clave: se añade en Ajustes › IA.</p>}
        <TextField label="Qué quieres" value={prompt} onChange={setPrompt} placeholder="Una espada de fuego, vista de lado" autoFocus />
        <div className="flex flex-wrap items-end gap-3">
          <NumberField label="Ancho" value={w} onChange={setW} min={LIMITS.side[0]} max={LIMITS.side[1]} unit="px" />
          <NumberField label="Alto" value={h} onChange={setH} min={LIMITS.side[0]} max={LIMITS.side[1]} unit="px" />
          <NumberField label="Máx. colores" value={colors} onChange={setColors} min={LIMITS.colors[0]} max={LIMITS.colors[1]} disabled={pal} />
        </div>
        <Checkbox label="Quitar el fondo liso" checked={bg} onChange={setBg} />
        <Checkbox label="Usar la paleta del sprite" checked={pal} onChange={setPal} disabled={!hasPalette} />
        <Checkbox label="Partir del frame actual" checked={from} onChange={setFrom} disabled={!doc} />
        {err && <p role="alert" className="text-sm text-danger" data-testid="ai-error">{err}</p>}
      </div>
    </Dialog>
  );
}

/* ───────────── Asistente ───────────── */

function ChatPanel() {
  const { lines, busy, undoable } = useChat();
  const [text, setText] = useState("");
  const ctl = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const ready = !!resolve("chat");
  useEffect(() => end.current?.scrollIntoView?.({ block: "end" }), [lines.length]);
  useEffect(() => () => ctl.current?.abort(), []);
  const send = () => {
    const q = text.trim();
    if (!q || busy) return;
    if (!ready) { openAiSettings(); return; }
    setText("");
    ctl.current = new AbortController();
    void ask(q, ctl.current.signal);
  };
  return (
    <aside
      aria-label="Asistente de IA"
      className="fixed right-4 bottom-10 z-30 flex max-h-[60vh] w-96 flex-col gap-2 rounded-md border border-border bg-surface-raised p-3 shadow-lg"
      onKeyDown={(e) => { if (e.key === "Escape") { ctl.current?.abort(); useAi.setState({ chatOpen: false }); } }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 flex-1 items-center gap-2 text-base font-medium">Asistente <AiBadge /></h2>
        <Button size="sm" variant="ghost" disabled={busy || !lines.length} onClick={clearChat}>Vaciar</Button>
        <button type="button" aria-label="Cerrar el asistente" className="rounded-xs p-1 text-text-muted hover:bg-surface-hover focus-visible:ring-1 focus-visible:ring-focus" onClick={() => { ctl.current?.abort(); useAi.setState({ chatOpen: false }); }}><X size={14} /></button>
      </div>
      {!ready && <p className="text-sm text-text-muted" data-testid="ai-not-ready">Falta un proveedor de texto con clave: se añade en Ajustes › IA.</p>}
      <div className="min-h-12 flex-1 overflow-y-auto text-sm" role="log" aria-live="polite" data-testid="ai-log">
        {lines.map((l, i) => (
          <p key={i} className={clsx("py-0.5", l.who === "tú" && "text-text", l.who === "ia" && "text-text", l.who === "paso" && "text-text-muted", l.who === "error" && "text-danger")}>
            <span className="font-medium">{l.who === "tú" ? "Tú: " : l.who === "ia" ? "IA: " : l.who === "paso" ? "· " : ""}</span>{l.text}
          </p>
        ))}
        {!lines.length && ready && <p className="text-text-muted">Pídele cambios al sprite abierto, como «añade una capa con la sombra» o «pinta un borde oscuro». Todo lo que haga se deshace de una vez.</p>}
        <div ref={end} />
      </div>
      <input aria-label="Qué quieres que dibuje" className={inputCls} value={text} placeholder="Pídele algo al sprite abierto" disabled={busy} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} autoFocus />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={send} disabled={busy || !text.trim()}>{ready ? "Enviar" : "Conectar un proveedor…"}</Button>
        <Button size="sm" disabled={!busy} onClick={() => ctl.current?.abort()}>Cancelar</Button>
        <Button size="sm" disabled={busy || !undoable} onClick={undoAnswer}>Deshacer la respuesta</Button>
      </div>
    </aside>
  );
}
