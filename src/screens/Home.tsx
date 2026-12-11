/** Inicio (S01): crear, abrir, el ejemplo y los recientes. */
import { useEffect } from "react";
import { Button } from "../ui/button";
import { platform } from "../platform";
import { forgetRecent, openDialog, openRecent, openSample, useApp } from "../state/store";
import { useRecentThumbs } from "../state/recentThumbs";
import { fillThumbs } from "../state/fillThumbs";
import { useShortcuts } from "../commands/registry";

const checker = { background: "repeating-conic-gradient(var(--color-checker-a) 0 25%, var(--color-checker-b) 0 50%) 0 0 / 8px 8px" };

export function Home() {
  const k = useShortcuts();
  const recent = useApp((s) => s.recent);
  const recovery = useApp((s) => s.recovery);
  const thumbs = useRecentThumbs();
  useEffect(() => void fillThumbs(), []);
  return (
    <main id="doc-panel" role="tabpanel" aria-labelledby="tab-home" className="flex min-h-0 flex-1 overflow-y-auto bg-bg">
      <div className="m-auto flex w-full max-w-xl flex-col gap-8 p-8">
        <div>
          <h1 className="text-display">SpriteFox</h1>
          <p className="text-base text-text-muted">Dibuja y anima pixel art, con sub-píxeles cuando necesites detalle fino.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="lg" data-autofocus onClick={() => useApp.setState({ dialog: { kind: "new" } })}>Nuevo sprite</Button>
          <Button size="lg" onClick={() => void openDialog()}>Abrir…</Button>
          <Button size="lg" variant="ghost" onClick={openSample}>Abrir el ejemplo</Button>
        </div>
        {recovery.length > 0 && (
          <div className="flex items-center gap-3 rounded-sm bg-surface px-3 py-2 ring-1 ring-border">
            <p className="text-base">{recovery.length === 1 ? `Hay una copia sin guardar de ${recovery[0].name}.` : `Hay copias sin guardar de ${recovery.length} sprites.`}</p>
            <Button className="ml-auto" onClick={() => useApp.setState({ dialog: { kind: "recovery" } })}>Recuperar…</Button>
          </div>
        )}
        <section className="flex flex-col gap-1" aria-labelledby="recent-h">
          <h2 id="recent-h" className="text-sm text-text-muted">Recientes</h2>
          {recent.length === 0 && (
            <p className="rounded-sm border border-dashed border-border-input px-3 py-4 text-sm text-text-muted">
              {platform.native
                ? "Aún no has abierto ni guardado ningún archivo. Aparecerán aquí."
                : "En el navegador no se recuerdan archivos: usa Abrir… o la app de escritorio."}
            </p>
          )}
          {recent.map((r) =>
            r.missing ? (
              <div key={r.path} className="group flex items-center gap-3 rounded-sm px-2 py-1.5 text-text-muted">
                <span className="size-12 shrink-0 rounded-xs border border-dashed border-border-input" />
                <span className="min-w-0">
                  <span className="block truncate text-base italic">{r.name}</span>
                  <span className="block text-sm">No se encuentra el archivo</span>
                </span>
                <Button variant="ghost" size="sm" className="ml-auto text-text-muted hover:text-text" onClick={() => forgetRecent(r.path)}>Quitar de la lista</Button>
              </div>
            ) : (
              <button type="button" key={r.path} onClick={() => void openRecent(r)} className="flex items-center gap-3 rounded-sm px-2 py-1.5 text-left hover:bg-surface-hover">
                <span className="size-12 shrink-0 overflow-hidden rounded-xs" style={checker}>
                  {thumbs[r.path] && <img src={thumbs[r.path]} alt="" draggable={false} className="size-full object-contain" style={{ imageRendering: "pixelated" }} />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-base">{r.name}</span>
                  <span className="block truncate text-sm text-text-muted">{r.path}</span>
                </span>
              </button>
            ),
          )}
        </section>
        <p className="text-sm text-text-muted">
          Atajos: {[["file.new", "nuevo"], ["file.open", "abrir"], ["edit.paste", "pegar una imagen"], ["view.palette", "buscar cualquier comando"]].filter(([id]) => k(id)).map(([id, what]) => `${k(id)} ${what}`).join(", ")}.
        </p>
      </div>
    </main>
  );
}
