/** Etiqueta de lo que no funciona sin la API de una IA. Siempre esta, nunca un texto suelto. */
import { Sparkles } from "lucide-react";
import { clsx } from "clsx";

export function AiBadge({ className }: { className?: string }) {
  return (
    <span
      title="Necesita una clave de API de un proveedor de IA. Se añade en Ajustes."
      className={clsx("inline-flex shrink-0 items-center gap-1 rounded-xs border border-border-input px-1 text-xs whitespace-nowrap text-text-muted", className)}
    >
      <Sparkles size={10} aria-hidden />
      IA requerida
    </span>
  );
}
