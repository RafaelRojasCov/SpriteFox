import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { clsx } from "clsx";
import { ContextMenu as RContext, Dialog as RDialog, Popover as RPopover, Toast as RToast } from "radix-ui";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { choosing } from "../state/openRequest";
import { overlayOpened } from "./afterOverlay";

const ease = [0.2, 0.8, 0.2, 1] as const;

/** Dentro de un menú o un diálogo: avisa de que tiene el teclado (ver `afterOverlay`). */
function HoldsKeyboard() {
  useEffect(overlayOpened, []);
  return null;
}

/**
 * Al cerrarse uno, el teclado vuelve a donde estaba, pero eso llega con un
 * `setTimeout`: si entretanto se ha abierto otro, ya es suyo y no se le quita.
 */
const heldByAnother = () => !!document.activeElement?.closest("[role=dialog], [role=alertdialog], [role=menu]");
const keepFocus = (e: Event) => heldByAnother() && e.preventDefault();
/** A quién se le debe el teclado: quien lo tenía antes del que se cerró sin poder devolverlo. */
let owed: HTMLElement | null = null;

/* ───────────── Popover ───────────── */

export function Popover({
  trigger, title, children, side = "bottom", align = "start", open, onOpenChange, width = "w-64", offset = 6,
}: {
  trigger: ReactNode;
  title: string;
  children: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  width?: string;
  /** Separación del botón, en px. */
  offset?: number;
}) {
  const reduce = useReducedMotion();
  return (
    <RPopover.Root open={open} onOpenChange={onOpenChange}>
      <RPopover.Trigger asChild>{trigger}</RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content
          side={side}
          align={align}
          sideOffset={offset}
          collisionPadding={8}
          aria-label={title}
          // Elegir un archivo desde aquí no la cierra.
          onInteractOutside={(e) => choosing() && e.preventDefault()}
          onCloseAutoFocus={keepFocus}
          asChild
        >
          <motion.div
            initial={{ opacity: 0, scale: reduce ? 1 : 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.1, ease }}
            style={{ transformOrigin: "var(--radix-popover-content-transform-origin)" }}
            className={clsx("z-50 max-h-(--radix-popover-content-available-height) overflow-y-auto rounded-md bg-surface-raised p-3 shadow-pop outline-none", width)}
          >
            <p className="mb-2.5 text-sm font-medium text-text-muted">{title}</p>
            {children}
          </motion.div>
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

/* ───────────── Dialog ───────────── */

const dialogWidth = { sm: "w-90", md: "w-120", lg: "w-160" } as const;

/**
 * Diálogo modal. Foco: al abrir va al elemento con `data-autofocus` (el botón
 * por defecto, como en macOS) o al primero; al cerrar vuelve a donde estaba,
 * aunque se haya abierto sin Trigger. Con `onSubmit`, Enter envía.
 * Un alertdialog no se cierra al hacer clic fuera.
 */
export function Dialog({
  open, onOpenChange, title, description, size = "md", children, actions, role = "dialog", keepOpen, over, onSubmit, onKeyDown,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  size?: keyof typeof dialogWidth;
  children?: ReactNode;
  actions: ReactNode;
  role?: "dialog" | "alertdialog";
  /** Pulsar fuera no lo cierra. */
  keepOpen?: boolean;
  /** Va encima de otro diálogo, que también se oscurece. */
  over?: boolean;
  onSubmit?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
}) {
  const reduce = useReducedMotion();
  const returnTo = useRef<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) returnTo.current = document.activeElement as HTMLElement | null;
  }, [open]);
  const body = (
    <>
      <HoldsKeyboard />
      <RDialog.Title className="text-lg">{title}</RDialog.Title>
      {description ? (
        <RDialog.Description className="mt-1 text-base text-text-muted">{description}</RDialog.Description>
      ) : (
        <RDialog.Description className="sr-only">{title}</RDialog.Description>
      )}
      {/* Si no cabe, solo se desplaza el contenido: el título y los botones quedan a la vista. */}
      {children && <div className="-mx-1 mt-4 min-h-0 overflow-y-auto px-1 pb-0.5">{children}</div>}
      <div className="mt-5 flex shrink-0 justify-end gap-2">{actions}</div>
    </>
  );
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <RDialog.Portal forceMount>
            <RDialog.Overlay forceMount asChild>
              <motion.div
                className={clsx("fixed inset-0 bg-(--px-scrim)", over ? "z-50" : "z-40")}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16, ease }}
              />
            </RDialog.Overlay>
            <RDialog.Content
              forceMount
              asChild
              role={role}
              ref={contentRef}
              onKeyDown={onKeyDown}
              onOpenAutoFocus={(e) => {
                const el = contentRef.current?.querySelector<HTMLElement>("[data-autofocus]");
                if (el) { e.preventDefault(); el.focus(); }
              }}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                const had = returnTo.current;
                const to = had?.isConnected && had !== document.body ? had : owed;
                owed = heldByAnother() ? to : null;
                if (!owed && to?.isConnected) to.focus();
              }}
              onPointerDownOutside={(e) => (keepOpen || role === "alertdialog") && e.preventDefault()}
              /* Esc en un campo a medio escribir solo descarta lo escrito; no cierra el diálogo. */
              onEscapeKeyDown={(e) => {
                if ((document.activeElement as HTMLElement | null)?.dataset.dirty) e.preventDefault();
              }}
            >
              <motion.div
                className={clsx(
                  "fixed top-[min(18%,8rem)] left-1/2 z-50 flex max-h-[calc(100%-min(18%,8rem)-1.5rem)] -translate-x-1/2 flex-col rounded-lg bg-surface-raised p-5 shadow-dialog outline-none",
                  dialogWidth[size],
                )}
                initial={{ opacity: 0, y: reduce ? 0 : 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: reduce ? 0 : 4 }}
                transition={{ duration: 0.16, ease }}
              >
                {onSubmit ? (
                  <form noValidate className="flex min-h-0 flex-col" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>{body}</form>
                ) : (
                  body
                )}
              </motion.div>
            </RDialog.Content>
          </RDialog.Portal>
        )}
      </AnimatePresence>
    </RDialog.Root>
  );
}

