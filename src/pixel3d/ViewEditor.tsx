/** El lienzo de una vista: lápiz, borrador, bote, cuentagotas, línea, rectángulo y formas. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { FACES, commitView, faceBuffer, push, setP3, touchHover, useP3, type Session } from "./model";
import { erase, floodFill, hexToRgba, lineCells, paint, pick, rectCells, rgbaToHex, type Cell } from "./draw";
import { say } from "../state/store";

const MAX_PX = 340;

interface Drag {
  tool: Session["tool"];
  start: Cell;
  last: Cell;
  before: Uint8Array | null;
  work: Uint8ClampedArray;
  changed: boolean;
}

export function ViewEditor({ s }: { s: Session }) {
  const rev = useP3((x) => x.rev);
  const { w, h, drawn, base } = useMemo(() => {
    const f = faceBuffer(s, s.face);
    return { w: f.w, h: f.h, drawn: f.drawn, base: f.buf };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, s.face, rev]);
  const cell = Math.max(2, Math.min(24, Math.floor(MAX_PX / Math.max(w, h))));
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const [cursor, setCursor] = useState<Cell | null>(null);
  const [preview, setPreview] = useState<Cell[]>([]);
  const face = FACES[s.face];

  const draw = (buf: Uint8ClampedArray, over: Cell[] = []) => {
    const c = canvas.current;
    if (!c) return;
    const g = c.getContext("2d")!;
    const img = new ImageData(new Uint8ClampedArray(buf), w, h);
    if (over.length) {
      const [r, gr, b] = hexToRgba(s.tool === "eraser" || (s.tool === "shape" && s.shapeErase) ? "#ff3b3b" : s.color);
      for (const [x, y] of over) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4;
        img.data.set([r, gr, b, 200], i);
      }
    }
    g.putImageData(img, 0, 0);
  };
  useEffect(() => draw(base), [base, s.tool]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => draw(drag.current?.work ?? base, preview), [preview]); // eslint-disable-line react-hooks/exhaustive-deps

  const inside = ([x, y]: Cell) => x >= 0 && y >= 0 && x < w && y < h;
  const clamp = ([x, y]: Cell): Cell => [Math.min(w - 1, Math.max(0, x)), Math.min(h - 1, Math.max(0, y))];

  const hover = (c: Cell | null) => {
    const cur = s.hover;
    if (!c || !inside(c)) {
      if (cur) { s.hover = null; touchHover(); }
      return;
    }
    if (!cur || cur.face !== s.face || cur.col !== c[0] || cur.row !== c[1]) {
      s.hover = { face: s.face, col: c[0], row: c[1] };
      touchHover();
    }
  };

  const stampOne = (d: Drag, c: Cell) => {
    const col = hexToRgba(s.color);
    if (s.tool === "pencil") d.changed = paint(d.work, w, h, c, col, s.colorOnly) || d.changed;
    else if (s.tool === "eraser") d.changed = erase(d.work, w, h, c) || d.changed;
  };

  const begin = (c: Cell) => {
    if (!inside(c)) return;
    if (s.tool === "picker") {
      const p = pick(base, w, h, c);
      if (p && p[3] > 0) setP3({ color: rgbaToHex(p) });
      else say("Esa celda está vacía: no tiene color que tomar");
      return;
    }
    if (s.tool === "shape" && s.face !== 0) {
      say("Las formas se arrastran sobre el frente");
      return;
    }
    if (s.tool === "eraser" && s.colorOnly) {
      say("Con «Solo color» no se borra: la forma no cambia");
      return;
    }
    const d: Drag = { tool: s.tool, start: c, last: c, before: s.voxel.view(s.face) ?? null, work: new Uint8ClampedArray(base), changed: false };
    drag.current = d;
    if (s.tool === "pencil" || s.tool === "eraser") {
      stampOne(d, c);
      draw(d.work);
    } else if (s.tool === "fill") {
      d.changed = floodFill(d.work, w, h, c, hexToRgba(s.color), s.colorOnly);
      draw(d.work);
    } else {
      setPreview(previewOf(d, c));
    }
  };

  const previewOf = (d: Drag, c: Cell): Cell[] => {
    if (d.tool === "line") return lineCells(d.start, c);
    if (d.tool === "rect") return rectCells(d.start, c, s.rectFilled);
    if (d.tool === "shape") return rectCells(d.start, c, false);
    return [];
  };

  const move = (c: Cell) => {
    const d = drag.current;
    if (!d) return;
    if (d.tool === "pencil" || d.tool === "eraser") {
      for (const p of lineCells(d.last, c)) stampOne(d, p);
      d.last = c;
      draw(d.work);
    } else if (d.tool === "line" || d.tool === "rect" || d.tool === "shape") {
      d.last = c;
      setPreview(previewOf(d, c));
    }
  };

  const end = (c: Cell) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    setPreview([]);
    const col = hexToRgba(s.color);
    if (d.tool === "line") {
      for (const p of lineCells(d.start, c)) d.changed = paint(d.work, w, h, p, col, s.colorOnly) || d.changed;
      const same = d.start[0] === c[0] && d.start[1] === c[1];
      if (d.changed) commitView(s.face, d.before, new Uint8Array(d.work), "Línea", same || s.colorOnly ? undefined : { line: [d.start[0], d.start[1], c[0], c[1]] });
    } else if (d.tool === "rect") {
      for (const p of rectCells(d.start, c, s.rectFilled)) d.changed = paint(d.work, w, h, p, col, s.colorOnly) || d.changed;
      if (d.changed) commitView(s.face, d.before, new Uint8Array(d.work), "Rectángulo");
    } else if (d.tool === "shape") {
      const x = Math.min(d.start[0], c[0]);
      const y = Math.min(d.start[1], c[1]);
      const rect = new Int32Array([x, y, Math.abs(c[0] - d.start[0]) + 1, Math.abs(c[1] - d.start[1]) + 1]);
      const { shape, color, shapeErase } = s;
      s.voxel.add_shape(shape, rect, color, shapeErase);
      push({ label: shapeErase ? "Perforar" : "Forma", undo: () => s.voxel.remove_last_shape(), redo: () => s.voxel.add_shape(shape, rect, color, shapeErase) });
      return;
    } else if (d.changed) {
      commitView(s.face, d.before, new Uint8Array(d.work), d.tool === "fill" ? "Bote" : d.tool === "eraser" ? "Borrar" : "Lápiz");
    } else {
      draw(base);
    }
  };

  const cellAt = (e: { clientX: number; clientY: number }): Cell => {
    const r = canvas.current!.getBoundingClientRect();
    return [Math.floor((e.clientX - r.left) / cell), Math.floor((e.clientY - r.top) / cell)];
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step) {
      e.preventDefault();
      const c = clamp([(cursor?.[0] ?? 0) + step[0], (cursor?.[1] ?? 0) + step[1]]);
      setCursor(c);
      hover(c);
      if (drag.current && drag.current.tool !== "pencil" && drag.current.tool !== "eraser") move(c);
      else if (drag.current) move(c);
    } else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      const c = cursor ?? [0, 0];
      setCursor(c);
      const two = s.tool === "line" || s.tool === "rect" || s.tool === "shape";
      if (drag.current) end(c);
      else {
        begin(c);
        if (!two) end(c);
      }
    } else if (e.key === "Escape" && drag.current) {
      e.stopPropagation();
      drag.current = null;
      setPreview([]);
      draw(base);
    }
  };

  const grid = cell >= 6 ? { backgroundImage: "linear-gradient(to right, var(--px-pixel-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--px-pixel-grid) 1px, transparent 1px)", backgroundSize: `${cell}px ${cell}px` } : undefined;

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative" style={{ width: w * cell, height: h * cell }}>
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ backgroundImage: "repeating-conic-gradient(var(--px-checker-a) 0% 25%, var(--px-checker-b) 0% 50%)", backgroundSize: "16px 16px" }}
        />
        <canvas
          ref={canvas}
          width={w}
          height={h}
          tabIndex={0}
          role="application"
          aria-label={`Lienzo de la vista ${face.name}, ${w} por ${h} celdas. Flechas para moverte, Espacio para usar la herramienta.`}
          data-testid="p3-view"
          data-face={face.key}
          data-drawn={drawn}
          className="relative block cursor-crosshair touch-none outline-offset-2 focus-visible:outline-2 focus-visible:outline-(--px-focus)"
          style={{ width: w * cell, height: h * cell, imageRendering: "pixelated", opacity: drawn ? 1 : 0.55 }}
          onPointerDown={(e) => {
            e.currentTarget.focus();
            e.currentTarget.setPointerCapture(e.pointerId);
            begin(cellAt(e));
          }}
          onPointerMove={(e) => {
            const c = cellAt(e);
            hover(c);
            move(clamp(c));
          }}
          onPointerUp={(e) => end(clamp(cellAt(e)))}
          onPointerCancel={() => { drag.current = null; setPreview([]); draw(base); }}
          onPointerLeave={() => !drag.current && hover(null)}
          onBlur={() => hover(null)}
          onKeyDown={onKeyDown}
        />
        {grid && <div aria-hidden className="pointer-events-none absolute inset-0" style={grid} />}
        {cursor && (
          <div aria-hidden className="pointer-events-none absolute border-2 border-(--px-focus)" style={{ left: cursor[0] * cell, top: cursor[1] * cell, width: cell, height: cell }} />
        )}
      </div>
      <p className="text-sm text-text-muted" data-testid="p3-view-state">
        {drawn ? "Dibujada" : "Automática: sigue a las demás vistas hasta que dibujes en ella"}
      </p>
    </div>
  );
}
