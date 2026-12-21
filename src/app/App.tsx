/** La ventana (S03): barra de título con pestañas, Inicio o el editor, diálogos y avisos. */
import { useEffect, useLayoutEffect } from "react";
import { Tooltip } from "radix-ui";
import { House } from "lucide-react";
import { clsx } from "clsx";
import { DocumentTab } from "../ui/editor";
import { Toast, ToastProvider, ToastViewport } from "../ui/overlays";
import { roving } from "../ui/roving";
import { commands, execute, installKeyboard } from "../commands/registry";
import { pans } from "../state/view";
import { platform } from "../platform";
import { closeDoc, useApp, useDoc, type Doc } from "../state/store";
import { ToolBar } from "../panels/ToolBar";
import { ContextBar } from "../panels/ContextBar";
import { BonesPanel } from "../panels/BonesPanel";
import { CanvasView } from "../panels/CanvasView";
import { Preview } from "../panels/Preview";
import { SilhouetteBar } from "../panels/Silhouette";
import { NormalsBar, NormalsPanel } from "../panels/NormalsPanel";
import { mapActive } from "../state/normals";
import { ColorBar } from "../panels/ColorBar";
import { Playback } from "../panels/Playback";
import { SidePanel } from "../panels/SidePanel";
import { LightPanel } from "../panels/LightPanel";
import { TilesetPanel } from "../panels/TilesetPanel";
import { Timeline } from "../panels/Timeline";
import { StatusBar } from "../panels/StatusBar";
import { Home } from "../screens/Home";
import { DialogHost } from "../dialogs/Dialogs";
import { AiHost } from "../ai/AiHost";
import { devHook as aiDevHook } from "../ai/dev";
import { OpenDialog } from "../dialogs/OpenDialog";
import { SaveDialog } from "../dialogs/SaveDialog";
import { CommandPalette } from "./CommandPalette";
import { Guide } from "./Guide";
import { Workspace as Pixel3D } from "../pixel3d/Workspace";
import { Engine } from "../engine/engine";
import { claudeCall, installClaudeBridge } from "../state/claude";
import { backupDocs, installRecovery, recoveryIdle } from "../state/recovery";
import { installPen, penSample } from "../state/pen";

function TitleBar() {
  const docs = useApp((s) => s.docs);
  const activeId = useApp((s) => s.activeId);
  return (
    <div data-tauri-drag-region className={clsx("relative flex h-9.5 shrink-0 items-end gap-1 bg-bg", platform.native ? "pl-20" : "pl-2")}>
      <div role="tablist" aria-label="Documentos" className="flex min-w-0 items-end gap-1 overflow-x-auto" onKeyDown={(e) => roving(e, "horizontal")}>
        <div
          role="tab"
          id="tab-home"
          data-roving
          aria-selected={activeId === null}
          aria-controls="doc-panel"
          aria-label="Inicio"
          title="Inicio"
          tabIndex={activeId === null ? 0 : -1}
          onClick={() => useApp.setState({ activeId: null, playing: false })}
          onFocus={() => useApp.setState({ activeId: null, playing: false })}
          className={clsx(
            "flex h-7 w-9 shrink-0 cursor-default items-center justify-center rounded-t-sm focus-visible:-outline-offset-2",
            activeId === null ? "step-corner bg-surface text-text" : "text-text-muted hover:bg-surface/50 hover:text-text",
          )}
        >
          <House size={14} />
        </div>
        {docs.map((d) => (
          <DocumentTab
            key={d.id}
            id={`tab-${d.id}`}
            panelId="doc-panel"
            name={d.name}
            active={d.id === activeId}
            dirty={d.meta.dirty}
            onSelect={() => d.id !== activeId && useApp.setState({ activeId: d.id, playing: false })}
            onClose={() => closeDoc(d.id)}
          />
        ))}
      </div>
    </div>
  );
}

function Editor({ doc }: { doc: Doc }) {
  const preview = useApp((s) => (s.preview.open ? (s.preview.docked ? "docked" : "floating") : null));
  return (
    <div id="doc-panel" role="tabpanel" aria-labelledby={`tab-${doc.id}`} className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
        <ToolBar />
        <div className="flex min-w-0 flex-1 flex-col">
          <ContextBar doc={doc} />
          <div className="relative flex min-h-0 flex-1 flex-col">
            <CanvasView doc={doc} />
            <SilhouetteBar />
            <NormalsBar doc={doc} />
            {preview === "floating" && <Preview doc={doc} />}
          </div>
          <Playback doc={doc} />
        </div>
        <SidePanel>
          {mapActive(doc) ? <NormalsPanel doc={doc} /> : <ColorBar doc={doc} />}
          <TilesetPanel doc={doc} />
          <LightPanel doc={doc} />
          <BonesPanel doc={doc} />
          {preview === "docked" && <Preview doc={doc} />}
        </SidePanel>
      </div>
      <Timeline doc={doc} />
      <StatusBar doc={doc} />
      <Guide />
    </div>
  );
}

function AppToast() {
  const t = useApp((s) => s.toast);
  if (!t) return null;
  return <Toast key={t.id} open onOpenChange={(o) => !o && useApp.setState({ toast: null })} kind={t.kind} title={t.title} action={t.action} />;
}

/* En desarrollo, el estado queda a mano para depurar y para los tests de flujo. */
if (import.meta.env.DEV) Object.assign(window, { __spritefox: { useApp, Engine, pans, execute, commands, claude: claudeCall, penSample, backup: () => { backupDocs(true); return recoveryIdle(); }, ai: aiDevHook } });

export function App() {
  const doc = useDoc();
  const theme = useApp((s) => s.theme);
  const uiScale = useApp((s) => s.uiScale);

  // Antes de que se vea nada: si no, un atajo muy rápido se pierde.
  useLayoutEffect(() => installKeyboard(), []);
  useEffect(() => void installClaudeBridge(), []);
  useEffect(() => installRecovery(), []);
  useEffect(() => installPen(), []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => platform.setScale(uiScale), [uiScale]);
  useEffect(() => {
    platform.setTitle(doc ? `${doc.name}${doc.meta.dirty ? " (editado)" : ""} — SpriteFox` : "SpriteFox");
  }, [doc?.name, doc?.meta.dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const state: Record<string, boolean> = {};
    for (const c of commands) if (c.native && c.enabled) state[c.id] = c.enabled();
    state["edit.undo"] = !!doc?.meta.undo_label;
    state["edit.redo"] = !!doc?.meta.redo_label;
    platform.setMenuState(state);
  }, [doc?.id, doc?.meta.revision]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Tooltip.Provider delayDuration={500} skipDelayDuration={300}>
      <ToastProvider swipeDirection="right" label="Aviso">
        <div className="flex h-screen min-w-[960px] flex-col overflow-hidden bg-bg text-text">
          <TitleBar />
          {doc ? <Editor key={doc.id} doc={doc} /> : <Home />}
        </div>
        <Pixel3D />
        <DialogHost />
        <AiHost />
        <SaveDialog />
        <OpenDialog />
        <CommandPalette />
        <AppToast />
        <ToastViewport />
      </ToastProvider>
    </Tooltip.Provider>
  );
}
