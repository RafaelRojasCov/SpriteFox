/** Un campo de número con decimales (el NumberField de la app redondea a enteros). */
import { useEffect, useId, useState } from "react";
import { clsx } from "clsx";
import { fmt } from "./curves";

const box = "inline-flex h-7 items-center rounded-sm border bg-bg text-base text-text";
const ok = "border-border-input hover:border-text-muted focus-within:border-focus focus-within:ring-1 focus-within:ring-focus";
const bad = "border-danger focus-within:ring-1 focus-within:ring-danger";

export function DecimalField({
  label, value, onChange, unit, min = -Infinity, max = Infinity, width = "w-20", decimals = 3, disabled, step,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  unit?: string;
  min?: number;
  max?: number;
  width?: string;
  decimals?: number;
  disabled?: boolean;
  /** Paso de ↑ y ↓. */
  step?: number;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    setDraft(null);
    setError(false);
  }, [value]);

  const commit = () => {
    if (draft === null) return;
    const v = Number(draft.trim().replace(",", "."));
    if (draft.trim() === "" || !Number.isFinite(v) || v < min || v > max) {
      setError(true);
      return;
    }
    setDraft(null);
    setError(false);
    if (v !== value) onChange(v);
  };

  return (
    <div className="inline-flex items-center gap-1.5">
      <label htmlFor={id} className="text-sm text-text-muted">{label}</label>
      <div className={clsx(box, error ? bad : ok, width, disabled && "pointer-events-none opacity-40")}>
        <input
          id={id}
          inputMode="decimal"
          disabled={disabled}
          data-dirty={draft !== null || undefined}
          aria-invalid={error || undefined}
          value={draft ?? fmt(value, decimals)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            if (e.key === "Escape" && draft !== null) { e.stopPropagation(); setDraft(null); setError(false); }
            if (step && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
              e.preventDefault();
              const v = Math.min(max, Math.max(min, value + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1)));
              setDraft(null);
              onChange(Math.round(v * 1e6) / 1e6);
            }
          }}
          className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-right tabular-nums outline-none"
        />
        {unit && <span className="pr-1.5 text-sm text-text-muted">{unit}</span>}
      </div>
    </div>
  );
}

/** Un campo de texto de una línea que guarda al salir o con Intro. */
export function TextInput({ label, value, onChange, width = "w-44" }: { label: string; value: string; onChange: (v: string) => void; width?: string }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft.trim() && draft !== value) onChange(draft);
  };
  return (
    <div className="inline-flex items-center gap-1.5">
      <label htmlFor={id} className="text-sm text-text-muted">{label}</label>
      <div className={clsx(box, ok, width)}>
        <input
          id={id}
          value={draft ?? value}
          maxLength={128}
          data-dirty={draft !== null || undefined}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            if (e.key === "Escape" && draft !== null) { e.stopPropagation(); setDraft(null); }
          }}
          className="h-full min-w-0 flex-1 bg-transparent px-2 outline-none"
        />
      </div>
    </div>
  );
}
