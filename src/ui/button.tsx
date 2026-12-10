import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { clsx } from "clsx";
import { Tooltip } from "radix-ui";

type Size = "sm" | "md" | "lg";

const height: Record<Size, string> = { sm: "h-6 px-2.5", md: "h-7 px-3", lg: "h-8 px-3.5" };

const variants = {
  primary: "bg-accent text-on-accent hover:opacity-90 active:opacity-80",
  secondary:
    "bg-surface-raised text-text border border-border hover:bg-surface-hover active:bg-surface-selected",
  ghost: "text-text hover:bg-surface-hover active:bg-surface-selected",
  danger: "text-danger hover:bg-danger/12 active:bg-danger/20",
} as const;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof variants;
  size?: Size;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", loading, disabled, className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(
        "inline-flex items-center justify-center gap-1.5 rounded-sm text-base font-medium whitespace-nowrap",
        "transition-[background-color,opacity] duration-(--px-motion-fast)",
        "disabled:pointer-events-none",
        /* Cargando no es deshabilitado: mantiene la opacidad y muestra el giro. */
        !loading && "disabled:opacity-40",
        height[size],
        variants[variant],
        className,
      )}
      {...rest}
    >
      {loading && (
        <span
          aria-hidden
          className="size-3 animate-spin rounded-pill border-2 border-current border-r-transparent"
        />
      )}
      {children}
    </button>
  );
});

const iconSize: Record<Size | "tool", string> = {
  sm: "size-6",
  md: "size-7",
  lg: "size-8",
  tool: "size-9",
};

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  shortcut?: string;
  /** Una línea que explica qué hace, para herramientas no evidentes. */
  description?: string;
  size?: Size | "tool";
  /**
   * Herramienta actual (sin `toggle`): invertida, lo más visible de la barra.
   * Interruptor encendido (con `toggle`): fondo seleccionado, más discreto,
   * para no llenar de blanco el borde del lienzo.
   */
  active?: boolean;
  toggle?: boolean;
  hasMenu?: boolean;
  tooltipSide?: "top" | "right" | "bottom" | "left";
  children: ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, shortcut, description, size = "sm", active, toggle, hasMenu, tooltipSide = "right", className, children, type = "button", ...rest },
  ref,
) {
  const full = shortcut ? `${label} (${shortcut})` : label;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          ref={ref}
          type={type}
          aria-label={full}
          aria-description={description}
          aria-pressed={toggle ? !!active : undefined}
          className={clsx(
            "relative inline-flex shrink-0 items-center justify-center rounded-sm",
            "transition-colors duration-(--px-motion-fast)",
            "disabled:pointer-events-none disabled:text-text-disabled",
            iconSize[size],
            active && !toggle && "step-corner bg-accent text-on-accent",
            active && toggle && "step-corner bg-surface-selected text-text",
            !active && "text-text-muted hover:bg-surface-hover hover:text-text active:bg-surface-selected",
            className,
          )}
          {...rest}
        >
          {children}
          {hasMenu && (
            <svg aria-hidden width="4" height="4" className="absolute right-1 bottom-1 opacity-70">
              <path d="M4 0V4H0Z" fill="currentColor" />
            </svg>
          )}
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={tooltipSide}
          sideOffset={6}
          className="z-50 max-w-60 rounded-sm bg-text px-2 py-1 text-xs text-bg"
        >
          <span>
            {label}
            {shortcut && <span className="ml-1.5 opacity-75">{shortcut}</span>}
          </span>
          {description && <span className="mt-0.5 block opacity-75">{description}</span>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
});
