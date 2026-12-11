/** Ancho y alto enlazados: al cambiar uno, el otro guarda la proporción. */
import { useState } from "react";
import { Link, Unlink } from "lucide-react";
import { useApp } from "../state/store";
import { IconButton } from "../ui/button";

type Size = readonly [w: number, h: number];

/** El tamaño de proporción `ratio` cuyo lado `side` (0 = ancho, 1 = alto) mide `v`, o el mayor que quepa en `max`. */
export function fitRatio(ratio: Size, side: 0 | 1, v: number, max: number): Size {
  const k = Math.min(v / ratio[side], max / Math.max(...ratio));
  const at = (n: number) => Math.max(1, Math.round(n * k));
  return [at(ratio[0]), at(ratio[1])];
}

/**
 * Ancho y alto de un sprite nuevo. Enlazados, parten siempre de la proporción que había al
 * enlazarlos, y no de los valores ya redondeados: cambiarlos muchas veces no la deforma.
 */
export function useLinkedSize(initial: Size, max: number) {
  const linked = useApp((s) => s.linkSize);
  const [size, setSize] = useState(initial);
  const [ratio, setRatio] = useState(initial);
  const set = (side: 0 | 1) => (v: number) =>
    setSize((s) => (linked ? fitRatio(ratio, side, v, max) : side === 0 ? [v, s[1]] : [s[0], v]));
  const toggle = () => {
    setRatio(size);
    useApp.setState({ linkSize: !linked });
  };
  return { w: size[0], h: size[1], setW: set(0), setH: set(1), linked, toggle };
}

/** El botón que va entre los dos campos. */
export function LinkSizeButton({ linked, onToggle }: { linked: boolean; onToggle: () => void }) {
  return (
    <IconButton
      label="Mantener la proporción"
      description={linked ? "Al cambiar una medida, cambia también la otra." : "Cada medida cambia por su lado."}
      size="md"
      toggle
      active={linked}
      tooltipSide="top"
      onClick={onToggle}
    >
      {linked ? <Link size={15} /> : <Unlink size={15} />}
    </IconButton>
  );
}
