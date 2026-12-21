/**
 * El lienzo (S04). Un único <canvas> del tamaño del viewport, a resolución de
 * pantalla: damero, papel cebolla, sprite escalado con vecino más próximo,
 * las tres rejillas y la vista previa del pincel. El sprite sale del motor sin
 * copiar (memoria del wasm → putImageData). Los trazos se mandan al motor en
 * lotes por frame de animación, no en cada evento del ratón.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { framePixels, silhouettePixels, readMeta, shownSize, withAlpha, type Transform } from "../engine/engine";
import { activeDoc, isSelectTool, refresh, say, setColor, useApp, zoomStep, type Doc, type SelectMode, type ToolId } from "../state/store";
import { brushCanvas, loadBrush } from "../state/brushes";
import { rampOf, rampReady } from "../state/shading";
import { holdUsed } from "../state/tempTool";
import { penBegin, penEnd, penMove, penSettings } from "../state/pen";
import { pickTile, tileSettings } from "../state/tiles";
import { normalViewPixels, pickDirection, smoothGesture, smoothing, useNormals } from "../state/normals";
import { commitFloating, editFrames, liftSelection, selectObjects, setFloating, step, targets, tellSkipped } from "../state/selection";
import { pans, viewSizes, zoomAnchor } from "../state/view";
import { ReferenceView } from "./referenceView";
import { cellMode, paintTiles, tileBlocked, TILE_BLOCKED } from "./tileOverlay";
import { LightView } from "./lightView";
import { BonesView, installBonesKeys } from "./bonesView";
import { onRigChange, rigPreview } from "../state/rig";
import { lightPreview, onLightChange } from "../state/light";
import { angleOf, boxOf, corners, cursorFor, handlePoints, hitTest, normAngle, outline, scaleTo, type Hit } from "./selectionGeometry";

/** Sub-píxel mínimo en pantalla para dibujar la subcuadrícula. */
export const SUBGRID_MIN_CELL = 6;
/** Formas: pintan con un grosor de uno. */
const SHAPES: ToolId[] = ["line", "curve", "rectangle", "ellipse", "contour", "polygon"];
/** La curva ya tiene principio y final: falta doblarla. */
const BEND = "Mueve el ratón para doblar la curva. Clic o ↩ la fija; Esc la cancela";
const DRAW: ToolId[] = ["pencil", "eraser", ...SHAPES];
/** Herramientas desde las que ⌘ + arrastrar mueve (las demás ya mueven o usan ⌘ para otra cosa). */
const TEMP_MOVE: ToolId[] = [...DRAW, "bucket", "gradient", "pipette"];
/** ⌘⇧ (o Ctrl⇧) + arrastrar con el marco: selección mágica. */
const magicKeys = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) => (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey;
/** El cursor de escalar en diagonal, visto en espejo. */
const mirrored = (cursor: string, flipped?: boolean) =>
  !flipped ? cursor : cursor === "nesw-resize" ? "nwse-resize" : cursor === "nwse-resize" ? "nesw-resize" : cursor;
const baseCursor = (t: ToolId) => (t === "hand" ? "grab" : t === "zoom" ? "zoom-in" : t === "move" ? "move" : "crosshair");

function cssVars() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    backdrop: v("--color-canvas-backdrop"),
    checkerA: v("--color-checker-a"),
    checkerB: v("--color-checker-b"),
    checkerDarkA: v("--px-checker-dark-a"),
    checkerDarkB: v("--px-checker-dark-b"),
    checkerLightA: v("--px-checker-light-a"),
    checkerLightB: v("--px-checker-light-b"),
    grid: v("--px-grid"),
    pixel: v("--px-pixel-grid"),
    sub: v("--px-subpixel-grid"),
    border: v("--color-border"),
    accent: v("--color-focus"),
    onionPrev: v("--px-onion-prev"),
    onionNext: v("--px-onion-next"),
    tileGrid: v("--px-tile-grid"),
    tileCell: v("--px-tile-cell"),
  };
}

type P = { x: number; y: number };

/** Modo mosaico: en qué direcciones se repite el sprite. */
const tiles = () => {
  const { tiled } = useApp.getState();
  return { x: tiled === "x" || tiled === "both", y: tiled === "y" || tiled === "both" };
};
/** Lo mismo, como lo pide el motor. */
const tileOpts = () => {
  const t = tiles();
  return { tile_x: t.x, tile_y: t.y };
};

/** Gesto en curso de la selección. */
type Drag =
  /**
   * `n`: lado de lo mínimo que se elige (un sub-píxel, un píxel o una celda).
   * `magic`: se ciñe a los objetos de dentro, por las teclas o por el botón de la barra.
   */
  | { kind: "select"; start: P; cur: P; n: number; mode: SelectMode; magic?: "keys" | "button"; sx: number; sy: number; moved: boolean }
  /** Lazo: los puntos, en píxeles finos y aplanados. */
  | { kind: "lasso"; pts: number[]; mode: SelectMode; sx: number; sy: number; moved: boolean }
  /** Varita dentro de lo seleccionado: un clic elige otra vez; arrastrar, mueve. */
  | { kind: "tap"; start: P; sx: number; sy: number; copy: boolean }
  | { kind: "move"; start: P; t0: Transform }
  | { kind: "scale"; index: number; t0: Transform }
  | { kind: "rotate"; a0: number; t0: Transform }
  | { kind: "pivot"; t0: Transform };

/** Ajuste a la rejilla de lo que se arrastra: el lado de la celda y, al mover, la caja del dibujo. */
type Snap = { cell: number; box?: P };

