import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { IconButton } from "../ui/button";

/** Texto para copiar, con su botón. */
export function CopyBlock({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <span className="text-sm text-text-muted">{label}</span>
        <IconButton
          label={copied ? "Copiado" : `Copiar: ${label}`}
          tooltipSide="left"
          onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </IconButton>
      </div>
      <pre
        tabIndex={0}
        aria-label={label}
        className="max-h-32 overflow-auto rounded-sm bg-bg p-2 font-mono text-xs break-all whitespace-pre-wrap outline-none select-text ring-1 ring-border ring-inset focus-visible:ring-2 focus-visible:ring-focus"
      >
        {value}
      </pre>
    </div>
  );
}
