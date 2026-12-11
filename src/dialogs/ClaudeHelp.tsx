/** Ayuda › Usar SpriteFox con Claude (MCP): qué es, cómo se conecta y qué herramientas tiene. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, ChevronRight, Copy } from "lucide-react";
import { Tabs } from "radix-ui";
import { clsx } from "clsx";
import { Button, IconButton } from "../ui/button";
import { Segmented, TextField } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { Engine } from "../engine/engine";
import { useShortcuts } from "../commands/registry";
import { plain } from "../commands/search";
import { claudeCommands, claudeSetup } from "../state/claude";
import { useApp } from "../state/store";
import { CANNOT, describeTools, type ParamInfo, type ToolInfo } from "./claudeTools";
import { CopyBlock } from "./CopyBlock";
import { TROUBLES } from "./claudeTroubles";

type Mode = "live" | "files";
const MODE: Record<Mode, string> = { live: "Con SpriteFox abierto", files: "Con archivos" };
const TABS = [["what", "Qué es"], ["connect", "Conectar"], ["ask", "Qué pedirle"], ["tools", "Herramientas"], ["trouble", "Si no funciona"]] as const;

/* ───────────── Piezas ───────────── */

const Title = ({ children }: { children: ReactNode }) => <h3 className="mb-1 text-base font-semibold">{children}</h3>;
const P = ({ children }: { children: ReactNode }) => <p className="text-base text-text-muted">{children}</p>;
const Code = ({ children }: { children: ReactNode }) => <code className="rounded-xs bg-bg px-1 font-mono text-sm break-all text-text">{children}</code>;
const Steps = ({ children }: { children: ReactNode }) => <ol className="flex list-decimal flex-col gap-2 pl-5 text-base text-text-muted marker:text-text-muted">{children}</ol>;
const Pill = ({ strong, children }: { strong?: boolean; children: ReactNode }) => (
  <span className={clsx("shrink-0 rounded-xs border px-1.5 text-xs", strong ? "border-border-input text-text" : "border-border text-text-muted")}>{children}</span>
);

/** El mismo ajuste que en Ajustes: lo que se elija aquí vale allí. */
function ModeSwitch() {
  const mode = useApp((s) => s.claudeMode);
  return (
    <div>
      <Segmented
        label="Cómo se conecta Claude"
        value={mode}
        onChange={(v) => useApp.setState({ claudeMode: v })}
        items={[{ value: "live", label: MODE.live }, { value: "files", label: MODE.files }]}
      />
    </div>
  );
}

/* ───────────── Qué es ───────────── */