export const DialogClose = RDialog.Close;

/* ───────────── Toast ───────────── */

const toastIcon = {
  info: <Info size={16} className="text-text-muted" />,
  success: <CircleCheck size={16} className="text-success" />,
  error: <CircleAlert size={16} className="text-danger" />,
};

export function Toast({
  open, onOpenChange, kind = "info", title, action,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  kind?: keyof typeof toastIcon;
  title: string;
  action?: { label: string; onClick: () => void };
}) {
  /* Con una acción (Deshacer, Mostrar en Finder) hay que dar tiempo a usarla. */
  const duration = kind === "error" ? Infinity : action ? 10000 : 4000;
  return (
    <RToast.Root
      open={open}
      onOpenChange={onOpenChange}
      duration={duration}
      type={kind === "error" ? "foreground" : "background"}
      className={clsx(
        "flex items-center gap-2.5 rounded-md bg-surface-raised py-2 pr-2 pl-3 shadow-pop",
        "data-[state=open]:animate-[toast-in_160ms_cubic-bezier(.2,.8,.2,1)]",
        "data-[state=closed]:animate-[toast-out_100ms_ease-in]",
      )}
    >
      {toastIcon[kind]}
      <RToast.Title className="flex-1 text-base">{title}</RToast.Title>
      {action && (
        <RToast.Action altText={action.label} asChild>
          <button onClick={action.onClick} className="h-6 rounded-sm px-2 text-sm font-medium hover:bg-surface-hover">
            {action.label}
          </button>
        </RToast.Action>
      )}
      <RToast.Close aria-label="Cerrar aviso" className="inline-flex size-6 items-center justify-center rounded-sm text-text-muted hover:bg-surface-hover hover:text-text">
        <X size={14} />
      </RToast.Close>
    </RToast.Root>
  );
}

export const ToastProvider = RToast.Provider;
export function ToastViewport() {
  return <RToast.Viewport className="fixed right-4 bottom-10 z-50 flex w-80 flex-col gap-2 outline-none" />;
}

/* ───────────── ContextMenu ───────────── */

export function ContextMenu({
  children, items,
}: {
  children: ReactNode;
  /** `checked` lo convierte en una opción que se marca (un interruptor). */
  items: ({ label: string; shortcut?: string; danger?: boolean; disabled?: boolean; checked?: boolean; onSelect?: () => void } | "separator")[];
}) {
  const itemClass = (danger?: boolean) => clsx(
    "flex h-6 cursor-default items-center justify-between gap-6 rounded-xs px-2 text-base outline-none",
    "data-highlighted:bg-surface-hover data-disabled:text-text-disabled",
    danger && "text-danger",
  );
  return (
    <RContext.Root>
      <RContext.Trigger asChild>{children}</RContext.Trigger>
      <RContext.Portal>
        <RContext.Content onCloseAutoFocus={keepFocus} className="z-50 min-w-48 rounded-md bg-surface-raised p-1 shadow-pop">
          <HoldsKeyboard />
          {items.map((it, i) =>
            it === "separator" ? (
              <RContext.Separator key={i} className="mx-1 my-1 h-px bg-border" />
            ) : it.checked !== undefined ? (
              <RContext.CheckboxItem key={it.label} checked={it.checked} disabled={it.disabled} onSelect={it.onSelect} className={itemClass(it.danger)}>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex size-3.5 items-center justify-center">
                    <RContext.ItemIndicator><Check size={13} /></RContext.ItemIndicator>
                  </span>
                  {it.label}
                </span>
                {it.shortcut && <span className="text-sm text-text-muted">{it.shortcut}</span>}
              </RContext.CheckboxItem>
            ) : (
              <RContext.Item key={it.label} disabled={it.disabled} onSelect={it.onSelect} className={itemClass(it.danger)}>
                {it.label}
                {it.shortcut && <span className="text-sm text-text-muted">{it.shortcut}</span>}
              </RContext.Item>
            ),
          )}
        </RContext.Content>
      </RContext.Portal>
    </RContext.Root>
  );
}
