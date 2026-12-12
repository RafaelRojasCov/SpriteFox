import type { SVGProps } from "react";

/**
 * Iconos propios para lo que Lucide no tiene. Misma rejilla (24), trazo y
 * terminaciones que Lucide, para que convivan sin notarse.
 */
type P = SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number };

function Base({ size = 16, strokeWidth = 1.75, children, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      {children}
    </svg>
  );
}

/** Silueta: un personaje relleno, sin detalles. */
export function Silhouette(p: P) {
  return (
    <Base {...p}>
      <path d="M5 21V10a7 7 0 0 1 14 0v11l-3.5-2.5L12 21l-3.5-2.5Z" fill="currentColor" />
    </Base>
  );
}

/** Onion skin: tres hojas desplazadas, la central opaca. */
export function OnionSkin(p: P) {
  return (
    <Base {...p}>
      <rect x="3" y="7" width="10" height="10" rx="1.5" strokeDasharray="2 2.5" />
      <rect x="11" y="7" width="10" height="10" rx="1.5" strokeDasharray="2 2.5" />
      <rect x="7" y="5" width="10" height="14" rx="1.5" fill="var(--color-surface)" />
    </Base>
  );
}

/** Contorno: una forma cerrada a mano alzada. */
export function Contour(p: P) {
  return (
    <Base {...p}>
      <path d="M9 4c3-1.5 9-.5 10.5 3.5S17 12 18 15s-2 6-6 5.5S3 18 3.5 13 6 5.5 9 4Z" />
    </Base>
  );
}

/** Pixel-perfect: un trazo escalonado sin esquinas dobles. */
export function PixelPerfect(p: P) {
  return (
    <Base {...p}>
      <path d="M4 20h4v-4h4v-4h4V8h4V4" />
    </Base>
  );
}

/** Dithering: damero 4x4 con huecos. */
export function Dither(p: P) {
  return (
    <Base {...p} strokeWidth={0}>
      {[0, 1, 2, 3].flatMap((r) =>
        [0, 1, 2, 3]
          .filter((c) => (r + c) % 2 === 0)
          .map((c) => <rect key={`${r}${c}`} x={4 + c * 4} y={4 + r * 4} width="4" height="4" fill="currentColor" />),
      )}
    </Base>
  );
}

export function SquareFilled(p: P) {
  return (
    <Base {...p}>
      <rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor" />
    </Base>
  );
}

export function CircleFilled(p: P) {
  return (
    <Base {...p}>
      <circle cx="12" cy="12" r="8" fill="currentColor" />
    </Base>
  );
}

/** Degradado: de lleno a vacío, en franjas cada vez más finas. */
export function Gradient(p: P) {
  return (
    <Base {...p}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 6a2 2 0 0 1 2-2h4v16H5a2 2 0 0 1-2-2Z" fill="currentColor" />
      <path d="M13 4v16" strokeWidth={2} />
      <path d="M17 4v16" strokeWidth={1} />
    </Base>
  );
}

/** Pincel de línea: un trazo grueso en diagonal. */
export function LineBrush(p: P) {
  return (
    <Base {...p}>
      <path d="M6 18 18 6" strokeWidth={5} />
    </Base>
  );
}

/** Voltear por la diagonal: el eje de arriba a la izquierda a abajo a la derecha, con una mitad llena y su reflejo. */
export function FlipDiagonal(p: P) {
  return (
    <Base {...p}>
      <path d="M4 4 20 20" strokeDasharray="2 3" />
      <path d="M4 9v11h11Z" fill="currentColor" />
      <path d="M9 4h11v11Z" />
    </Base>
  );
}