function What() {
  const k = useShortcuts();
  const undo = k("edit.undo") || "Edición › Deshacer";
  const rows: [string, string, string][] = [
    ["¿SpriteFox abierto?", "Sí, con un sprite en pantalla", "No hace falta"],
    ["Dónde trabaja", "En la pestaña que tengas delante", "En el archivo .spritefox que le digas"],
    ["Cómo lo ves", "Cada cambio, al momento", "Al abrir el archivo en SpriteFox"],
    ["Si no te gusta", `Se deshace con ${undo}`, "No se deshace: haz antes una copia"],
    ["Guardar", "Cuando lo guardes tú o se lo pidas", "Solo, después de cada cambio"],
    ["Va mejor para", "Dibujar mano a mano, mirando y corrigiendo", "Preparar o retocar muchos archivos"],
  ];
  return (
    <>
      <section>
        <Title>Claude puede dibujar contigo</Title>
        <P>Le pides las cosas con tus palabras («ponle sombra a la moneda») y Claude las hace en tu sprite, con las herramientas de SpriteFox. Para eso se conectan los dos programas una sola vez. La conexión se llama MCP, y las instrucciones están en la pestaña Conectar.</P>
        <p className="mt-2 text-base text-text-muted">Hace falta tener Claude Code o Claude Desktop en este Mac.</p>
      </section>
      <section>
        <Title>Dos formas de conectarlo</Title>
        <table className="w-full table-fixed border-collapse text-left text-base">
          <caption className="sr-only">En qué se diferencian los dos modos</caption>
          <thead>
            <tr className="border-b border-border">
              <td className="w-34" />
              <th scope="col" className="py-1.5 pr-3 font-medium">{MODE.live}</th>
              <th scope="col" className="py-1.5 font-medium">{MODE.files}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([what, live, files]) => (
              <tr key={what} className="border-b border-border align-top last:border-0">
                <th scope="row" className="py-1.5 pr-3 font-normal text-text-muted">{what}</th>
                <td className="py-1.5 pr-3">{live}</td>
                <td className="py-1.5">{files}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-base text-text-muted">Si dudas, empieza con SpriteFox abierto. Puedes conectar los dos a la vez, porque tienen nombres distintos.</p>
      </section>
      <section>
        <Title>Qué ve Claude</Title>
        <P>La conexión entre Claude y SpriteFox no sale de este Mac. Pero lo que Claude lee de tus sprites le llega, igual que lo que le escribes. Con SpriteFox abierto, puedes cortarla cuando quieras con el interruptor de Ajustes.</P>
      </section>
    </>
  );
}

/* ───────────── Conectar ───────────── */

function Connect() {
  const mode = useApp((s) => s.claudeMode);
  const [exe, setExe] = useState("");
  useEffect(() => void claudeSetup().then((s) => setExe(s.exe)), []);
  const files = mode === "files";
  const cmds = claudeCommands(exe || "spritefox", files);
  const name = files ? "spritefox-archivos" : "spritefox";
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <ModeSwitch />
        <P>{files ? "Claude abre y guarda los archivos por su cuenta, sin abrir SpriteFox." : "Claude dibuja en la pestaña que tengas delante."} Conecta el programa que uses: solo hay que hacerlo una vez.</P>
      </div>
      <section>
        <Title>Con Claude Code</Title>
        <Steps>
          <li>Abre la app Terminal y entra en la carpeta en la que usas Claude Code.</li>
          <li>Pega esto y pulsa Intro:<div className="mt-1"><CopyBlock label="Claude Code (en la terminal)" value={cmds.code} /></div></li>
          <li>Abre Claude Code en esa carpeta y escribe <Code>/mcp</Code>: en la lista tiene que salir <Code>{name}</Code>.</li>
        </Steps>
        <p className="mt-2 text-sm text-text-muted">Así queda conectado solo en esa carpeta. Para tenerlo en todas, escribe <Code>--scope user</Code> justo después de <Code>add</Code>.</p>
      </section>
      <section>
        <Title>Con Claude Desktop</Title>
        <Steps>
          <li>En los ajustes de Claude, entra en Desarrollador (Developer) y pulsa Editar configuración (Edit Config). Se abre la carpeta donde está <Code>claude_desktop_config.json</Code>.</li>
          <li>Ábrelo con un editor de texto y pega esto:<div className="mt-1"><CopyBlock label="Claude Desktop (claude_desktop_config.json)" value={cmds.desktop} /></div>Si el archivo ya tenía algo, no lo borres: añade solo la parte de <Code>{name}</Code> dentro de <Code>mcpServers</Code>.</li>
          <li>Guárdalo, sal de Claude del todo y vuelve a abrirlo.</li>
        </Steps>
      </section>
      <section>
        <Title>Compruébalo</Title>
        <P>{files ? "Pídele a Claude: «Crea un sprite de 16×16 en mi Escritorio, llamado prueba.spritefox»." : "Con un sprite abierto en SpriteFox, pídele a Claude: «Dime cómo es el sprite que tengo abierto»."}</P>
      </section>
    </>
  );
}

/* ───────────── Qué pedirle ───────────── */