/** Los puntos que faltan por pintar; con un lápiz, cada uno con su presión. */
const sendStroke = (d: Doc, s: { pending: number[]; press: number[] | null }) =>
  s.press ? d.engine.stroke_move_pen(new Int32Array(s.pending), new Float32Array(s.press)) : d.engine.stroke_move(new Int32Array(s.pending));

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function CanvasView({ doc }: { doc: Doc }) {
  const wrap = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const sprite = useRef<HTMLCanvasElement>(document.createElement("canvas"));
  /** Papel cebolla: un canvas por frame vecino, el más cercano primero. */
  const prev = useRef<HTMLCanvasElement[]>([]);
  const next = useRef<HTMLCanvasElement[]>([]);
  const onionPrev = useApp((s) => s.onionPrev);
  const onionNext = useApp((s) => s.onionNext);
  const onionTint = useApp((s) => s.onionTint);
  const onionSwap = useApp((s) => s.onionSwap);
  const onionOpacity = useApp((s) => s.onionOpacity);
  const size = useRef({ w: 0, h: 0 });
  const [guides] = useState(() => new ReferenceView());
  const [lightV] = useState(() => new LightView());
  const [bonesV] = useState(() => new BonesView());
  const lastZoom = useRef(doc.zoom);
  const raf = useRef(0);
  const docRef = useRef(doc);
  docRef.current = doc;

  const grid = useApp((s) => s.grid);
  const onion = useApp((s) => s.onion);
  const tool = useApp((s) => s.tool);
  const theme = useApp((s) => s.theme);
  const checker = useApp((s) => s.checker);
  const symmetry = useApp((s) => s.symmetry);
  const silhouette = useApp((s) => s.silhouette);
  /** Cambia con lo que decide si se ven las normales o la luz de prueba. */
  const normalsKey = useNormals((s) => s.key);
  /** La capa de la silueta, si es solo de una. */
  const silhouetteOf = useApp((s) => (s.silhouette && s.silhouetteLayer ? doc.layer : null));
  const tiled = useApp((s) => s.tiled);
  const tileMode = useApp((s) => s.tileMode);
  const chosenTile = useApp((s) => s.tile);
  const unitPref = useApp((s) => s.unit);
  const brushSize = useApp((s) => s.brushSize);
  const brushImage = useApp((s) => s.brushImage);

  const sub = doc.meta.subdivision;
  const unit = sub === 1 ? "pixel" : unitPref;

  /* Interacción */
  const hover = useRef<P | null>(null);
  const stroke = useRef<null | { pending: number[]; start: P; end: P; tool: ToolId; shape: boolean; snap?: Snap; press: number[] | null }>(null);
  /**
   * Polígono a medias: sus esquinas y el puntero, en píxeles finos. Vive aquí:
   * el motor solo lo conoce mientras se pinta la vista previa y al cerrarlo.
   * La curva es igual, con tres puntos: principio, final y hasta dónde se dobla.
   */
  const poly = useRef<null | { tool: "polygon" | "curve"; pts: P[]; at: P | null; which: "fg" | "bg"; doc: string; frame: number; layer: number; rev: number; down: P | null }>(null);
  const panning = useRef<null | { sx: number; sy: number; px: number; py: number }>(null);
  const lastPoint = useRef<P | null>(null);
  const spaceDown = useRef(false);
  const wheelAcc = useRef(0);
  /* Selección */
  const drag = useRef<Drag | null>(null);
  const pendingT = useRef<Transform | null>(null);
  /** Última transformación aplicada en el motor durante un gesto (meta aún no releído). */
  const liveT = useRef<Transform | null>(null);
  const ants = useRef<{ key: string; segs: number[]; rect: number[]; mask: Uint8Array }>({ key: "", segs: [], rect: [], mask: new Uint8Array() });
  const antsPhase = useRef(0);

  /** Coordenada horizontal dentro del lienzo: con la vista en espejo, desde la derecha. */
  const localX = (clientX: number, r: DOMRect) => (docRef.current.flipped ? r.right - clientX : clientX - r.left);

  const pan = useCallback((): P => {
    const d = docRef.current;
    let p = pans.get(d.id);
    const [pw, ph] = shownSize(d.meta);
    if (!p) {
      p = { x: Math.round((size.current.w - pw * d.zoom) / 2), y: Math.round((size.current.h - ph * d.zoom) / 2) };
      // Sin tamaño aún (antes del primer ResizeObserver) no se fija el centrado.
      if (size.current.w > 0) pans.set(d.id, p);
    }
    return p;
  }, []);

  /** La selección del motor, releída solo cuando el documento cambia. */
  const readSelection = (d: Doc) => {
    const key = `${d.id}:${d.engine.revision()}`;
    if (ants.current.key !== key) {
      const r = [...d.engine.selection_rect()];
      const mask = d.engine.selection_mask();
      ants.current = { key, rect: r, mask, segs: r.length ? outline({ x: r[0], y: r[1], w: r[2], h: r[3] }, mask) : [] };
    }
    return ants.current;
  };

  /** ¿Está ese punto (en píxeles finos) dentro de lo seleccionado? */
  const isSelected = (d: Doc, q: P) => {
    const { rect: [x, y, w, h], mask } = readSelection(d);
    const lx = Math.floor(q.x) - x;
    const ly = Math.floor(q.y) - y;
    return w > 0 && lx >= 0 && ly >= 0 && lx < w && ly < h && mask[ly * w + lx] > 0;
  };

  /* ───────────── Píxeles del motor → canvas del sprite ───────────── */

  const blit = (cv: HTMLCanvasElement, frame: number, onion = false) => {
    const d = docRef.current;
    const { width: w, height: h } = d.meta;
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    const st = useApp.getState();
    const lit = !onion && frame === d.frame ? (lightPreview(d) ?? rigPreview(d)) : null;
    const px = lit || (!onion && normalViewPixels(d, frame)) || (st.silhouette && !onion
      ? silhouettePixels(d.engine, frame, st.silhouetteLayer ? d.layer : undefined)
      : framePixels(d.engine, frame, onion));
    cv.getContext("2d")!.putImageData(new ImageData(px, w, h), 0, 0);
  };

  const updateSprite = useCallback((withOnion: boolean) => {
    const d = docRef.current;
    const n = d.meta.frames.length;
    if (withOnion && n > 1) {
      // Sin dar la vuelta: antes del primer frame no hay nada.
      // Con tinte, rojo los anteriores y azul los siguientes (se tiñe aquí, una vez).
      const st = useApp.getState();
      const c = cssVars();
      const sheets = (list: HTMLCanvasElement[], count: number, dir: -1 | 1, tint: string) => {
        list.length = 0;
        for (let k = 1; k <= count; k++) {
          const f = d.frame + dir * k;
          if (f < 0 || f >= n) break;
          const cv = document.createElement("canvas");
          blit(cv, f, true);
          if (st.onionTint) {
            const tc = cv.getContext("2d")!;
            tc.globalCompositeOperation = "source-atop";
            tc.globalAlpha = 0.85;
            tc.fillStyle = tint;
            tc.fillRect(0, 0, cv.width, cv.height);
          }
          list.push(cv);
        }
      };
      sheets(prev.current, st.onionPrev, -1, st.onionSwap ? c.onionNext : c.onionPrev);
      sheets(next.current, st.onionNext, 1, st.onionSwap ? c.onionPrev : c.onionNext);
    }
    blit(sprite.current, d.frame);
    guides.prepare(d);
  }, []);

  /* ───────────── Dibujo del viewport ───────────── */

  const draw = useCallback(() => {
    const cv = view.current;
    if (!cv) return;
    const d = docRef.current;
    const st = useApp.getState();
    const dpr = window.devicePixelRatio || 1;
    const { w, h } = size.current;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext("2d")!;
    const c = cssVars();
    const m = d.meta;
    const sub = m.subdivision;
    const pw = m.width / sub;
    const ph = m.height / sub;
    const z = d.zoom;

    // Zoom alrededor del cursor (o del centro): el punto bajo él no se mueve.
    // Si aún no tiene sitio (al abrirlo o al ajustarlo a la ventana), se centra sin más.
    if (lastZoom.current !== z && !pans.has(d.id)) lastZoom.current = z;
    if (lastZoom.current !== z) {
      const p = pan();
      const a = zoomAnchor.current ?? { x: w / 2, y: h / 2 };
      const k = z / lastZoom.current;
      pans.set(d.id, { x: Math.round(a.x - (a.x - p.x) * k), y: Math.round(a.y - (a.y - p.y) * k) });
      zoomAnchor.current = null;
      lastZoom.current = z;
    }
    const p = pan();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = c.backdrop;
    ctx.fillRect(0, 0, cv.width, cv.height);

    const x0 = Math.round(p.x * dpr);
    const y0 = Math.round(p.y * dpr);
    // Con píxeles 2:1 o 1:2, todo lo de abajo va el doble de ancho o de alto.
    const [rx, ry] = m.pixel_ratio;
    const W = Math.round(pw * rx * z * dpr);
    const H = Math.round(ph * ry * z * dpr);
    const cell = W / pw / rx; // px de dispositivo por píxel (por su lado corto)
    const subCellCss = z / sub;
    const subVisible = sub > 1 && st.grid.sub && subCellCss >= SUBGRID_MIN_CELL;

    // Modo mosaico: una copia a cada lado, en las direcciones elegidas.
    const tl = tiles();
    const around = [tl.x ? [-1, 0, 1] : [0], tl.y ? [-1, 0, 1] : [0]];
    const ox = x0 + around[0][0] * W;
    const oy = y0 + around[1][0] * H;
    const OW = W * around[0].length;
    const OH = H * around[1].length;
    const copies = around[1].flatMap((j) => around[0].map((i) => [x0 + i * W, y0 + j * H] as const));

    // Rejillas: solo las líneas visibles.
    const grids = () => {
      ctx.lineWidth = 1;
      const ink = (color: string, alpha: number) => (st.silhouette ? `rgba(0, 0, 0, ${alpha})` : color);
      const vis = (count: number, step: number, origin: number, extent: number) => {
        const from = Math.max(1, Math.floor(-origin / step));
        const to = Math.min(count - 1, Math.ceil((extent - origin) / step));
        return [from, to] as const;
      };
      const lines = (cols: number, rows: number, step: number, skip: (i: number) => boolean) => {
        ctx.beginPath();
        const [fx, tx] = vis(cols, step * rx, x0, cv.width);
        for (let i = fx; i <= tx; i++) {
          if (skip(i)) continue;
          const x = Math.round(x0 + i * step * rx) + 0.5;
          ctx.moveTo(x, Math.max(0, y0));
          ctx.lineTo(x, Math.min(cv.height, y0 + H));
        }
        const [fy, ty] = vis(rows, step * ry, y0, cv.height);
        for (let i = fy; i <= ty; i++) {
          if (skip(i)) continue;
          const y = Math.round(y0 + i * step * ry) + 0.5;
          ctx.moveTo(Math.max(0, x0), y);
          ctx.lineTo(Math.min(cv.width, x0 + W), y);
        }
        ctx.stroke();
      };
      if (subVisible) {
        ctx.strokeStyle = ink(c.sub, 0.1);
        ctx.setLineDash([2 * dpr, 2 * dpr]);
        lines(m.width, m.height, cell / sub, (i) => i % sub === 0);
        ctx.setLineDash([]);
      }
      if (st.grid.pixel && z >= 4) {
        ctx.strokeStyle = ink(c.pixel, 0.15);
        lines(pw, ph, cell, (i) => st.grid.show && i % st.grid.size === 0);
      }
      if (st.grid.show && st.grid.size > 0) {
        ctx.strokeStyle = ink(c.grid, 0.32);
        lines(pw, ph, cell, (i) => i % st.grid.size !== 0);
      }
    };

    // Damero alineado con el sprite: tamaño y colores de Ajustes.
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, OW, OH);
    ctx.clip();
    const ck = st.checker;
    const [ca, cb] =
      ck.colors === "dark" ? [c.checkerDarkA, c.checkerDarkB]
      : ck.colors === "light" ? [c.checkerLightA, c.checkerLightB]
      : ck.colors === "custom" ? [ck.a, ck.b]
      : [c.checkerA, c.checkerB];
    const tile = document.createElement("canvas");
    const t = Math.max(1, Math.round(ck.size === "pixel" ? cell : { small: 4, medium: 8, large: 16 }[ck.size] * dpr));
    const [tw, th] = ck.size === "pixel" ? [t * rx, t * ry] : [t, t];
    tile.width = tw * 2;
    tile.height = th * 2;
    const tc = tile.getContext("2d")!;
    tc.fillStyle = ca;
    tc.fillRect(0, 0, tw * 2, th * 2);
    tc.fillStyle = cb;
    tc.fillRect(tw, 0, tw, th);
    tc.fillRect(0, th, tw, th);
    const pat = ctx.createPattern(tile, "repeat")!;
    pat.setTransform(new DOMMatrix().translateSelf(x0, y0));
    // En silueta, un papel claro: el negro no se leería sobre el damero oscuro.
    ctx.fillStyle = st.silhouette ? c.checkerLightB : pat;
    ctx.fillRect(ox, oy, OW, OH);
    if (subVisible && !st.silhouette) {
      // Con la subcuadrícula, el damero se suaviza para no competir con ella.
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = ca;
      ctx.fillRect(ox, oy, OW, OH);
      ctx.globalAlpha = 1;
    }
    ctx.imageSmoothingEnabled = false;
    const at = { x0, y0, W, H, Fx: (cell / sub) * rx, Fy: (cell / sub) * ry };
    // En silueta, ni rejillas por encima que partan la forma ni referencias que la tapen.
    if (st.silhouette) grids();
    else guides.drawUnder(ctx, d, at);
    if (st.onion && !st.silhouette && m.frames.length > 1 && !st.playing) {
      // Los más lejanos, más tenues.
      const base = st.onionOpacity / 100;
      for (const list of [prev.current, next.current]) {
        for (let k = list.length - 1; k >= 0; k--) {
          ctx.globalAlpha = base * (1 - k / (list.length + 1));
          for (const [x, y] of copies) ctx.drawImage(list[k], x, y, W, H);
        }
      }
      ctx.globalAlpha = 1;
    }
    for (const [x, y] of copies) ctx.drawImage(sprite.current, x, y, W, H);
    if (!st.silhouette) guides.drawOver(ctx, d, at);
    if (copies.length > 1) {
      // Las copias, algo apagadas: el sprite es el del centro.
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = c.backdrop;
      ctx.beginPath();
      ctx.rect(ox, oy, OW, OH);
      ctx.rect(x0, y0, W, H);
      ctx.fill("evenodd");
    }
    ctx.restore();

    if (!st.silhouette) grids();
    ctx.lineWidth = 1;
    ctx.strokeStyle = c.border;
    ctx.strokeRect(x0 - 0.5, y0 - 0.5, W + 1, H + 1);

    /* Selección: hormigas, rectángulo en curso, caja de transformación. */
    const [Fx, Fy] = [(cell / sub) * rx, (cell / sub) * ry]; // px de dispositivo por píxel fino
    const dx = (x: number) => Math.round(x0 + x * Fx) + 0.5;
    const dy = (y: number) => Math.round(y0 + y * Fy) + 0.5;
    readSelection(d);
    paintTiles(ctx, d, { x0, y0, W, H, dpr, cvW: cv.width, cvH: cv.height, copies }, { grid: c.tileGrid, cell: c.tileCell, accent: c.accent }, {
      mode: st.tileMode, tool: st.tool, tile: st.tile, silhouette: st.silhouette, hover: panning.current || spaceDown.current ? null : hover.current,
    });
    const dashed = (path: () => void) => {
      ctx.save();
      ctx.lineWidth = 1;
      ctx.beginPath();
      path();
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.strokeStyle = "#000";
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.lineDashOffset = -antsPhase.current * dpr;
      ctx.stroke();
      ctx.restore();
    };
    const segs = ants.current.segs;
    if (segs.length) {
      dashed(() => {
        for (let i = 0; i < segs.length; i += 4) {
          ctx.moveTo(dx(segs[i]), dy(segs[i + 1]));
          ctx.lineTo(dx(segs[i + 2]), dy(segs[i + 3]));
        }
      });
    }
    const dg = drag.current;
    if (dg?.kind === "select" && dg.moved) {
      const n = dg.n;
      const rx0 = Math.min(dg.start.x, dg.cur.x);
      const ry0 = Math.min(dg.start.y, dg.cur.y);
      const rx1 = Math.max(dg.start.x, dg.cur.x) + n;
      const ry1 = Math.max(dg.start.y, dg.cur.y) + n;
      const frame = [dx(rx0), dy(ry0), Math.round((rx1 - rx0) * Fx), Math.round((ry1 - ry0) * Fy)] as const;
      if (dg.magic) {
        // Selección mágica: un marco seguido y con un velo, que no se confunde con el normal.
        ctx.save();
        ctx.fillStyle = c.accent;
        ctx.globalAlpha = 0.12;
        ctx.fillRect(...frame);
        ctx.globalAlpha = 1;
        for (const [color, w] of [["#000", 4], ["#fff", 2]] as const) {
          ctx.strokeStyle = color;
          ctx.lineWidth = w * dpr;
          ctx.strokeRect(...frame);
        }
        ctx.restore();
      } else dashed(() => ctx.rect(...frame));
    }
    if (dg?.kind === "lasso" && dg.moved) {
      const h = step(d) / 2;
      dashed(() => {
        for (let i = 0; i < dg.pts.length; i += 2) ctx.lineTo(dx(dg.pts[i] + h), dy(dg.pts[i + 1] + h));
        ctx.closePath();
      });
    }
    // Degradado: la línea del primer color al último.
    const gs = stroke.current;
    if (gs?.tool === "gradient") {
      const n = step(d);
      const at = (q: P) => [dx((Math.floor(q.x / n) + 0.5) * n), dy((Math.floor(q.y / n) + 0.5) * n)] as const;
      const a = at(gs.start);
      const b = at(gs.end);
      ctx.save();
      for (const [color, w] of [["#000", 3], ["#fff", 1]] as const) {
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = w * dpr;
        ctx.beginPath();
        ctx.moveTo(...a);
        ctx.lineTo(...b);
        ctx.stroke();
        for (const [x, y] of [a, b]) {
          ctx.beginPath();
          ctx.arc(x, y, (w === 3 ? 4 : 3) * dpr, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
    // Polígono: por dónde se cierra.
    const pl = poly.current;
    if (pl?.tool === "polygon" && pl.pts.length > 1) {
      const n = step(d);
      const side = (F: number) => Math.max(Math.round(7 * dpr), Math.round(n * F) + 2 * Math.round(dpr));
      const [sw, sh] = [side(Fx), side(Fy)];
      const mid = (v: number) => (Math.floor(v / n) + 0.5) * n;
      const [x, y] = [Math.round(x0 + mid(pl.pts[0].x) * Fx - sw / 2) + 0.5, Math.round(y0 + mid(pl.pts[0].y) * Fy - sh / 2) + 0.5];
      ctx.save();
      for (const [color, w] of [["#000", 3], ["#fff", 1]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = w * dpr;
        ctx.strokeRect(x, y, sw, sh);
      }
      ctx.restore();
    }
    // El lazo y la varita no enseñan manijas hasta mover: taparían lo que se va a elegir.
    const moving = !!(m.floating || liveT.current);
    const selTool = st.tool === "marquee" || st.tool === "move" || (isSelectTool(st.tool) && moving);
    const box = liveT.current ?? m.floating ?? (m.selection ? boxOf(m.selection) : null);
    guides.drawHandles(ctx, d, at, c.accent, dpr);
    lightV.draw(ctx, d, at, dpr, c.accent);
    bonesV.draw(ctx, d, at, dpr, c.accent);
    if (selTool && box && !guides.placing(d) && dg?.kind !== "select" && dg?.kind !== "lasso") {
      const cs = corners(box);
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = c.accent;
      if (m.floating || liveT.current) {
        ctx.beginPath();
        cs.forEach((p, i) => (i ? ctx.lineTo(x0 + p.x * Fx, y0 + p.y * Fy) : ctx.moveTo(x0 + p.x * Fx, y0 + p.y * Fy)));
        ctx.closePath();
        ctx.stroke();
      }
      const hs = Math.round(7 * dpr);
      ctx.fillStyle = "#fff";
      for (const p of handlePoints(box)) {
        const hx = Math.round(x0 + p.x * Fx - hs / 2) + 0.5;
        const hy = Math.round(y0 + p.y * Fy - hs / 2) + 0.5;
        ctx.fillRect(hx, hy, hs, hs);
        ctx.strokeRect(hx, hy, hs, hs);
      }
      if (m.floating || liveT.current) {
        // Pivote del giro.
        const px = x0 + box.px * Fx;
        const py = y0 + box.py * Fy;
        ctx.beginPath();
        ctx.arc(px, py, 4 * dpr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(px - 2 * dpr, py);
        ctx.lineTo(px + 2 * dpr, py);
        ctx.moveTo(px, py - 2 * dpr);
        ctx.lineTo(px, py + 2 * dpr);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Ejes de simetría: línea discontinua sobre el sprite y una marca fuera de
    // cada borde, que se arrastra para mover el eje.
    const a = axes();
    if (DRAW.includes(st.tool) && (a.markX || a.markY)) {
      ctx.save();
      ctx.lineWidth = Math.max(1, Math.round(dpr));
      const mark = (x: number, y: number, dir: "down" | "up" | "right" | "left") => {
        const s = 6 * dpr;
        ctx.beginPath();
        if (dir === "down") { ctx.moveTo(x - s, y - s * 1.6); ctx.lineTo(x + s, y - s * 1.6); ctx.lineTo(x, y); }
        if (dir === "up") { ctx.moveTo(x - s, y + s * 1.6); ctx.lineTo(x + s, y + s * 1.6); ctx.lineTo(x, y); }
        if (dir === "right") { ctx.moveTo(x - s * 1.6, y - s); ctx.lineTo(x - s * 1.6, y + s); ctx.lineTo(x, y); }
        if (dir === "left") { ctx.moveTo(x + s * 1.6, y - s); ctx.lineTo(x + s * 1.6, y + s); ctx.lineTo(x, y); }
        ctx.closePath();
        ctx.fill();
      };
      ctx.fillStyle = c.accent;
      ctx.strokeStyle = c.accent;
      ctx.setLineDash([6 * dpr, 4 * dpr]);
      const segment = (x1: number, y1: number, x2: number, y2: number) => {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      };
      if (a.diagonal) {
        // Solo lo que cae sobre el sprite.
        const [cx, cy] = [a.cx / 2, a.cy / 2];
        const { down, up } = a.diagonal;
        const [l, r, t, b] = [-cx, pw - cx, -cy, ph - cy];
        const [ux, uy] = [W / pw, H / ph]; // la diagonal de los píxeles, no la de la pantalla
        ctx.save();
        ctx.translate(x0 + cx * ux, y0 + cy * uy);
        const [d0, d1, u0, u1] = [Math.max(l, t), Math.min(r, b), Math.max(l, -b), Math.min(r, -t)];
        if (down && d0 < d1) segment(d0 * ux, d0 * uy, d1 * ux, d1 * uy);
        if (up && u0 < u1) segment(u0 * ux, -u0 * uy, u1 * ux, -u1 * uy);
        ctx.restore();
      }
      if (a.markX) {
        const x = Math.round(x0 + (a.cx / 2) * cell * rx) + 0.5;
        if (a.x !== null) segment(x, y0, x, y0 + H);
        mark(x, y0 - 2 * dpr, "down");
        mark(x, y0 + H + 2 * dpr, "up");
      }
      if (a.markY) {
        const y = Math.round(y0 + (a.cy / 2) * cell * ry) + 0.5;
        if (a.y !== null) segment(x0, y, x0 + W, y);
        mark(x0 - 2 * dpr, y, "right");
        mark(x0 + W + 2 * dpr, y, "left");
      }
      ctx.restore();
    }

    // Vista previa del pincel: contorno negro + blanco, visible sobre cualquier color.
    const hv = hover.current;
    const t2 = st.tool;
    if (hv && !cellMode(st.tileMode, d) && !panning.current && !spaceDown.current && t2 !== "hand" && t2 !== "zoom" && t2 !== "move" && t2 !== "marquee" && t2 !== "lasso") {
      const u = sub === 1 ? "pixel" : st.unit;
      const n = DRAW.includes(t2) && u === "pixel" ? sub : (t2 === "bucket" || t2 === "wand" || t2 === "gradient") && u === "pixel" ? sub : 1;
      const bs = DRAW.includes(t2) && !SHAPES.includes(t2) ? st.brushSize : 1;
      // Pincel con dibujo: mide lo que el dibujo (en píxeles finos), y se ve donde caería.
      const drawn = t2 === "pencil" || t2 === "eraser" ? st.brushImage : null;
      const side = (v: number) => (drawn ? Math.max(1, Math.floor((v * sub) / drawn.sub)) : bs * n);
      const [bw, bh] = [side(drawn?.w ?? 0), side(drawn?.h ?? 0)];
      const at = (v: number, len: number) => (Math.floor(v / n) - Math.floor((Math.ceil(len / n) - 1) / 2)) * n;
      const bx = Math.round(x0 + at(hv.x, bw) * Fx);
      const by = Math.round(y0 + at(hv.y, bh) * Fy);
      const rw = Math.round(bw * Fx);
      const rh = Math.round(bh * Fy);
      if (drawn && t2 === "pencil" && !st.brushPattern && !stroke.current) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(brushCanvas(drawn), bx, by, rw, rh);
      }
      ctx.strokeStyle = "#000";
      ctx.strokeRect(bx + 0.5, by + 0.5, rw - 1, rh - 1);
      if (rw > 3 && rh > 3) {
        ctx.strokeStyle = "#fff";
        ctx.strokeRect(bx + 1.5, by + 1.5, rw - 3, rh - 3);
      }
    }
  }, [pan]);

  const schedule = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const s = stroke.current;
      if (s && s.pending.length) {
        sendStroke(docRef.current, s);
        s.pending = [];
        if (s.press) s.press = [];
        updateSprite(false);
      }
      if (poly.current) paintPoly(false);
      const t = pendingT.current;
      if (t) {
        pendingT.current = null;
        setFloating(docRef.current, t);
        liveT.current = t;
        updateSprite(false);
      }
      draw();
    });
  }, [draw, updateSprite]);
  guides.ready = schedule;

  /* Tamaño del viewport */
  useLayoutEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      const { width: w, height: h } = el.getBoundingClientRect();
      const { id } = docRef.current;
      const was = viewSizes.get(id);
      const p = pans.get(id);
      if (was && p) pans.set(id, { x: p.x + (w - was.w) / 2, y: p.y + (h - was.h) / 2 });
      viewSizes.set(id, { w, h });
      size.current = { w, h };
      // Ya mismo: hasta el frame siguiente se vería estirado.
      if (was) draw();
      else schedule();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [draw, schedule]);

  /* El documento cambió (comando, frame, capa visible…): se recompone. */
  useEffect(() => {
    if (!drag.current) liveT.current = null;
    if (stroke.current) return;
    updateSprite(onion);
    schedule();
  }, [doc.meta.revision, doc.meta.floating, doc.frame, doc.id, doc.meta.width, onion, onionPrev, onionNext, onionTint, onionSwap, onionOpacity, silhouette, silhouetteOf, normalsKey, doc.layer, updateSprite, schedule]);

  /* La luz: cada cambio de los focos o de sus ajustes repone la vista previa (a lo más una vez por frame). */
  useEffect(() => {
    let id = 0;
    const offRig = onRigChange(() => {
      updateSprite(false);
      schedule();
    });
    const offKeys = installBonesKeys();
    const off = onLightChange(() => {
      if (id) return;
      id = requestAnimationFrame(() => {
        id = 0;
        updateSprite(false);
        schedule();
      });
    });
    return () => {
      off();
      offRig();
      offKeys();
      cancelAnimationFrame(id);
    };
  }, [updateSprite, schedule]);

  /* El polígono a medias se deja si cambia lo que había debajo. */
  useEffect(() => {
    const p = poly.current;
    if (p && (tool !== p.tool || p.doc !== doc.id || p.frame !== doc.frame || p.layer !== doc.layer || p.rev !== doc.meta.revision)) cancelPoly();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, doc.id, doc.frame, doc.layer, doc.meta.revision]);

  /* Polígono a medias: ↩ lo cierra, Esc lo deja y ⌫ o ⌘Z quitan la última esquina. Antes que los atajos de la app. */
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const p = poly.current;
      if (!p || (e.target instanceof HTMLElement && e.target.closest("input,textarea,select,[role=dialog],[role=menu]"))) return;
      if (e.key === "Enter") finishPoly();
      else if (e.key === "Escape") cancelPoly();
      else if (e.key === "Backspace" || ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z")) {
        p.pts.pop();
        if (p.pts.length) schedule();
        else cancelPoly();
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Hormigas: el contorno de la selección avanza (quieto con «reducir movimiento»). */
  const hasSel = !!(doc.meta.selection || doc.meta.floating);
  useEffect(() => {
    if (!hasSel || reducedMotion()) return;
    const id = setInterval(() => {
      antsPhase.current = (antsPhase.current + 1) % 8;
      schedule();
    }, 110);
    return () => clearInterval(id);
  }, [hasSel, schedule]);

  useEffect(() => {
    schedule();
  }, [grid, tool, tileMode, chosenTile, theme, checker, symmetry, tiled, doc.zoom, doc.layer, unit, brushSize, brushImage, schedule]);

  /* Al cambiar de documento, el zoom de referencia es el suyo, y el foco va al lienzo si no estaba en otro sitio. */
  useLayoutEffect(() => {
    lastZoom.current = doc.zoom;
    if (document.activeElement === document.body) view.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

  /* Vista en espejo: se da la vuelta sobre el propio sprite, que no cambia de sitio. */
  const flippedFor = useRef({ id: doc.id, flipped: !!doc.flipped });
  useLayoutEffect(() => {
    const was = flippedFor.current;
    flippedFor.current = { id: doc.id, flipped: !!doc.flipped };
    if (was.id !== doc.id || was.flipped === !!doc.flipped) return;
    const p = pan();
    pans.set(doc.id, { x: size.current.w - p.x - shownSize(doc.meta)[0] * doc.zoom, y: p.y });
    draw(); // ya, para que no se vea un instante fuera de su sitio
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, doc.flipped]);

  /* Otra relación de píxel: se ensancha o se alarga desde el centro de la vista. */
  const ratioFor = useRef({ id: doc.id, ratio: doc.meta.pixel_ratio });
  useLayoutEffect(() => {
    const was = ratioFor.current;
    const now = doc.meta.pixel_ratio;
    ratioFor.current = { id: doc.id, ratio: now };
    if (was.id !== doc.id || String(was.ratio) === String(now)) return;
    const p = pans.get(doc.id);
    if (!p) return; // aún sin colocar: se centra al pintarse
    const { w, h } = size.current;
    const keep = (at: number, mid: number, k: number) => Math.round(mid - (mid - at) * k);
    pans.set(doc.id, { x: keep(p.x, w / 2, now[0] / was.ratio[0]), y: keep(p.y, h / 2, now[1] / was.ratio[1]) });
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, doc.meta.pixel_ratio]);

  /* Espacio: mano temporal. ⌘: mover temporal (el cursor lo anuncia). */
  useEffect(() => {
    const meta = (e: KeyboardEvent) => {
      if (e.key !== "Meta" || !view.current || !hover.current || spaceDown.current || stroke.current || drag.current) return;
      const t = useApp.getState().tool;
      if (TEMP_MOVE.includes(t)) view.current.style.cursor = e.type === "keydown" ? "move" : baseCursor(t);
    };
    window.addEventListener("keydown", meta);
    window.addEventListener("keyup", meta);
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || (e.target as HTMLElement).closest("input,textarea,button,[role=tab],[role=gridcell]")) return;
      if (e.ctrlKey || e.metaKey) return;
      spaceDown.current = true;
      if (view.current) view.current.style.cursor = "grab";
      e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      spaceDown.current = false;
      if (view.current) view.current.style.cursor = "";
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", meta);
      window.removeEventListener("keyup", meta);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  /* Rueda y trackpad: desplazar; pellizco, ⌘ o ⌃ (o la preferencia) hacen zoom. */
  useEffect(() => {
    const el = view.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const zooming = e.ctrlKey || e.metaKey || (useApp.getState().wheelZooms && !e.shiftKey);
      if (zooming) {
        wheelAcc.current += e.deltaY * (e.ctrlKey && !e.metaKey ? 4 : 1);
        if (Math.abs(wheelAcc.current) >= 60) {
          zoomAnchor.current = { x: localX(e.clientX, r), y: e.clientY - r.top };
          zoomStep(wheelAcc.current < 0 ? 1 : -1);
          wheelAcc.current = 0;
        }
        return;
      }
      const p = pan();
      pans.set(docRef.current.id, { x: p.x - (docRef.current.flipped ? -e.deltaX : e.deltaX), y: p.y - e.deltaY });
      schedule();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [pan, schedule]);

  /* ───────────── Puntero ───────────── */

  /** Píxeles de pantalla por píxel fino, a lo ancho y a lo alto. */
  const perFine = (d: Doc): P => {
    const f = d.zoom / d.meta.subdivision;
    return { x: f * d.meta.pixel_ratio[0], y: f * d.meta.pixel_ratio[1] };
  };

  const toFine = (e: React.PointerEvent): P & { sx: number; sy: number } => {
    const r = view.current!.getBoundingClientRect();
    const sx = localX(e.clientX, r);
    const sy = e.clientY - r.top;
    const d = docRef.current;
    const p = pan();
    const f = perFine(d);
    return { x: Math.floor((sx - p.x) / f.x), y: Math.floor((sy - p.y) / f.y), sx, sy };
  };

  /** Punto en píxeles finos con decimales, y píxeles de pantalla por píxel fino. */
  const toFineF = (e: { clientX: number; clientY: number }) => {
    const r = view.current!.getBoundingClientRect();
    const d = docRef.current;
    const p = pan();
    const f = perFine(d);
    return { x: (localX(e.clientX, r) - p.x) / f.x, y: (e.clientY - r.top - p.y) / f.y, f };
  };

  const selectionBox = (d: Doc) => liveT.current ?? d.meta.floating ?? (d.meta.selection ? boxOf(d.meta.selection) : null);

  /** Qué parte de la selección hay bajo el puntero, según la herramienta. */
  const hitAt = (d: Doc, box: Transform, q: P, f: P, t: ToolId): Hit => {
    const hit = hitTest(box, q, f, !!d.meta.floating);
    if (d.meta.floating) return hit;
    if (t === "lasso" || t === "wand") return useApp.getState().selectMode === "replace" && isSelected(d, q) ? { kind: "inside" } : { kind: "outside" };
    return hit.kind === "inside" && t !== "move" && !isSelected(d, q) ? { kind: "outside" } : hit;
  };

  /** Varita: elige por el color que hay en `q`. Fuera del lienzo, deselecciona. */
  const pickColor = (q: P, mode: SelectMode) => {
    const d = docRef.current;
    const w = useApp.getState().wand;
    const p = { x: Math.floor(q.x), y: Math.floor(q.y) };
    if (within(p)) {
      d.engine.select_color(d.layer, d.frame, p.x, p.y, JSON.stringify({
        contiguous: w.contiguous,
        tolerance: w.tolerance,
        diagonal: w.diagonal,
        all_layers: w.allLayers,
        stop_at_grid: w.stopAtGrid,
        cell: useApp.getState().grid.size,
        ...tileOpts(),
      }), mode);
    } else if (mode === "replace") {
      d.engine.deselect();
    }
    refresh(d.id);
    schedule();
  };

  /** Elegir un área (rectángulo, lazo o varita), o mover / escalar / girar lo seleccionado. */
  const beginSelection = (e: React.PointerEvent<HTMLCanvasElement>, t: ToolId, copy: boolean) => {
    const d = docRef.current;
    const st = useApp.getState();
    const ff = toFineF(e);
    const magic = t !== "marquee" ? undefined : magicKeys(e) ? "keys" : st.magicSelect ? "button" : undefined;
    const modeKeys = e.shiftKey || e.altKey;
    const mode: SelectMode = magic === "keys" ? st.selectMode : e.shiftKey && e.altKey ? "intersect" : e.shiftKey ? "add" : e.altKey ? "subtract" : st.selectMode;
    // Con ⌘⇧ siempre empieza otra selección, se pulse donde se pulse.
    const box = magic === "keys" ? null : selectionBox(d);
    const hit = box ? hitAt(d, box, ff, ff.f, t) : null;
    // Manijas, giro y pivote mandan aunque haya ⇧ o ⌥ (que luego restringen el gesto);
    // dentro o fuera, ⇧ / ⌥ con el marco son modos de selección.
    const onFrame = hit?.kind === "handle" || hit?.kind === "rotate" || hit?.kind === "pivot";
    if (box && hit && (onFrame || !(isSelectTool(t) && modeKeys))) {
      if (t === "wand" && hit.kind === "inside" && !d.meta.floating) {
        drag.current = { kind: "tap", start: ff, sx: e.clientX, sy: e.clientY, copy };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      if (hit.kind !== "outside" || t === "move") {
        if (!d.meta.floating && !liftSelection(d, copy)) {
          refresh(d.id);
          return;
        }
        const t0 = readMeta(d.engine).floating;
        if (!t0) return;
        liveT.current = t0;
        drag.current =
          hit.kind === "handle" ? { kind: "scale", index: hit.index, t0 }
          : hit.kind === "rotate" ? { kind: "rotate", a0: angleOf(t0, ff), t0 }
          : hit.kind === "pivot" ? { kind: "pivot", t0 }
          : { kind: "move", start: ff, t0 };
        e.currentTarget.setPointerCapture(e.pointerId);
        updateSprite(false);
        schedule();
        return;
      }
      if (d.meta.floating) commitFloating(d);
    }
    if (!isSelectTool(t)) return;
    if (t === "wand") {
      pickColor(ff, mode);
      return;
    }
    const n = t === "marquee" ? cellOf(d) || step(d) : step(d);
    const start = snapped(ff, n);
    drag.current = t === "lasso"
      ? { kind: "lasso", pts: [start.x, start.y], mode, sx: e.clientX, sy: e.clientY, moved: false }
      : { kind: "select", start, cur: start, n, mode, magic, sx: e.clientX, sy: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    schedule();
  };

  /** Lado de la celda en píxeles finos, si hay que ajustarse a ella; si no, 0. */
  const cellOf = (d: Doc) => {
    const g = useApp.getState().grid;
    return g.snap ? g.size * d.meta.subdivision : 0;
  };

  /** Un punto, a la esquina de celda más cercana, sin salir del lienzo (salvo a una copia del mosaico). */
  const toCorner = (q: P, cell: number): P => {
    const { width, height } = docRef.current.meta;
    const t = tiles();
    const near = (v: number, max: number, free: boolean) => {
      const to = Math.round(v / cell) * cell;
      return free ? to : Math.max(0, Math.min(max - 1, to));
    };
    return { x: near(q.x, width, t.x), y: near(q.y, height, t.y) };
  };

  /**
   * Hasta dónde llega el gesto con el ajuste puesto. Los rectángulos y elipses
   * cubren celdas enteras (por eso también se mueve su principio), las líneas
   * van de esquina a esquina y lo que se mueve se apoya en la rejilla.
   */
  const snapTo = (s: NonNullable<typeof stroke.current>, q: P, square: boolean): P => {
    const { cell, box } = s.snap!;
    if (s.tool === "move") {
      const lean = (at: number, d: number) => (d === 0 ? 0 : Math.round((at + d) / cell) * cell - at);
      return box ? { x: s.start.x + lean(box.x, q.x - s.start.x), y: s.start.y + lean(box.y, q.y - s.start.y) } : q;
    }
    if (s.tool === "line" || s.tool === "gradient") return toCorner(q, cell);
    const a = s.start;
    const c = square
      ? { x: a.x + Math.round((q.x - a.x) / cell) * cell, y: a.y + Math.round((q.y - a.y) / cell) * cell }
      : snapped(q, cell);
    const back = { x: c.x < a.x, y: c.y < a.y };
    const far = cell - 1;
    docRef.current.engine.stroke_anchor(a.x + (back.x ? far : 0), a.y + (back.y ? far : 0));
    return { x: c.x + (back.x ? 0 : far), y: c.y + (back.y ? 0 : far) };
  };

  /** Al píxel (o sub-píxel) en el que cae. */
  const snapped = (q: P, n: number = step(docRef.current)): P => {
    return { x: Math.floor(q.x / n) * n, y: Math.floor(q.y / n) * n };
  };

  const moveSelection = (e: React.PointerEvent<HTMLCanvasElement>, dg: Drag) => {
    const d = docRef.current;
    const ff = toFineF(e);
    const n = step(d);
    if (dg.kind === "select") {
      dg.cur = snapped(ff, dg.n);
      if (Math.hypot(e.clientX - dg.sx, e.clientY - dg.sy) > 3) dg.moved = true;
      if (dg.moved && dg.magic && d.meta.floating) {
        liveT.current = null;
        commitFloating(d);
      }
      return;
    }
    if (dg.kind === "lasso") {
      const evs = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const ce of evs.length ? evs : [e]) {
        const q = snapped(toFineF(ce));
        if (q.x !== dg.pts[dg.pts.length - 2] || q.y !== dg.pts[dg.pts.length - 1]) dg.pts.push(q.x, q.y);
      }
      if (Math.hypot(e.clientX - dg.sx, e.clientY - dg.sy) > 3) dg.moved = true;
      return;
    }
    if (dg.kind === "tap") {
      if (Math.hypot(e.clientX - dg.sx, e.clientY - dg.sy) <= 3) return;
      const lifted = liftSelection(d, dg.copy);
      const t0 = lifted ? readMeta(d.engine).floating : null;
      drag.current = t0 ? { kind: "move", start: dg.start, t0 } : null;
      if (t0) {
        liveT.current = t0;
        moveSelection(e, drag.current!);
      } else {
        refresh(d.id);
      }
      return;
    }
    const t0 = dg.t0;
    if (dg.kind === "move") {
      const cell = cellOf(d);
      // Con el ajuste, el borde cae en la rejilla; si no, se mueve a pasos enteros.
      const by = (at: number, v: number) => (cell && Math.abs(v) >= 1 ? Math.round((at + v) / cell) * cell - at : Math.round(v / n) * n);
      let mx = by(t0.x, ff.x - dg.start.x);
      let my = by(t0.y, ff.y - dg.start.y);
      if (e.shiftKey) {
        if (Math.abs(mx) >= Math.abs(my)) my = 0;
        else mx = 0;
      }
      pendingT.current = { ...t0, x: t0.x + mx, y: t0.y + my, px: t0.px + mx, py: t0.py + my };
    } else if (dg.kind === "scale") {
      pendingT.current = scaleTo(t0, dg.index, ff, (t0.angle === 0 && cellOf(d)) || n, e.shiftKey);
    } else if (dg.kind === "rotate") {
      let a = t0.angle + angleOf(t0, ff) - dg.a0;
      if (e.shiftKey) a = Math.round(a / 15) * 15;
      pendingT.current = { ...t0, angle: normAngle(a) };
    } else {
      const h = n / 2;
      pendingT.current = { ...t0, px: Math.round(ff.x / h) * h, py: Math.round(ff.y / h) * h };
    }
  };

  const endSelection = (dg: Drag) => {
    const d = docRef.current;
    if (dg.kind === "select") {
      const n = dg.n;
      if (dg.moved) {
        const x = Math.min(dg.start.x, dg.cur.x);
        const y = Math.min(dg.start.y, dg.cur.y);
        const [w, h] = [Math.max(dg.start.x, dg.cur.x) + n - x, Math.max(dg.start.y, dg.cur.y) + n - y];
        if (dg.magic) selectObjects(d, x, y, w, h, dg.mode);
        else d.engine.select_rect(x, y, w, h, dg.mode);
      } else if (dg.mode === "replace" && dg.magic !== "keys") {
        d.engine.select_rect(0, 0, 0, 0, "replace"); // un clic deselecciona
      }
    } else if (dg.kind === "lasso") {
      if (dg.moved) d.engine.select_lasso(new Int32Array(dg.pts), step(d) === 1, dg.mode);
      else if (dg.mode === "replace") d.engine.deselect(); // un clic deselecciona
    } else if (dg.kind === "tap") {
      pickColor(dg.start, "replace");
    } else if (pendingT.current) {
      setFloating(d, pendingT.current);
      liveT.current = pendingT.current;
      pendingT.current = null;
    }
    refresh(d.id);
    schedule();
  };

  const inside = (q: P) => q.x >= 0 && q.y >= 0 && q.x < docRef.current.meta.width && q.y < docRef.current.meta.height;

  /** Dentro del sprite o de una de sus copias del modo mosaico. */
  const within = (q: P) => inside(toSprite(q)) && !beyond(q);
  /** Más allá de la última copia, en una dirección en la que se repite. */
  const beyond = (q: P) => {
    const { width: w, height: h } = docRef.current.meta;
    const t = tiles();
    return (t.x && (q.x < -w || q.x >= 2 * w)) || (t.y && (q.y < -h || q.y >= 2 * h));
  };
  /** Un punto de una copia, en el sprite. */
  const toSprite = (q: P): P => {
    const { width: w, height: h } = docRef.current.meta;
    const t = tiles();
    return { x: t.x ? ((q.x % w) + w) % w : q.x, y: t.y ? ((q.y % h) + h) % h : q.y };
  };

  const constrain = (start: P, q: P, t: ToolId): P => {
    const dx = q.x - start.x;
    const dy = q.y - start.y;
    if (t === "line" || t === "gradient") {
      const a = Math.atan2(dy, dx);
      const snap = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.max(Math.abs(dx), Math.abs(dy));
      return { x: start.x + Math.round(Math.cos(snap)) * len, y: start.y + Math.round(Math.sin(snap)) * len };
    }
    const s = Math.max(Math.abs(dx), Math.abs(dy));
    return { x: start.x + Math.sign(dx || 1) * s, y: start.y + Math.sign(dy || 1) * s };
  };

  /** `back`: con el botón derecho, la tinta de sombreado va al revés. `pressure`: la del lápiz, si es de una tableta. */
  const settings = (t: ToolId, color: string, color2 = color, back = false, pressure: number | null = null) => {
    const st = useApp.getState();
    return JSON.stringify({
      tool: t,
      color: withAlpha(color),
      size: SHAPES.includes(t) ? 1 : st.brushSize,
      shape: st.brushShape,
      angle: st.brushAngle,
      unit: docRef.current.meta.subdivision === 1 ? "pixel" : st.unit,
      pixel_perfect: st.pixelPerfect && !st.brushImage,
      filled: t === "contour" || t === "polygon" ? st.closedFilled : st.filled,
      radius: t === "rectangle" ? st.cornerRadius : 0,
      opacity: st.toolOpacity,
      ink: st.ink,
      ...(st.ink === "shade" && { ramp: rampOf(docRef.current, st.fg).colors, back }),
      pen: pressure === null ? null : penSettings(pressure),
      ...tileSettings(),
      ...(t === "gradient"
        ? { color2: st.gradient.toTransparent ? "#00000000" : withAlpha(color2), radial: st.gradient.radial, dither: st.gradient.dither }
        : { ...mirrors(), ...tileOpts() }),
    });
  };

  /**
   * Ejes de simetría en medios píxeles (x2), o null si están apagados. (cx, cy)
   * es donde se cruzan, por donde pasan las diagonales; con ellas, sus marcas
   * también están aunque los otros dos ejes se apaguen.
   */
  const axes = () => {
    const st = useApp.getState();
    const m = docRef.current.meta;
    const pw = m.width / m.subdivision;
    const ph = m.height / m.subdivision;
    const clamp = (v: number | null, max: number) => (v === null || v < 0 || v > max * 2 ? max : v);
    const { h, v, down, up } = st.symmetry;
    const diagonal = down || up ? { down, up } : null;
    const cx = clamp(st.symmetry.x, pw);
    let cy = clamp(st.symmetry.y, ph);
    if (diagonal) {
      // Para que los reflejos caigan en píxeles (o sub-píxeles) enteros.
      const unit = step(docRef.current) / m.subdivision;
      cy = cx + 2 * unit * Math.round((cy - cx) / 2 / unit);
    }
    return { x: h ? cx : null, y: v ? cy : null, cx, cy, diagonal, markX: h || !!diagonal, markY: v || !!diagonal };
  };
  const mirrors = () => {
    const a = axes();
    const sub = docRef.current.meta.subdivision;
    const fine = (v: number) => Math.round(v * sub);
    return {
      mirror_x: a.x === null ? null : fine(a.x),
      mirror_y: a.y === null ? null : fine(a.y),
      diagonal: a.diagonal && { ...a.diagonal, x: fine(a.cx), y: fine(a.cy) },
    };
  };
  /* ───────────── Polígono ───────────── */

  /** Pinta el polígono; sin `keep`, solo para verlo: en el motor no queda nada. */
  const paintPoly = (keep: boolean): boolean => {
    const p = poly.current!;
    const d = docRef.current;
    const st = useApp.getState();
    const pts = !keep && p.at ? [...p.pts, p.at] : p.pts;
    try {
      d.engine.stroke_begin(d.layer, d.frame, settings(p.tool, p.which === "bg" ? st.bg : st.fg, undefined, p.which === "bg"), pts[0].x, pts[0].y);
      d.engine.stroke_path(new Int32Array(pts.flatMap((q) => [q.x, q.y])));
      if (keep) d.engine.stroke_end();
      else {
        updateSprite(false);
        d.engine.stroke_cancel();
      }
      return true;
    } catch (err) {
      poly.current = null;
      say(String((err as Error).message ?? err));
      return false;
    }
  };

  const cancelPoly = () => {
    poly.current = null;
    updateSprite(false);
    schedule();
  };

  const finishPoly = () => {
    const p = poly.current;
    if (!p) return;
    if (p.pts.length < 2) return cancelPoly();
    // Con Intro, la curva se queda como se ve.
    if (p.tool === "curve" && p.pts.length === 2 && p.at) p.pts.push(p.at);
    paintPoly(true);
    poly.current = null;
    refresh(docRef.current.id);
    schedule();
  };

  /** El punto al que va la siguiente esquina. */
  const polyPoint = (q: P, shift: boolean): P => {
    const p = poly.current;
    if (p?.tool === "curve" && p.pts.length > 1) return { x: q.x, y: q.y }; // el doblez va libre
    const last = p?.pts.at(-1);
    const to = last && shift ? constrain(last, q, "line") : q;
    const cell = cellOf(docRef.current);
    return cell ? toCorner(to, cell) : { x: to.x, y: to.y };
  };

  const sameUnit = (a: P, b: P) => {
    const n = step(docRef.current);
    return Math.floor(a.x / n) === Math.floor(b.x / n) && Math.floor(a.y / n) === Math.floor(b.y / n);
  };

  const polyDown = (e: React.PointerEvent<HTMLCanvasElement>, q: P & { sx: number; sy: number }, which: "fg" | "bg", tool: "polygon" | "curve") => {
    let d = docRef.current;
    const p = poly.current;
    if (!p) {
      if (d.meta.floating) commitFloating(d);
      d = activeDoc() ?? d;
      const at = polyPoint(q, false);
      poly.current = { tool, pts: [at], at: null, which, doc: d.id, frame: d.frame, layer: d.layer, rev: d.engine.revision(), down: null };
      // Si en la capa no se puede pintar, se dice ya.
      if (!paintPoly(false)) return;
      say(tool === "curve" ? "Arrastra hasta el final de la curva. Esc la cancela" : "Clic en cada esquina. Doble clic o ↩ lo cierra; Esc lo cancela");
    } else if (p.tool === "curve") {
      // Sin arrastrar: un clic pone el final y otro, el doblez.
      const at = polyPoint(q, e.shiftKey);
      if (p.pts.length === 1 && sameUnit(at, p.pts[0])) return;
      p.pts.push(at);
      if (p.pts.length > 2) return finishPoly();
      p.at = at;
      say(BEND);
      schedule();
      return;
    } else {
      // El clic derecho lo cierra, si no es con el que se empezó.
      if (which === "bg" && p.which === "fg") return finishPoly();
      const at = polyPoint(q, e.shiftKey);
      // Sobre la primera esquina, o dos veces en la última: se cierra.
      const n = step(d);
      const f = perFine(d);
      const o = pan();
      const mid = (v: number) => (Math.floor(v / n) + 0.5) * n;
      const near = (c: P) => sameUnit(c, at) || Math.hypot(o.x + mid(c.x) * f.x - q.sx, o.y + mid(c.y) * f.y - q.sy) <= 6;
      if (near(p.pts[0]) || near(p.pts[p.pts.length - 1])) return finishPoly();
      p.pts.push(at);
    }
    poly.current!.down = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
    schedule();
  };

  /** Soltar lejos de donde se pulsó: esa línea se arrastró, y acaba aquí. */
  const polyUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = poly.current;
    const from = p?.down;
    if (!p || !from) return;
    p.down = null;
    if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < 6) return;
    const at = polyPoint(toFine(e), e.shiftKey);
    if (sameUnit(at, p.pts[p.pts.length - 1])) return;
    p.pts.push(at);
    if (p.tool === "curve") {
      p.at = at;
      say(BEND);
    }
    schedule();
  };

  /** Arrastrar un eje: las marcas están fuera del sprite, junto a su borde. */
  const axisDrag = useRef<null | "x" | "y">(null);
  const axisAt = (sx: number, sy: number): null | "x" | "y" => {
    const st = useApp.getState();
    if (!DRAW.includes(st.tool)) return null;
    const a = axes();
    const p = pan();
    const z = docRef.current.zoom;
    const m = docRef.current.meta;
    const [W, H] = shownSize(m).map((v) => v * z);
    const [rx, ry] = m.pixel_ratio;
    if (a.markX && Math.abs(sx - (p.x + (a.cx / 2) * z * rx)) <= 7 && (sy < p.y && sy > p.y - 16 || sy > p.y + H && sy < p.y + H + 16)) return "x";
    if (a.markY && Math.abs(sy - (p.y + (a.cy / 2) * z * ry)) <= 7 && (sx < p.x && sx > p.x - 16 || sx > p.x + W && sx < p.x + W + 16)) return "y";
    return null;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const q = toFine(e);
    const st = useApp.getState();
    const d = docRef.current;
    e.currentTarget.focus({ preventScroll: true });
    if (e.button === 1 || st.tool === "hand" || spaceDown.current) {
      const p = pan();
      panning.current = { sx: e.clientX, sy: e.clientY, px: p.x, py: p.y };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.style.cursor = "grabbing";
      return;
    }
    if (e.button !== 0 && e.button !== 2) return;
    const ax = e.button === 0 ? axisAt(q.sx, q.sy) : null;
    if (ax) {
      axisDrag.current = ax;
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const which = e.button === 2 ? "bg" : "fg";
    let t = st.tool;
    holdUsed();
    if (t === "bones" && e.button === 0 && bonesV.begin(d, toFineF(e), e.altKey)) {
      e.currentTarget.setPointerCapture(e.pointerId);
      schedule();
      return;
    }
    if (t === "light" && e.button === 0 && lightV.begin(d, toFineF(e), e.altKey)) {
      e.currentTarget.setPointerCapture(e.pointerId);
      schedule();
      return;
    }
    if (e.altKey && (DRAW.includes(t) || t === "gradient")) t = "pipette"; // ⌥ = cuentagotas temporal
    // ⌘ = mover temporal (sin copiar: la copia es ⌘ con Mover o Selección).
    const tempMove = e.metaKey && e.button === 0 && TEMP_MOVE.includes(t);
    if (tempMove) t = "move";
    if (t === "zoom") {
      zoomAnchor.current = { x: q.sx, y: q.sy };
      zoomStep(e.altKey || e.button === 2 ? -1 : 1);
      return;
    }
    if (t === "pipette") {
      if (!within(q)) return;
      const at = toSprite(q);
      // En modo tiles, sobre una capa de tiles, elige el tile de la celda.
      if (st.tileMode === "tiles" && pickTile(at.x, at.y)) return;
      if (pickDirection(d, at.x, at.y)) return;
      const hex = d.engine.pick(d.frame, at.x, at.y);
      if (hex.endsWith("00")) {
        say("Ahí no hay color: es transparente");
        return;
      }
      setColor(which, hex);
      return;
    }
    if (st.playing) useApp.setState({ playing: false });
    // En modo tiles, lo que no sirve se dice (salvo mover las referencias).
    if (tileBlocked(st.tileMode, d, t) && !(t === "move" && guides.cursor(d, toFineF(e)))) {
      say(TILE_BLOCKED);
      return;
    }
    if (isSelectTool(t) && e.button !== 0) return;
    if (e.button === 0 && t === "move" && guides.begin(d, toFineF(e))) {
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button === 0 && (isSelectTool(t) || (t === "move" && (d.meta.selection || d.meta.floating)))) {
      beginSelection(e, t, !tempMove && (e.metaKey || e.ctrlKey));
      return;
    }
    const color = which === "bg" ? st.bg : st.fg;
    if (t === "bucket") {
      if (!within(q)) return;
      try {
        d.engine.fill_with(d.layer, d.frame, q.x, q.y, withAlpha(color), JSON.stringify({
          contiguous: st.contiguous,
          tolerance: st.tolerance,
          diagonal: st.fillDiagonal,
          all_layers: st.fillAllLayers,
          stop_at_grid: st.fillStopAtGrid,
          cell: st.grid.size,
          opacity: st.toolOpacity,
          ...tileOpts(),
          ...tileSettings(),
        }));
      } catch (err) {
        say(String((err as Error).message ?? err));
      }
      refresh(d.id);
      return;
    }
    // Lápiz, borrador y formas.
    if (DRAW.includes(t) && !poly.current && beyond(q)) return;
    if (st.ink === "shade" && DRAW.includes(t) && t !== "eraser" && !rampReady(d)) return;
    if (t === "polygon" || t === "curve") {
      polyDown(e, q, which, t);
      return;
    }
    const shape = t === "line" || t === "rectangle" || t === "ellipse" || t === "gradient" || t === "move";
    const cell = shape ? cellOf(d) : 0;
    let start: P = q;
    let snap: Snap | undefined;
    if (cell) {
      snap = { cell };
      if (t === "move") {
        const r = d.engine.content_rect(targets(d), d.frame, d.frame);
        if (r.length) snap.box = { x: r[0], y: r[1] };
      } else {
        start = t === "line" || t === "gradient" ? toCorner(q, cell) : snapped(q, cell);
      }
    }
    if (t === "pencil" && smoothing(d)) {
      const add = smoothGesture(d, q);
      const target = e.currentTarget;
      target.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => { const p = toFine(ev as unknown as React.PointerEvent); add(p.x, p.y); };
      const up = () => { target.removeEventListener("pointermove", move); target.removeEventListener("pointerup", up); target.removeEventListener("pointercancel", up); };
      target.addEventListener("pointermove", move);
      target.addEventListener("pointerup", up);
      target.addEventListener("pointercancel", up);
      return;
    }
    const pressure = t === "pencil" || t === "eraser" ? penBegin(e.nativeEvent) : null;
    try {
      if (e.shiftKey && (t === "pencil" || t === "eraser") && lastPoint.current) {
        // ⇧ + clic: línea recta desde el último punto.
        loadBrush(d);
        d.engine.stroke_begin(d.layer, d.frame, settings(t, color, undefined, which === "bg"), lastPoint.current.x, lastPoint.current.y);
        d.engine.stroke_move(new Int32Array([q.x, q.y]));
        d.engine.stroke_end();
        lastPoint.current = q;
        refresh(d.id);
        return;
      }
      if (t === "move") {
        d.engine.move_begin(targets(d), d.frame, ...editFrames(d), d.meta.subdivision > 1 && (st.unit === "subpixel" || cell > 0), q.x, q.y);
        tellSkipped(d);
      } else {
        if (t === "pencil" || t === "eraser") loadBrush(d);
        d.engine.stroke_begin(d.layer, d.frame, settings(t, color, which === "bg" ? st.fg : st.bg, which === "bg", pressure), start.x, start.y);
      }
    } catch (err) {
      say(String((err as Error).message ?? err));
      return;
    }
    stroke.current = { pending: [], start, end: start, tool: t, shape, snap, press: pressure === null ? null : [] };
    if (snap && (t === "rectangle" || t === "ellipse")) {
      // Un clic ya llena la celda.
      const p = snapTo(stroke.current, start, false);
      stroke.current.pending.push(p.x, p.y);
    }
    lastPoint.current = q;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSprite(false);
    schedule();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const q = toFine(e);
    const nv = useNormals.getState();
    // En la vista iluminada, la luz de prueba sigue al ratón.
    if (nv.view === "lit" && (nv.light.x !== q.x || nv.light.y !== q.y)) useNormals.setState((s) => ({ light: { ...s.light, x: q.x, y: q.y }, key: s.key + 1 }));
    if (panning.current) {
      const pn = panning.current;
      pans.set(docRef.current.id, { x: pn.px + (docRef.current.flipped ? pn.sx - e.clientX : e.clientX - pn.sx), y: pn.py + e.clientY - pn.sy });
      schedule();
      return;
    }
    if (axisDrag.current) {
      const m = docRef.current.meta;
      const p = pan();
      const k = axisDrag.current;
      const z = docRef.current.zoom * m.pixel_ratio[k === "x" ? 0 : 1];
      const max = k === "x" ? m.width / m.subdivision : m.height / m.subdivision;
      const v = Math.min(max * 2, Math.max(0, Math.round((2 * ((k === "x" ? q.sx - p.x : q.sy - p.y))) / z)));
      useApp.setState((s) => ({ symmetry: { ...s.symmetry, [k]: v } }));
      schedule();
      return;
    }
    if (guides.move(docRef.current, toFineF(e), e.shiftKey)) {
      schedule();
      return;
    }
    if (bonesV.move(docRef.current, toFineF(e), e.shiftKey)) {
      schedule();
      return;
    }
    if (lightV.move(docRef.current, toFineF(e))) {
      schedule();
      return;
    }
    if (poly.current) poly.current.at = polyPoint(q, e.shiftKey);
    const dg = drag.current;
    if (dg) {
      moveSelection(e, dg);
    } else {
      // Cursor según lo que hay debajo (manija, girar, mover…).
      const t = useApp.getState().tool;
      const box = isSelectTool(t) || t === "move" ? selectionBox(docRef.current) : null;
      const guide = t === "move" && !spaceDown.current ? guides.cursor(docRef.current, toFineF(e)) : null;
      if (guide) {
        e.currentTarget.style.cursor = mirrored(guide, docRef.current.flipped);
      } else if (t === "marquee" && magicKeys(e) && !spaceDown.current) {
        e.currentTarget.style.cursor = "crosshair";
      } else if (box && !spaceDown.current) {
        const ff = toFineF(e);
        const hit = hitAt(docRef.current, box, ff, ff.f, t);
        e.currentTarget.style.cursor = t === "move" && hit.kind === "outside" ? "move" : mirrored(cursorFor(hit, box.angle), docRef.current.flipped);
      } else if (isSelectTool(t) || t === "move") {
        e.currentTarget.style.cursor = t === "move" ? "move" : "crosshair";
      } else if (!spaceDown.current) {
        const ax = axisAt(q.sx, q.sy);
        e.currentTarget.style.cursor = ax === "x" ? "ew-resize" : ax === "y" ? "ns-resize" : e.metaKey && TEMP_MOVE.includes(t) ? "move" : baseCursor(t);
      }
      if (!guide && !spaceDown.current && tileBlocked(useApp.getState().tileMode, docRef.current, e.metaKey && TEMP_MOVE.includes(t) ? "move" : t)) e.currentTarget.style.cursor = "not-allowed";
    }
    if (useApp.getState().tool === "light" && !spaceDown.current) e.currentTarget.style.cursor = lightV.cursor(docRef.current, toFineF(e));
    if (useApp.getState().tool === "bones" && !spaceDown.current) e.currentTarget.style.cursor = bonesV.cursor(docRef.current);
    const s = stroke.current;
    if (s) {
      const raw = s.shape && e.shiftKey ? constrain(s.start, q, useApp.getState().tool) : q;
      const p = s.snap ? snapTo(s, raw, e.shiftKey) : raw;
      // Eventos agrupados: el motor recibe todos los puntos intermedios.
      const evs = !s.shape && e.nativeEvent.getCoalescedEvents ? e.nativeEvent.getCoalescedEvents() : [];
      if (evs.length > 1) {
        const r = view.current!.getBoundingClientRect();
        const pp = pan();
        const f = perFine(docRef.current);
        for (const ce of evs) {
          s.pending.push(Math.floor((localX(ce.clientX, r) - pp.x) / f.x), Math.floor((ce.clientY - r.top - pp.y) / f.y));
          s.press?.push(penMove(ce));
        }
      } else {
        s.pending.push(p.x, p.y);
        s.press?.push(penMove(e.nativeEvent));
      }
      s.end = p;
      lastPoint.current = q;
    }
    hover.current = within(q) ? { x: q.x, y: q.y } : null;
    const h = hover.current && toSprite(hover.current);
    const prevH = useApp.getState().hover;
    if (h?.x !== prevH?.x || h?.y !== prevH?.y) useApp.setState({ hover: h });
    schedule();
  };

  const endStroke = () => {
    if (axisDrag.current) {
      axisDrag.current = null;
      return;
    }
    if (panning.current) {
      panning.current = null;
      if (view.current) view.current.style.cursor = spaceDown.current ? "grab" : "";
      return;
    }
    if (guides.end() || lightV.end() || bonesV.end(docRef.current)) return;
    const dg = drag.current;
    if (dg) {
      drag.current = null;
      endSelection(dg);
      return;
    }
    const s = stroke.current;
    if (!s) return;
    const d = docRef.current;
    if (s.pending.length) sendStroke(d, s);
    d.engine.stroke_end();
    if (s.press) penEnd();
    stroke.current = null;
    if (s.tool === "gradient" && s.end.x === s.start.x && s.end.y === s.start.y) say("Arrastra para pintar el degradado");
    refresh(d.id);
  };

  const cursor = tileBlocked(tileMode, doc, tool) ? "not-allowed" : baseCursor(tool);
  const pwx = doc.meta.width / sub;
  const phx = doc.meta.height / sub;

  return (
    <div ref={wrap} className="relative min-h-0 min-w-0 flex-1 overflow-hidden border-l border-border bg-canvas-backdrop">
      <canvas
        ref={view}
        tabIndex={0}
        role="img"
        data-canvas
        aria-label={`Lienzo de ${doc.name}: ${pwx}×${phx} píxeles${sub > 1 ? `, cada uno de ${sub}×${sub} sub-píxeles` : ""}${doc.meta.pixel_ratio[0] === doc.meta.pixel_ratio[1] ? "" : `, de relación ${doc.meta.pixel_ratio.join(":")}`}, frame ${doc.frame + 1} de ${doc.meta.frames.length}${doc.flipped ? ", vista en espejo" : ""}${silhouette ? ", en silueta" : ""}`}
        className="absolute inset-0 size-full touch-none outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
        style={{ cursor, transform: doc.flipped ? "scaleX(-1)" : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => {
          polyUp(e);
          endStroke();
        }}
        onPointerCancel={endStroke}
        onPointerLeave={() => {
          hover.current = null;
          if (poly.current) poly.current.at = null;
          useApp.setState({ hover: null });
          schedule();
        }}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
}
