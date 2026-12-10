/** Propiedades del sprite (S19), y la relación de píxel al exportar. */
import { useMemo, type ReactNode } from "react";
import type { Meta } from "../engine/engine";
import { Button } from "../ui/button";
import { Checkbox, Segmented } from "../ui/controls";
import { Dialog, DialogClose } from "../ui/overlays";
import { run, useApp, type DialogState, type Doc } from "../state/store";

type Ratio = "1:1" | "2:1" | "1:2";
const RATIOS: { value: Ratio; label: string; help: string }[] = [
  { value: "1:1", label: "Cuadrado 1:1", help: "Cada píxel se ve cuadrado." },
  { value: "2:1", label: "Ancho 2:1", help: "Cada píxel se ve el doble de ancho que de alto." },
  { value: "1:2", label: "Alto 1:2", help: "Cada píxel se ve el doble de alto que de ancho." },
];
const ratioOf = (m: Meta) => m.pixel_ratio.join(":") as Ratio;

const MODES = { rgba: "RGBA", grayscale: "Escala de grises", indexed: "Indexado" };
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** «640 ms», «1,28 s». */
const time = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toLocaleString("es", { maximumFractionDigits: 3 })} s`);

/** Un dato y, si se cambia en otro diálogo, el botón que lleva a él. */
function Row({ name, children, links = [] }: { name: string; children: ReactNode; links?: { label: string; hint: string; to: DialogState }[] }) {
  return (
    <div className="contents">
      <dt className="py-1 text-text-muted">{name}</dt>
      <dd className="flex min-w-0 items-start gap-1">
        <span className="min-w-0 flex-1 py-1 wrap-anywhere tabular-nums">{children}</span>
        {links.map((l) => (
          <Button key={l.label} size="sm" variant="ghost" title={l.hint} onClick={() => useApp.setState({ dialog: l.to })}>{l.label}</Button>
        ))}
      </dd>
    </div>
  );
}

export function SpritePropertiesDialog({ doc }: { doc: Doc }) {
  const m = doc.meta;
  const sub = m.subdivision;
  const [pw, ph] = [m.width / sub, m.height / sub];
  const total = m.frames.reduce((a, f) => a + f.duration_ms, 0);
  const groups = m.layers.filter((l) => l.kind === "group").length;
  // Recorre todos los píxeles: solo al abrir y cuando el dibujo cambia.
  const used = useMemo(() => {
    try {
      return count(doc.engine.used_colors().split("\n").filter(Boolean).length, "usado", "usados");
    } catch {
      return "Más de 256 usados";
    }
  }, [doc.engine, m.revision]);
  const ratio = ratioOf(m);

  return (
    <Dialog
      open
      onOpenChange={(o) => { if (!o) useApp.setState({ dialog: null }); }}
      title="Propiedades del sprite"
      size="md"
      actions={<DialogClose asChild><Button variant="primary" data-autofocus>Cerrar</Button></DialogClose>}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 text-sm">
        <Row name="Nombre">{doc.name}{m.dirty && " (con cambios sin guardar)"}</Row>
        <Row name="Archivo">{doc.path ?? (doc.target ? doc.target.name : "Sin guardar")}</Row>
        <Row
          name="Tamaño"
          links={[
            { label: "Escalar…", hint: "Cambiar el tamaño del sprite", to: { kind: "spriteSize" } },
            { label: "Lienzo…", hint: "Cambiar el tamaño del lienzo", to: { kind: "canvasSize" } },
          ]}
        >
          {pw}×{ph} píxeles
        </Row>
        <Row name="Subdivisión" links={[{ label: "Cambiar…", hint: "Cambiar la subdivisión de cada píxel", to: { kind: "resolution" } }]}>
          {sub === 1 ? "Ninguna" : `${sub}×${sub} (${m.width}×${m.height} sub-píxeles)`}
        </Row>
        <Row name="Modo de color" links={[{ label: "Convertir…", hint: "Cambiar el modo de color", to: { kind: "colorMode" } }]}>{MODES[m.color_mode]}</Row>
        <Row name="Colores" links={[{ label: "Paleta…", hint: "Editar la paleta", to: { kind: "palette" } }]}>{used}, {m.palette.length} en la paleta</Row>
        <Row name="Capas">{count(m.layers.length - groups, "capa", "capas")}{groups > 0 && ` y ${count(groups, "grupo", "grupos")}`}</Row>
        <Row name="Frames" links={[{ label: "Duración…", hint: "Cambiar la duración de los frames elegidos", to: { kind: "frame" } }]}>
          {m.frames.length}; duración total, {time(total)}
        </Row>
      </dl>
      <div className="mt-4 flex flex-col items-start gap-1.5 border-t border-border pt-4">
        <span className="text-sm text-text-muted">Relación de aspecto del píxel</span>
        <Segmented
          label="Relación de aspecto del píxel"
          value={ratio}
          onChange={(v) => {
            const [w, h] = v.split(":").map(Number);
            run((d) => d.engine.set_pixel_ratio(w, h));
          }}
          items={RATIOS}
        />
        <p className="text-sm text-text-muted" aria-live="polite">
          {RATIOS.find((r) => r.value === ratio)!.help} Solo cambia cómo se ve el sprite, no sus píxeles.
        </p>
      </div>
    </Dialog>
  );
}

/** Por cuánto se multiplica cada lado al exportar. */
export const exportRatio = (doc: Doc, apply: boolean): [number, number] => (apply ? doc.meta.pixel_ratio : [1, 1]);

/** Al exportar: que los píxeles salgan como se ven, o cuadrados. */
export function RatioField({ doc, value, onChange }: { doc: Doc; value: boolean; onChange: (v: boolean) => void }) {
  const ratio = ratioOf(doc.meta);
  if (ratio === "1:1") return null;
  return (
    <div className="flex flex-col gap-1.5">
      <Checkbox label={`Aplicar la relación de píxel (${ratio})`} checked={value} onChange={onChange} />
      <p className="text-sm text-text-muted">{value ? "Sale como lo ves en el lienzo." : "Sale con los píxeles cuadrados, sin deformar."}</p>
    </div>
  );
}