const EXAMPLES: Record<Mode, string[]> = {
  live: [
    "Mira el sprite que tengo abierto en SpriteFox y dime qué mejorarías.",
    "Dibuja una moneda dorada de 16×16 en una capa nueva y mira cómo ha quedado.",
    "Sombrea el dibujo con los verdes de la paleta. La luz viene de arriba a la izquierda.",
    "Añade tres frames para que la antorcha parpadee, de 80 milisegundos cada uno.",
    "Guarda este frame en mi Escritorio como PNG, a ocho veces su tamaño.",
  ],
  files: [
    "Crea en mi Escritorio un sprite de 32×32 llamado cofre.spritefox y dibuja un cofre cerrado.",
    "Dime qué colores usa enemigo.spritefox y cuántos frames tiene.",
    "Guarda el primer frame de cofre, llave y puerta como PNG, a cuatro veces su tamaño.",
    "Cambia el rojo por morado en estos cinco sprites.",
  ],
};

function Example({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <li className="flex items-start gap-2 rounded-sm bg-bg py-1.5 pr-1.5 pl-2.5 text-base">
      <span className="min-w-0 flex-1 py-0.5">{text}</span>
      <IconButton label={copied ? "Copiado" : `Copiar: ${text}`} tooltipSide="left" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </IconButton>
    </li>
  );
}

function Ask() {
  const mode = useApp((s) => s.claudeMode);
  return (
    <>
      <section className="flex flex-col gap-2">
        <ModeSwitch />
        <ul className="flex flex-col gap-1.5">{EXAMPLES[mode].map((t) => <Example key={t} text={t} />)}</ul>
      </section>
      <section>
        <Title>Para que salga mejor</Title>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-base text-text-muted">
          {mode === "live"
            ? <li>Deja delante la pestaña en la que quieres que dibuje: es donde va a trabajar.</li>
            : <li>Di siempre en qué carpeta está cada archivo. Y no lo tengas abierto en SpriteFox a la vez: no verías los cambios, y al guardar los perderías.</li>}
          <li>Nombra las capas («en la capa Sombra») y pídele que dibuje en una nueva: lo tuyo no se toca.</li>
          <li>Pídele que mire cómo ha quedado y lo corrija. Suele mejorar a la segunda.</li>
        </ul>
      </section>
      <section>
        <Title>Lo que todavía no puede hacer</Title>
        <P>{CANNOT}</P>
      </section>
    </>
  );
}

/* ───────────── Herramientas ───────────── */

const modeLabel = (t: ToolInfo) => (t.mode === "both" ? "Los dos modos" : `Solo ${t.mode === "live" ? "con SpriteFox abierto" : "con archivos"}`);
const needLabel = { yes: "Obligatorio", files: "Obligatorio con archivos", no: null } as const;

function Param({ p }: { p: ParamInfo }) {
  const need = needLabel[p.required];
  return (
    <div>
      <dt className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <code className="font-mono text-sm">{p.name}</code>
        <span className="text-sm text-text-muted">{p.kind}</span>
        {need && <Pill strong>{need}</Pill>}
      </dt>
      <dd className="text-sm">{p.text}</dd>
    </div>
  );
}

function Tool({ t, open }: { t: ToolInfo; open: boolean }) {
  return (
    <details open={open} className="group rounded-sm" data-tool={t.name}>
      <summary className="flex cursor-default list-none items-center gap-2 rounded-sm px-1.5 py-1.5 hover:bg-surface-hover [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden size={14} className="shrink-0 text-text-muted group-open:rotate-90" />
        <span className="min-w-0 flex-1">
          <span className="block text-base">{t.title}</span>
          <code className="block font-mono text-sm text-text-muted">{t.name}</code>
        </span>
        <Pill strong={t.mode !== "both"}>{modeLabel(t)}</Pill>
      </summary>
      <div className="flex flex-col gap-2 pt-0.5 pr-2 pb-3 pl-7">
        <p className="text-base">{t.text}</p>
        {t.params.length > 0 ? <dl className="flex flex-col gap-2">{t.params.map((p) => <Param key={p.name} p={p} />)}</dl> : <p className="text-sm text-text-muted">No lleva parámetros.</p>}
      </div>
    </details>
  );
}

/** Todas las palabras de lo buscado, en cualquier parte de la herramienta. */
function matches(t: ToolInfo, q: string) {
  const hay = plain([t.name, t.name.replaceAll("_", " "), t.title, t.text, t.group, modeLabel(t), ...t.params.flatMap((p) => [p.name, p.text])].join(" "));
  return plain(q).split(/\s+/).every((w) => hay.includes(w));
}

