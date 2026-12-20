import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { Checkbox as RCheckbox, Select as RSelect, Slider as RSlider, Switch as RSwitch, ToggleGroup } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import { evaluate } from "./expr";

/* Foco: borde + anillo de 1 px = 2 px de foco, también cuando el foco está en
   el <input> de dentro (focus-within). El error manda sobre hover y foco. */
const fieldBase = "rounded-sm border bg-bg text-base text-text outline-none focus-visible:outline-none";
const fieldOk =
  "border-border-input hover:border-text-muted focus-visible:border-focus focus-visible:ring-1 focus-visible:ring-focus " +
  "focus-within:border-focus focus-within:ring-1 focus-within:ring-focus";
const fieldError = "border-danger focus-within:ring-1 focus-within:ring-danger";
const field = `${fieldBase} ${fieldOk}`;

/* ───────────── NumberField ───────────── */

export interface NumberFieldProps {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  unit?: string;
  size?: "sm" | "md";
  width?: string;
  disabled?: boolean;
  hideLabel?: boolean;
  /** Avisa si el texto escrito es válido, para deshabilitar el botón principal. */
  onValidityChange?: (valid: boolean) => void;
  /** Sin avisos de error (donde no caben): lo que se pase se ajusta y lo que no se entienda se descarta. */
  clamped?: boolean;
  /** Cifras decimales que acepta y muestra (0 por defecto: enteros). */
  decimals?: number;
}

