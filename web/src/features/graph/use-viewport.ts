import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';

export type Viewport = { x: number; y: number; zoom: number };
export type Rect = { x: number; y: number; width: number; height: number };

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 1.6;
const MARGIN = 24;

const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/**
 * Pan and zoom of the canvas: drag the background or scroll to pan, Ctrl or Cmd
 * and scroll (which is also what a trackpad pinch sends) to zoom on the pointer.
 */
export function useViewport(frame: RefObject<HTMLElement>) {
  const [viewport, setViewport] = useState<Viewport>({ x: MARGIN, y: MARGIN, zoom: 1 });
  const [panning, setPanning] = useState(false);
  const stopPan = useRef<(() => void) | null>(null);

  const zoomAt = useCallback((factor: number, px: number, py: number) => {
    setViewport((view) => {
      const zoom = clampZoom(view.zoom * factor);
      const ratio = zoom / view.zoom;
      return { x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio, zoom };
    });
  }, []);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    // React attaches wheel listeners as passive, and a passive one cannot keep
    // the page from scrolling or zooming along.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : 1;
      if (event.ctrlKey || event.metaKey) {
        const box = element.getBoundingClientRect();
        const factor = Math.exp(-event.deltaY * unit * 0.005);
        zoomAt(factor, event.clientX - box.left, event.clientY - box.top);
        return;
      }
      const dx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
      const dy = event.shiftKey && event.deltaX === 0 ? 0 : event.deltaY;
      setViewport((view) => ({ ...view, x: view.x - dx * unit, y: view.y - dy * unit }));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
    };
  }, [frame, zoomAt]);

  useEffect(() => () => stopPan.current?.(), []);

  const startPan = (event: PointerEvent) => {
    if (event.button !== 0) return;
    let last = { x: event.clientX, y: event.clientY };
    const move = (next: globalThis.PointerEvent) => {
      const dx = next.clientX - last.x;
      const dy = next.clientY - last.y;
      last = { x: next.clientX, y: next.clientY };
      setViewport((view) => ({ ...view, x: view.x + dx, y: view.y + dy }));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      stopPan.current = null;
      setPanning(false);
    };
    stopPan.current = stop;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    setPanning(true);
  };

  const zoomBy = (factor: number) => {
    const box = frame.current?.getBoundingClientRect();
    zoomAt(factor, (box?.width ?? 0) / 2, (box?.height ?? 0) / 2);
  };

  /** Fits everything, or only the width when that would end up below `floor`. */
  const fit = useCallback(
    (width: number, height: number, floor = MIN_ZOOM) => {
      const box = frame.current?.getBoundingClientRect();
      if (!box || box.width === 0 || width === 0) return;
      const across = (box.width - MARGIN * 2) / width;
      const down = (box.height - MARGIN * 2) / Math.max(height, 1);
      const whole = Math.min(across, down);
      const zoom = Math.min(1, clampZoom(Math.max(floor, whole < floor ? across : whole)));
      setViewport({ x: Math.max(MARGIN, (box.width - width * zoom) / 2), y: MARGIN, zoom });
    },
    [frame],
  );

  /** Pans just enough to bring a card on screen, clear of the open panel. */
  const reveal = useCallback(
    (rect: Rect, coveredRight = 0) => {
      const box = frame.current?.getBoundingClientRect();
      if (!box || box.width === 0) return;
      const room = box.width - (box.width - coveredRight > 320 ? coveredRight : 0);
      setViewport((view) => {
        const shift = (at: number, size: number, offset: number, space: number) => {
          const start = at * view.zoom + offset;
          const end = start + size * view.zoom;
          if (start < MARGIN) return MARGIN - start;
          if (end > space - MARGIN) return space - MARGIN - end;
          return 0;
        };
        const dx = shift(rect.x, rect.width, view.x, room);
        const dy = shift(rect.y, rect.height, view.y, box.height);
        return dx === 0 && dy === 0 ? view : { ...view, x: view.x + dx, y: view.y + dy };
      });
    },
    [frame],
  );

  return { viewport, panning, startPan, zoomBy, fit, reveal };
}
