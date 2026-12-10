import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { NumberField, Segmented, Slider } from "./controls";

/* ───────────── Conversión de color ───────────── */

export interface Hsv { h: number; s: number; v: number } // h 0–360, s y v 0–100

export function hexToRgb(hex: string): [number, number, number] | null {
  const c = hexToRgba(hex);
  return c && [c[0], c[1], c[2]];
}

/** #rgb, #rrggbb o #rrggbbaa → [r, g, b, a]. */
export function hexToRgba(hex: string): [number, number, number, number] | null {
  const m = /^#?([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return null;
  const x = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  const v = [0, 2, 4, 6].map((i) => (i < x.length ? parseInt(x.slice(i, i + 2), 16) : 255));
  return v as [number, number, number, number];
}

/** El color con su alfa, en #rrggbb si es opaco y en #rrggbbaa si no. */
export function rgbaToHex(r: number, g: number, b: number, a = 255) {
  const hex = rgbToHex(r, g, b);
  return a >= 255 ? hex : hex + Math.round(a).toString(16).padStart(2, "0");
}

/** Fondo para mostrar un color que puede ser transparente: el color encima del damero. */
export function swatchBackground(color: string, cell = 8) {
  return `linear-gradient(${color}, ${color}), repeating-conic-gradient(var(--px-checker-a) 0 25%, var(--px-checker-b) 0 50%) 0 0 / ${cell}px ${cell}px`;
}

export function rgbToHex(r: number, g: number, b: number) {
  return "#" + [r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
}

export function rgbToHsv(r: number, g: number, b: number): Hsv {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: Math.round(((h * 60) + 360) % 360), s: Math.round(max ? (d / max) * 100 : 0), v: Math.round((max / 255) * 100) };
}

export function hsvToRgb({ h, s, v }: Hsv): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return (v / 100) * (1 - (s / 100) * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return [f(5), f(3), f(1)].map((x) => Math.round(x * 255)) as [number, number, number];
}

export interface Hsl { h: number; s: number; l: number } // h 0–360, s y l 0–100