export function NumberField({
  label, value, onChange, min = -Infinity, max = Infinity, unit, size = "md",
  width = "w-16", disabled, hideLabel, onValidityChange, clamped, decimals = 0,
}: NumberFieldProps) {
  const id = useId();
  const errId = `${id}-err`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setErrorState] = useState<string | null>(null);
  const unitStep = 10 ** -decimals;
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n / unitStep) * unitStep));
  const setError = (e: string | null) => {
    setErrorState(e);
    onValidityChange?.(e === null);
  };

  // Si otro cambia el valor, el nuevo manda sobre lo que no se entendía.
  useEffect(() => {
    if (error === null) return;
    setDraft(null);
    setError(null);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Devuelve false si el valor no es válido (y entonces Enter no envía el formulario). */
  const commit = (): boolean => {
    if (draft === null) return error === null;
    const v = evaluate(draft);
    if (clamped) {
      setDraft(null);
      if (v !== null) onChange(clamp(v));
      return true;
    }
    if (v === null) {
      setError("Escribe un número o una operación, como 16*4.");
      return false;
    }
    if (v < min || v > max) {
      setError(`Usa un valor entre ${min} y ${max}.`);
      return false;
    }
    setError(null);
    setDraft(null);
    onChange(clamp(v));
    return true;
  };

  /* Arrastrar sobre la etiqueta cambia el valor, como en las apps de diseño. */
  const onLabelPointerDown = (e: React.PointerEvent) => {
    if (disabled) return;
    const startX = e.clientX;
    const start = value;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => onChange(clamp(start + Math.round((ev.clientX - startX) / 4) * unitStep));
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  return (
    <div className="inline-flex flex-col gap-1">
      <div className="inline-flex items-center gap-1.5">
        <label
          htmlFor={id}
          onPointerDown={onLabelPointerDown}
          className={clsx("text-sm text-text-muted", !disabled && "cursor-ew-resize", hideLabel && "sr-only")}
        >
          {label}
        </label>
        {/* Toda la caja enfoca el campo: el área de clic es la caja, no solo el texto. */}
        <div
          onPointerDown={(e) => {
            if (e.target !== inputRef.current) { e.preventDefault(); inputRef.current?.focus(); }
          }}
          className={clsx(
            fieldBase, error ? fieldError : fieldOk, "inline-flex cursor-text items-center", size === "sm" ? "h-6" : "h-7", width,
            disabled && "pointer-events-none opacity-40",
          )}
        >
          <input
            ref={inputRef}
            id={id}
            data-dirty={draft !== null || error !== null || undefined}
            role="spinbutton"
            inputMode="decimal"
            aria-valuemin={Number.isFinite(min) ? min : undefined}
            aria-valuemax={Number.isFinite(max) ? max : undefined}
            aria-valuenow={value}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? errId : undefined}
            disabled={disabled}
            value={draft ?? String(value)}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => commit()}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !commit()) e.preventDefault();
              if (e.key === "Escape") { setDraft(null); setError(null); }
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                const step = (e.shiftKey ? 10 : 1) * unitStep * (e.key === "ArrowUp" ? 1 : -1);
                setDraft(null);
                setError(null);
                onChange(clamp(value + step));
              }
            }}
            className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-right tabular-nums outline-none"
          />
          {unit && <span className="pr-1.5 text-sm text-text-muted">{unit}</span>}
        </div>
      </div>
      {error && (
        <p id={errId} role="alert" className="max-w-56 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/* ───────────── TextField ───────────── */

export function TextField({
  label, value, onChange, width = "w-full", maxLength, autoFocus, error, placeholder, suffix, dirty, onKeyDown,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  width?: string;
  maxLength?: number;
  autoFocus?: boolean;
  error?: string | null;
  placeholder?: string;
  /** Lo que sigue a lo escrito, como la extensión de un archivo. */
  suffix?: string;
  /** Esc es suyo: no cierra el diálogo. */
  dirty?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  // Los diálogos ya enfocan el suyo; esto es para las ventanitas, también si el campo aparece con ella abierta.
  useEffect(() => {
    if (!autoFocus) return;
    const t = setTimeout(() => input.current !== document.activeElement && input.current?.focus());
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm text-text-muted">{label}</label>
      <div className={clsx("relative flex", width)}>
        <input
          ref={input}
          id={id}
          data-autofocus={autoFocus || undefined}
          data-dirty={dirty || undefined}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          onKeyDown={onKeyDown}
          style={suffix ? { paddingRight: `calc(${suffix.length}ch + 1rem)` } : undefined}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          onChange={(e) => onChange(e.target.value)}
          onFocus={autoFocus ? (e) => e.currentTarget.select() : undefined}
          className={clsx(fieldBase, error ? fieldError : fieldOk, "h-7 w-full px-2 placeholder:text-text-disabled")}
        />
        {suffix && <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-text-muted">{suffix}</span>}
      </div>
      {error && <p id={`${id}-err`} role="alert" className="text-xs text-danger">{error}</p>}
    </div>
  );
}

/* ───────────── Slider ───────────── */

export interface SliderProps {
  label: string;
  value: number;
  onChange: (v: number) => void;
  max?: number;
  /** Fondo de la pista: el degradado real del canal. */
  track?: string;
  checker?: boolean;
  disabled?: boolean;
  /** «bar»: pista que enseña el degradado entero y una manija con el color. */
  variant?: "line" | "bar";
  /** Color de la manija de «bar». */
  thumb?: string;
  step?: number;
}

export function Slider({ label, value, onChange, max = 255, track, checker, disabled, variant = "line", thumb, step = 1 }: SliderProps) {
  const bar = variant === "bar";
  return (
    <RSlider.Root
      value={[value]}
      max={max}
      step={step}
      disabled={disabled}
      onValueChange={([v]) => onChange(v)}
      className={clsx("relative flex w-full touch-none items-center select-none data-disabled:opacity-40", bar ? "h-6" : "h-4")}
    >
      <RSlider.Track
        className={clsx("relative grow overflow-hidden", bar ? "h-2 rounded-pill" : "h-1.5 rounded-pill", !track && "bg-surface-hover")}
        style={{
          background: track
            ? checker
              ? `${track}, repeating-conic-gradient(var(--px-checker-a) 0 25%, var(--px-checker-b) 0 50%) 0 0 / 6px 6px`
              : track
            : undefined,
        }}
      >
        {!track && <RSlider.Range className="absolute h-full bg-accent" />}
        {/* Un filo, para que los extremos oscuros (o claros) no se fundan con el panel. */}
        {bar && <span aria-hidden className="absolute inset-0 rounded-pill ring-1 ring-text-muted/40 ring-inset" />}
      </RSlider.Track>
      <RSlider.Thumb
        aria-label={label}
        className={clsx(
          "block shadow-[0_0_0_1px_#000] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
          bar ? "size-3.5 rounded-pill border-2 border-white" : "size-3 rounded-pill bg-white",
        )}
        style={bar ? { background: thumb } : undefined}
      />
    </RSlider.Root>
  );
}

/* ───────────── Select ───────────── */

export interface SelectProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  size?: "sm" | "md";
  width?: string;
  hideLabel?: boolean;
}

export function Select({ label, value, onChange, options, size = "md", width = "w-36", hideLabel }: SelectProps) {
  const id = useId();
  return (
    <div className="inline-flex items-center gap-1.5">
      <label htmlFor={id} className={clsx("text-sm text-text-muted", hideLabel && "sr-only")}>
        {label}
      </label>
      <RSelect.Root value={value} onValueChange={onChange}>
        <RSelect.Trigger
          id={id}
          className={clsx(field, "inline-flex items-center justify-between gap-1 px-2", size === "sm" ? "h-6" : "h-7", width)}
        >
          <span className="min-w-0 truncate"><RSelect.Value /></span>
          <RSelect.Icon>
            <ChevronDown size={14} className="text-text-muted" />
          </RSelect.Icon>
        </RSelect.Trigger>
        <RSelect.Portal>
          <RSelect.Content
            position="popper"
            sideOffset={4}
            className="z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden rounded-md bg-surface-raised p-1 shadow-pop"
          >
            <RSelect.Viewport>
              {options.map((o) => (
                <RSelect.Item
                  key={o.value}
                  value={o.value}
                  className="relative flex h-6 cursor-default items-center rounded-xs pr-2 pl-6 text-base outline-none data-highlighted:bg-surface-hover"
                >
                  <RSelect.ItemIndicator className="absolute left-1.5">
                    <Check size={13} />
                  </RSelect.ItemIndicator>
                  <RSelect.ItemText>{o.label}</RSelect.ItemText>
                </RSelect.Item>
              ))}
            </RSelect.Viewport>
          </RSelect.Content>
        </RSelect.Portal>
      </RSelect.Root>
    </div>
  );
}

/* ───────────── Checkbox / Switch ───────────── */

export function Checkbox({
  label, checked, onChange, disabled,
}: { label: string; checked: boolean | "indeterminate"; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="inline-flex items-center gap-2">
      <RCheckbox.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v === true)}
        className={clsx(
          "flex size-3.5 items-center justify-center rounded-xs border border-border-input",
          "data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=checked]:text-on-accent",
          "data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent data-[state=indeterminate]:text-on-accent",
          "disabled:opacity-40",
        )}
      >
        <RCheckbox.Indicator>
          {checked === "indeterminate" ? <span className="block h-0.5 w-2 bg-current" /> : <Check size={11} strokeWidth={3} />}
        </RCheckbox.Indicator>
      </RCheckbox.Root>
      <label htmlFor={id} className={clsx("text-base", disabled && "opacity-40")}>
        {label}
      </label>
    </div>
  );
}

export function Switch({
  label, checked, onChange, description, disabled,
}: { label: string; checked: boolean; onChange: (v: boolean) => void; description?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-6">
      <div>
        <label htmlFor={id} className={clsx("text-base", disabled && "text-text-disabled")}>
          {label}
        </label>
        {description && <p className="text-sm text-text-muted">{description}</p>}
      </div>
      <RSwitch.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        className="relative h-4.5 w-8 disabled:opacity-50 shrink-0 rounded-pill bg-surface-selected ring-1 ring-border-input ring-inset transition-colors duration-(--px-motion-fast) data-[state=checked]:bg-accent data-[state=checked]:ring-0"
      >
        <RSwitch.Thumb className="block size-3.5 translate-x-0.5 rounded-pill bg-text shadow transition-transform duration-(--px-motion-fast) ease-out data-[state=checked]:translate-x-4 data-[state=checked]:bg-on-accent" />
      </RSwitch.Root>
    </div>
  );
}

/* ───────────── SegmentedControl ───────────── */

export function Segmented<T extends string>({
  label, value, onChange, items, size = "md", disabled, title,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: string; icon?: ReactNode }[];
  /** sm = 24 px, la altura de los demás controles de una barra. */
  size?: "sm" | "md";
  disabled?: boolean;
  /** Explicación nativa al pasar el ratón (por ejemplo, por qué está deshabilitado). */
  title?: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      aria-label={label}
      value={value}
      disabled={disabled}
      title={title}
      onValueChange={(v) => v && onChange(v as T)}
      className={clsx(
        "inline-flex items-center gap-0.5 rounded-sm bg-bg p-0.5",
        disabled && "opacity-40",
        size === "sm" ? "h-6" : "h-7",
      )}
    >
      {items.map((it) => (
        <ToggleGroup.Item
          key={it.value}
          value={it.value}
          aria-label={it.icon ? it.label : undefined}
          title={it.icon ? it.label : undefined}
          className={clsx(
            "inline-flex items-center gap-1 rounded-xs px-2 text-sm text-text-muted disabled:pointer-events-none",
            size === "sm" ? "h-5" : "h-6",
            "hover:text-text data-[state=on]:step-corner data-[state=on]:bg-surface-selected data-[state=on]:text-text",
            "data-[state=on]:ring-1 data-[state=on]:ring-border-input data-[state=on]:ring-inset",
          )}
        >
          {it.icon ?? it.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
