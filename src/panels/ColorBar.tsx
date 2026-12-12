/** Barra de color (S07): FG/BG, el selector de color siempre a la vista y la paleta del documento, que se desplaza sola. */
import { ColorPair } from "../ui/editor";
import { ColorPicker } from "../ui/color";
import { PaletteSections } from "./PaletteSections";
import { setColor, useApp, type Doc } from "../state/store";
import { activeTileset } from "../state/tiles";
import clsx from "clsx";

export function ColorBar({ doc }: { doc: Doc }) {
  const fg = useApp((s) => s.fg);
  const bg = useApp((s) => s.bg);
  const pickerMode = useApp((s) => s.pickerMode);
  const target = useApp((s) => s.colorTarget);
  return (
    // Con el panel de tileset debajo, un mínimo: el selector de color y la paleta no desaparecen.
    <aside aria-label="Color" className={clsx("flex flex-1 flex-col gap-3 overflow-y-auto border-l border-border bg-surface p-2", activeTileset(doc) ? "min-h-52" : "min-h-0")}>
      <ColorPicker
        lead={<ColorPair fg={fg} bg={bg} target={target} onTarget={(t) => useApp.setState({ colorTarget: t })} onSwap={() => useApp.setState({ fg: bg, bg: fg })} />}
        caption={target === "fg" ? "Frontal" : "Fondo"}
        anchor={target}
        value={target === "fg" ? fg : bg}
        onChange={(hex) => setColor(target, hex)}
        mode={pickerMode}
        onModeChange={(m) => useApp.setState({ pickerMode: m })}
      />
      {doc.meta.color_mode !== "rgba" && (
        <p className="text-xs text-text-muted">
          {doc.meta.color_mode === "grayscale" ? "Escala de grises: cada color se pinta con su gris." : "Indexado: se pinta el color más parecido de la paleta."}
        </p>
      )}
      <PaletteSections key={doc.id} doc={doc} />
    </aside>
  );
}
