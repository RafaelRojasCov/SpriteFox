import { useState } from "react";
import type { Place } from "../state/reference";
import { NumberField } from "../ui/controls";

/** Dónde está una imagen de referencia y cuánto mide, en píxeles. Al cambiar un lado, el otro guarda la proporción. */
export function ReferenceFields({ place, sub, locked, note, onChange, onValidityChange }: {
  place: Place;
  sub: number;
  locked: boolean;
  note: string;
  onChange: (p: Place) => void;
  onValidityChange: (ok: boolean) => void;
}) {
  const [bad, setBad] = useState<string[]>([]);
  const [x, y, w, h] = place;
  const ok = (id: string) => (valid: boolean) => {
    const next = valid ? bad.filter((b) => b !== id) : [...bad, id];
    setBad(next);
    onValidityChange(!next.length);
  };
  const px = (v: number) => Math.round((v / sub) * 10) / 10;
  const far = Math.floor(16000 / sub);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[auto_auto] justify-between justify-items-end gap-3">
        <NumberField label="X" value={px(x)} min={-far} max={far} unit="px" disabled={locked} onChange={(v) => onChange([v * sub, y, w, h])} onValidityChange={ok("x")} />
        <NumberField label="Y" value={px(y)} min={-far} max={far} unit="px" disabled={locked} onChange={(v) => onChange([x, v * sub, w, h])} onValidityChange={ok("y")} />
        <NumberField label="Ancho" value={px(w)} min={1} max={far} unit="px" disabled={locked} onChange={(v) => onChange([x, y, v * sub, (v * sub * h) / w])} onValidityChange={ok("w")} />
        <NumberField label="Alto" value={px(h)} min={1} max={far} unit="px" disabled={locked} onChange={(v) => onChange([x, y, (v * sub * w) / h, v * sub])} onValidityChange={ok("h")} />
      </div>
      <p className="text-sm text-text-muted">{locked ? "La capa está bloqueada: desbloquéala para colocarla. " : ""}{note}</p>
    </div>
  );
}