export function rgbToHsl(r: number, g: number, b: number): Hsl {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  if (d) h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  return { h: Math.round((h * 60 + 360) % 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function hslToRgb({ h, s, l }: Hsl): [number, number, number] {
  const S = s / 100, L = l / 100;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)].map((x) => Math.round(x * 255)) as [number, number, number];
}

/** Alfa 0–255 ↔ opacidad 0–100 %. */
export const alphaToPercent = (a: number) => Math.round((a / 255) * 100);
export const percentToAlpha = (p: number) => Math.round((p / 100) * 255);

/* ───────────── ColorPicker ───────────── */

export type PickerMode = "hsl" | "rgb";

interface Channel { key: string; label: string; short: string; unit: string; max: number; value: number; set: (v: number) => void; track: string; checker?: boolean }

const sameColor = (a: string, b: string) => String(hexToRgba(a)) === String(hexToRgba(b));

/**
 * Selector de color: una línea por canal (nombre, barra con su degradado real
 * y número), más la opacidad (0–100 %). HSL por defecto (tono, saturación,
 * luminosidad: las rampas de pixel art se construyen moviendo el tono y la
 * luminosidad) y RGB como alternativa. El campo hex acepta 6 u 8 cifras.
 * «Antes» aparece cuando el color ya no es el de partida, y lo recupera; el de
 * partida es el último que llegó de fuera (la paleta, el cuentagotas…). El
 * valor es #rrggbb si es opaco y #rrggbbaa si no. Con `alpha={false}` no hay
 * opacidad.
 */
export function ColorPicker({
  value, onChange, alpha: withAlpha = true, mode: modeProp, onModeChange, lead, caption = "Hex", anchor,
}: {
  value: string;
  onChange: (hex: string) => void;
  alpha?: boolean;
  /** Modelo controlado desde fuera (para recordarlo); si no, empieza en HSL. */
  mode?: PickerMode;
  onModeChange?: (m: PickerMode) => void;
  /** Lo que va a la izquierda de la cabecera. */
  lead?: ReactNode;
  /** Lo que dice el campo hex: de qué color es. */
  caption?: string;
  /** Qué color se edita: si cambia, «antes» empieza de nuevo. */
  anchor?: string;
}) {
  const [original, setOriginal] = useState(value);
  const [ownMode, setOwnMode] = useState<PickerMode>("hsl");
  const mode = modeProp ?? ownMode;
  const setMode = (m: PickerMode) => { setOwnMode(m); onModeChange?.(m); };
  const [draft, setDraft] = useState<string | null>(null);
  const [badHex, setBadHex] = useState(false);
  const hexErr = useId();
  /** El último color que salió de aquí: cualquier otro viene de fuera. */
  const sent = useRef(value);
  const anchored = useRef(anchor);
  useLayoutEffect(() => {
    if (anchored.current !== anchor || !sameColor(sent.current, value)) {
      sent.current = value;
      anchored.current = anchor;
      setOriginal(value);
    }
    setDraft(null);
    setBadHex(false);
  }, [value, anchor]);
  const rgba = hexToRgba(value) ?? [0, 0, 0, 255];
  const rgb = [rgba[0], rgba[1], rgba[2]] as [number, number, number];
  const alpha = withAlpha ? rgba[3] : 255;
  /* Se guarda el HSL propio para no perder el tono cuando la saturación o la luminosidad llegan al extremo. */
  const [hsl, setHsl] = useState<Hsl>(() => rgbToHsl(...rgb));
  useEffect(() => {
    if (rgbToHex(...hslToRgb(hsl)) !== rgbToHex(...rgb)) setHsl(rgbToHsl(...rgb));
  }, [value]);

  const emit = (c: [number, number, number], a: number) => {
    const out = withAlpha ? rgbaToHex(...c, a) : rgbToHex(...c);
    sent.current = out;
    onChange(out);
  };
  const setFromHsl = (next: Hsl) => { setHsl(next); emit(hslToRgb(next), alpha); };
  const setFromRgb = (next: [number, number, number], a = alpha) => { setHsl(rgbToHsl(...next)); emit(next, a); };

  const setFromHex = (h: string) => { const c = hexToRgba(h)!; setFromRgb([c[0], c[1], c[2]], withAlpha ? c[3] : 255); };
  const commitHex = () => {
    if (draft === null) return;
    if (!hexToRgba(draft)) { setBadHex(true); return; }
    setBadHex(false);
    setDraft(null);
    setFromHex(draft);
  };

  const hex = (c: [number, number, number]) => rgbToHex(...c);
  const channels: Channel[] = mode === "hsl"
    ? [
        { key: "h", label: "Tono", short: "Tono", unit: "°", max: 360, value: hsl.h, set: (v) => setFromHsl({ ...hsl, h: v }),
          track: `linear-gradient(90deg, ${[0, 60, 120, 180, 240, 300, 360].map((h) => hex(hslToRgb({ h, s: hsl.s || 100, l: hsl.l > 4 && hsl.l < 96 ? hsl.l : 50 }))).join(",")})` },
        { key: "s", label: "Saturación", short: "Sat.", unit: "%", max: 100, value: hsl.s, set: (v) => setFromHsl({ ...hsl, s: v }),
          track: `linear-gradient(90deg, ${hex(hslToRgb({ ...hsl, s: 0 }))}, ${hex(hslToRgb({ ...hsl, s: 100 }))})` },
        { key: "l", label: "Luminosidad", short: "Luz", unit: "%", max: 100, value: hsl.l, set: (v) => setFromHsl({ ...hsl, l: v }),
          track: `linear-gradient(90deg, #000, ${hex(hslToRgb({ ...hsl, l: 50 }))}, #fff)` },
      ]
    : ([0, 1, 2] as const).map((i) => ({
        key: "rgb"[i], label: ["Rojo", "Verde", "Azul"][i], short: ["Rojo", "Verde", "Azul"][i], unit: "", max: 255, value: rgb[i],
        set: (v: number) => { const n = [...rgb] as [number, number, number]; n[i] = v; setFromRgb(n); },
        track: `linear-gradient(90deg, ${hex(rgb.map((c, j) => (j === i ? 0 : c)) as [number, number, number])}, ${hex(rgb.map((c, j) => (j === i ? 255 : c)) as [number, number, number])})`,
      }));
  if (withAlpha) {
    channels.push({
      key: "a", label: "Opacidad", short: "Opac.", unit: "%", max: 100, value: alphaToPercent(alpha), set: (p) => emit(rgb, percentToAlpha(p)),
      track: `linear-gradient(90deg, ${hex(rgb)}00, ${hex(rgb)})`, checker: true,
    });
  }

  const changed = !sameColor(original, value);
  const head = (
    <>
      <div className="flex h-6 items-center gap-2">
        {changed && (
          <button
            type="button"
            aria-label={`Color de antes, ${original}. Recuperarlo`}
            title="El color de antes. Clic para recuperarlo"
            onClick={() => setFromHex(original)}
            className="size-5 shrink-0 rounded-xs ring-1 ring-border-input"
            style={{ background: swatchBackground(original, 6) }}
          />
        )}
        <Segmented size="sm" label="Modelo de color" value={mode} onChange={setMode} items={[{ value: "hsl", label: "HSL" }, { value: "rgb", label: "RGB" }]} />
      </div>
      <div className="flex items-center gap-1.5">
        <span aria-hidden className="text-sm text-text-muted">{caption}</span>
        <input
          aria-label="Hex"
          value={draft ?? value.replace("#", "")}
          spellCheck={false}
          data-dirty={draft !== null || undefined}
          aria-invalid={badHex || undefined}
          aria-describedby={badHex ? hexErr : undefined}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitHex}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitHex();
            if (e.key === "Escape") { setDraft(null); setBadHex(false); }
          }}
          className={clsx(
            "h-6 w-20 rounded-sm border bg-bg px-1.5 font-mono text-sm uppercase outline-none",
            "focus-visible:ring-1",
            badHex ? "border-danger focus-visible:ring-danger" : "border-border-input hover:border-text-muted focus-visible:border-focus focus-visible:ring-focus",
          )}
        />
      </div>
    </>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        {lead}
        <div className={lead ? "ml-auto flex flex-col items-end gap-1" : "flex flex-1 flex-wrap items-center justify-between gap-2"}>{head}</div>
      </div>
      {badHex && <p id={hexErr} role="alert" className="text-xs text-danger">Usa 6 cifras hexadecimales, como 6FCF6A, u 8 si llevan alfa.</p>}
      <div className="flex flex-col">
        {channels.map((c) => (
          <div key={c.key} className="grid h-7 grid-cols-[2rem_minmax(0,1fr)_3.5rem] items-center gap-2">
            <span aria-hidden title={c.label} className="text-xs text-text-muted">{c.short}</span>
            <Slider variant="bar" label={c.label} value={c.value} max={c.max} onChange={c.set} track={c.track} checker={c.checker} thumb={hex(rgb)} />
            <NumberField label={c.label} hideLabel clamped size="sm" width="w-14" value={c.value} min={0} max={c.max} unit={c.unit || undefined} onChange={c.set} />
          </div>
        ))}
      </div>
    </div>
  );
}
