/** Abrir, en la app: qué archivo o archivos del Mac. En el navegador los pide él. */
import { useEffect, useRef, useState } from "react";
import { plain } from "../commands/search";
import { isSprite, OPEN_KINDS, type OpenKind } from "../platform";
import { join } from "../platform/folders";
import { useOpenRequest, type OpenRequest } from "../state/openRequest";
import { Button } from "../ui/button";
import { Select, TextField } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { FolderBrowser, rememberFolder, useFolder } from "./FolderBrowser";

export function OpenDialog() {
  const request = useOpenRequest((s) => s.request);
  return request && <OpenForm request={request} />;
}

/** Con qué título se pide cada cosa: una o varias. */
const titles: Record<OpenKind, [one: string, several: string]> = {
  sprite: ["Elegir un sprite", "Abrir"],
  image: ["Elegir una imagen", "Elegir imágenes"],
  palette: ["Elegir una paleta", "Elegir paletas"],
  model3d: ["Elegir un modelo 3D", "Elegir modelos 3D"],
};

const fits = (kind: OpenKind, name: string) =>
  kind === "sprite" ? isSprite(name) : OPEN_KINDS[kind].extensions.some((e) => name.toLowerCase().endsWith(`.${e}`));

function OpenForm({ request }: { request: OpenRequest }) {
  const { kind, multiple } = request;
  const folder = useFolder();
  const [filter, setFilter] = useState<"fits" | "all">("fits");
  /* Lo buscado y lo elegido son de una carpeta: en otra, se empieza de nuevo. */
  const [search, setSearch] = useState({ dir: "", text: "" });
  const [picked, setPicked] = useState<{ dir: string; names: string[] }>({ dir: "", names: [] });
  /** Desde dónde se elige con ⇧ + clic. */
  const from = useRef<string | null>(null);
  const answered = useRef(false);

  const dir = folder.opened?.contents ? folder.opened.dir : null;
  const text = dir !== null && search.dir === dir ? search.text : "";
  const query = plain(text.trim());
  const found = (name: string) => plain(name).includes(query);
  const inside = folder.opened?.contents;
  const files = (inside?.files ?? []).filter((n) => (filter === "all" || fits(kind, n)) && found(n));
  const folders = (inside?.folders ?? []).filter(found);
  const selected = picked.dir === dir ? files.filter((n) => picked.names.includes(n)) : [];
  const pick = (names: string[]) => dir !== null && setPicked({ dir, names });

  useEffect(() => {
    from.current = null;
  }, [dir]);

  const answer = (paths: string[]) => {
    if (answered.current) return;
    answered.current = true;
    request.answer(paths);
  };
  const open = (names: string[]) => {
    if (dir === null || !names.length) return;
    rememberFolder(dir);
    answer(names.map((n) => join(dir, n)));
  };

  const onPick = (name: string, how: "only" | "toggle" | "range") => {
    const start = from.current === null ? -1 : files.indexOf(from.current);
    if (multiple && how === "range" && start >= 0) {
      const end = files.indexOf(name);
      return pick(files.slice(Math.min(start, end), Math.max(start, end) + 1));
    }
    from.current = name;
    if (multiple && how === "toggle") pick(selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name]);
    else pick([name]);
  };

  const empty = query ? "Aquí no hay nada con ese nombre."
    : inside?.files.length ? "Aquí no hay archivos de este tipo."
    : "La carpeta está vacía.";

  return (
    <Dialog
      open
      over
      keepOpen
      onOpenChange={(o) => { if (!o) answer([]); }}
      title={titles[kind][multiple ? 1 : 0]}
      size="lg"
      onSubmit={() => open(selected)}
      actions={<>
        <p className="mr-auto self-center text-sm text-text-muted" aria-live="polite">
          {selected.length > 1 ? `${selected.length} archivos elegidos` : selected[0] ?? ""}
        </p>
        <DialogClose asChild><Button>Cancelar</Button></DialogClose>
        <Button type="submit" variant="primary" disabled={!selected.length}>Abrir</Button>
      </>}
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-end gap-4">
          <div className="min-w-0 flex-1">
            <TextField
              label="Buscar en esta carpeta"
              value={text}
              onChange={(t) => dir !== null && setSearch({ dir, text: t })}
              autoFocus
              dirty={!!text}
              onKeyDown={(e) => {
                // Intro abre lo elegido o, si solo queda uno, ese; Esc borra lo buscado.
                if (e.key === "Enter") {
                  e.preventDefault();
                  open(selected.length ? selected : query && files.length === 1 ? files : []);
                }
                if (e.key === "Escape" && text && dir !== null) setSearch({ dir, text: "" });
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  e.currentTarget.closest("[role=dialog]")?.querySelector<HTMLElement>("[data-rows] [data-roving]")?.focus({ focusVisible: true } as FocusOptions);
                }
              }}
            />
          </div>
          <Select
            label="Mostrar"
            width="w-44"
            value={filter}
            onChange={(v) => setFilter(v as typeof filter)}
            options={[
              { value: "fits", label: OPEN_KINDS[kind].name },
              { value: "all", label: "Todos los archivos" },
            ]}
          />
        </div>
        <FolderBrowser
          folder={folder}
          choose={{
            folders, files, selected, empty, multiple, onPick,
            onOpen: (name) => open(selected.includes(name) ? selected : [name]),
            onAll: () => multiple && pick(files),
          }}
        />
      </div>
    </Dialog>
  );
}