function Tools() {
  const all = useMemo(() => describeTools(JSON.parse(Engine.mcp_tools(false)), JSON.parse(Engine.mcp_tools(true))), []);
  const [q, setQ] = useState("");
  const query = q.trim();
  const list = all.filter((t) => matches(t, query));
  const groups = [...new Set(list.map((t) => t.group))];
  return (
    <>
      <div className="flex shrink-0 flex-col gap-1.5 px-0.5">
        <TextField label="Buscar una herramienta" value={q} onChange={setQ} placeholder="Un nombre o lo que hace: capa, draw, guardar…" />
        <p role="status" className="text-sm text-text-muted">
          {query ? (list.length === 1 ? "1 herramienta." : `${list.length} herramientas.`) : `Son ${all.length}. No tienes que aprenderlas: Claude elige la que necesita.`}
        </p>
      </div>
      <div role="region" aria-label="Lista de herramientas" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto rounded-sm pr-1 outline-none select-text focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset">
        {groups.length === 0 && <p className="p-1.5 text-base text-text-muted">Ninguna herramienta contiene «{query}».</p>}
        {groups.map((g) => (
          <section key={g} className="mb-3">
            <h3 className="px-1.5 pb-0.5 text-sm text-text-muted">{g}</h3>
            {list.filter((t) => t.group === g).map((t) => <Tool key={t.name} t={t} open={!!query} />)}
          </section>
        ))}
      </div>
    </>
  );
}

/* ───────────── Si no funciona ───────────── */

function Trouble() {
  return (
    <dl className="flex flex-col gap-4">
      {TROUBLES.map((t) => (
        <div key={t.title}>
          <dt className="text-base font-semibold">{t.title}</dt>
          {t.says && <dd className="mt-0.5 text-sm text-text-muted">Claude dirá algo como: «{t.says}»</dd>}
          <dd className="mt-1 text-base text-text-muted">
            {t.fix}
            {t.settings && <div className="mt-1.5"><Button size="sm" onClick={() => useApp.setState({ dialog: { kind: "prefs" } })}>Abrir Ajustes</Button></div>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/* ───────────── La ventana ───────────── */

const CONTENT = { what: What, connect: Connect, ask: Ask, tools: Tools, trouble: Trouble };

export function ClaudeHelpDialog() {
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && useApp.setState({ dialog: null })}
      title="Usar SpriteFox con Claude (MCP)"
      size="lg"
      actions={<DialogClose asChild><Button variant="primary">Hecho</Button></DialogClose>}
    >
      <Tabs.Root defaultValue="what">
        <Tabs.List aria-label="Apartados de la ayuda" className="flex h-7 items-center gap-0.5 rounded-sm bg-bg p-0.5">
          {TABS.map(([id, label]) => (
            <Tabs.Trigger
              key={id}
              value={id}
              className="inline-flex h-6 flex-1 cursor-default items-center justify-center rounded-xs px-2 text-sm text-text-muted hover:text-text data-[state=active]:step-corner data-[state=active]:bg-surface-selected data-[state=active]:text-text data-[state=active]:ring-1 data-[state=active]:ring-border-input data-[state=active]:ring-inset"
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {TABS.map(([id]) => {
          const Content = CONTENT[id];
          const own = id === "tools"; // se desplaza su lista, y el buscador queda a la vista
          return (
            <Tabs.Content
              key={id}
              value={id}
              tabIndex={own ? -1 : 0}
              // La altura no cambia de una pestaña a otra.
              className={clsx(
                "mt-3 flex h-[clamp(12rem,calc(100vh-19rem),30rem)] flex-col rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset",
                own ? "gap-2" : "gap-5 overflow-y-auto p-1 pr-3 select-text [&>*]:shrink-0",
              )}
            >
              <Content />
            </Tabs.Content>
          );
        })}
      </Tabs.Root>
    </Dialog>
  );
}
