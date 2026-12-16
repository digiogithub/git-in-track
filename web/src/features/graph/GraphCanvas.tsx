import { CheckCircle2, Maximize2, Minus, Plus } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import type { ProjectSummary } from '@/api/provider';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { ItemLink } from '@/features/backlog/Badges';
import { linkKindName } from '@/features/backlog/item-meta';
import { cn } from '@/lib/cn';

import { GraphCard, type CardState } from './GraphCard';
import { CARD_HEIGHT, CARD_WIDTH, layoutGraph, STUB_HEIGHT, type Point } from './layout';
import { dependencyProblem, reach, type ProjectGraph, type VisibleLane } from './model';
import { useViewport } from './use-viewport';

/** Width of the panel that opens over the right edge of the canvas. */
export const PANEL_WIDTH = 384;
/** The first view never shrinks below this: a tall project scrolls instead. */
const READABLE_ZOOM = 0.7;

type Drag = { id: string; side: 'in' | 'out'; start: Point; end: Point; over: string | null };

type GraphCanvasProps = {
  graph: ProjectGraph;
  lanes: VisibleLane[];
  project: ProjectSummary | undefined;
  projectKey: string;
  selected: string | undefined;
  selectedEdge: string | undefined;
  canWrite: boolean;
  noLaneLabel: string;
  onSelect: (id: string | undefined) => void;
  onSelectEdge: (id: string) => void;
  onToggleFold: (lane: string) => void;
  onConnect: (from: string, to: string) => void;
};

export function GraphCanvas({
  graph,
  lanes,
  project,
  projectKey,
  selected,
  selectedEdge,
  canWrite,
  noLaneLabel,
  onSelect,
  onSelectEdge,
  onToggleFold,
  onConnect,
}: GraphCanvasProps) {
  const frame = useRef<HTMLDivElement>(null);
  const { viewport, panning, startPan, zoomBy, fit, reveal } = useViewport(frame);
  const [hovered, setHovered] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const endDrag = useRef<(() => void) | null>(null);

  const layout = useMemo(() => layoutGraph(lanes, graph.edges), [lanes, graph.edges]);

  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || layout.cards.size === 0) return;
    fitted.current = true;
    fit(layout.width, layout.height, READABLE_ZOOM);
  }, [fit, layout]);

  const show = useCallback(
    (id: string, covered: number) => {
      const box = layout.cards.get(id);
      if (box) reveal({ x: box.x, y: box.y, width: CARD_WIDTH, height: CARD_HEIGHT }, covered);
    },
    [layout, reveal],
  );
  useEffect(() => {
    if (selected) show(selected, PANEL_WIDTH);
  }, [selected, show]);

  // What the card in focus waits for and what waits for it, all the way.
  const focus = drag ? null : (hovered ?? selected ?? null);
  const chain = useMemo(() => {
    if (!focus || !graph.nodes.has(focus)) return null;
    const after = new Map<string, string[]>();
    for (const edge of graph.edges) {
      if (edge.kind !== 'dependency') continue;
      after.set(edge.from, [...(after.get(edge.from) ?? []), edge.to]);
    }
    const before = reach(focus, (id) => graph.blockers.get(id)).add(focus);
    const behind = reach(focus, (id) => after.get(id)).add(focus);
    const near = new Set([...before, ...behind]);
    for (const edge of graph.edges) {
      if (edge.kind !== 'related') continue;
      if (edge.from === focus) near.add(edge.to);
      if (edge.to === focus) near.add(edge.from);
    }
    return { before, behind, near };
  }, [focus, graph]);

  const problemFor = useMemo(() => {
    if (!drag) return null;
    const problems = new Map<string, string>();
    for (const id of layout.cards.keys()) {
      const [from, to] = drag.side === 'out' ? [drag.id, id] : [id, drag.id];
      const problem = id === drag.id ? null : dependencyProblem(graph.blockers, from, to);
      if (problem) problems.set(id, problem);
    }
    return problems;
    // Only the card being dragged from matters, not where the pointer is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.id, drag?.side, graph.blockers, layout]);

  useEffect(() => () => endDrag.current?.(), []);

  const toCanvas = (event: { clientX: number; clientY: number }): Point => {
    const box = frame.current?.getBoundingClientRect();
    return {
      x: (event.clientX - (box?.left ?? 0) - viewport.x) / viewport.zoom,
      y: (event.clientY - (box?.top ?? 0) - viewport.y) / viewport.zoom,
    };
  };

  const onConnectStart = (id: string, side: 'in' | 'out', event: ReactPointerEvent) => {
    const box = layout.cards.get(id);
    if (!box || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = { x: side === 'out' ? box.x + CARD_WIDTH : box.x, y: box.y + CARD_HEIGHT / 2 };
    let over: string | null = null;
    setDrag({ id, side, start, end: toCanvas(event), over });

    const move = (next: PointerEvent) => {
      const card = document
        .elementFromPoint(next.clientX, next.clientY)
        ?.closest('[data-graph-card]');
      over = card?.getAttribute('data-graph-card') ?? null;
      if (over === id) over = null;
      setDrag({ id, side, start, end: toCanvas(next), over });
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keydown', onKey);
      endDrag.current = null;
      setDrag(null);
    };
    const drop = () => {
      stop();
      if (!over) return;
      if (side === 'out') onConnect(id, over);
      else onConnect(over, id);
    };
    const onKey = (key: KeyboardEvent) => {
      if (key.key === 'Escape') stop();
    };
    endDrag.current = stop;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keydown', onKey);
  };
  // The handler closes over the viewport; cards are memoised, so they get a
  // stable function that always calls the latest one.
  const connectStart = useRef(onConnectStart);
  connectStart.current = onConnectStart;
  const stableConnectStart = useCallback(
    (id: string, side: 'in' | 'out', event: ReactPointerEvent) =>
      connectStart.current(id, side, event),
    [],
  );
  const focusCard = useCallback((id: string) => show(id, 0), [show]);

  const cardState = (id: string): CardState => {
    if (drag) {
      if (problemFor?.has(id)) return 'invalid';
      return drag.over === id || drag.id === id ? 'target' : 'plain';
    }
    if (id === selected) return 'selected';
    return chain && !chain.near.has(id) ? 'dimmed' : 'plain';
  };

  return (
    <div className="relative h-full w-full overflow-hidden rounded-lg border border-border bg-background">
      <div
        ref={frame}
        role="group"
        aria-label="Dependency graph"
        className={cn(
          'absolute inset-0 touch-none select-none overflow-hidden bg-[radial-gradient(hsl(var(--border-strong))_1px,transparent_1px)] bg-[length:24px_24px]',
          panning ? 'cursor-grabbing' : 'cursor-grab',
        )}
        style={{ backgroundPosition: `${viewport.x}px ${viewport.y}px` }}
        // Focusing a card off screen makes the browser scroll this box, which
        // would shift everything under the transform; the viewport pans instead.
        onScroll={(event) => {
          event.currentTarget.scrollTop = 0;
          event.currentTarget.scrollLeft = 0;
        }}
        onPointerDown={(event) => {
          const target = event.target as Element;
          if (target.closest('[data-graph-card], a, button, [data-edge]')) return;
          startPan(event);
        }}
      >
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{
            width: layout.width,
            height: layout.height,
            transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
          }}
        >
          {layout.lanes.map((box, index) => {
            const lane = lanes[index];
            if (!lane) return null;
            const name = lane.item?.title ?? noLaneLabel;
            return (
              <section
                key={box.id}
                aria-label={name}
                className="absolute left-0 rounded-lg border border-border bg-surface-muted/60"
                style={{ top: box.y, width: layout.width, height: box.height }}
              >
                <header className="flex h-11 items-center gap-3 px-4 text-sm">
                  <h2 className="max-w-[32rem] truncate font-semibold">{name}</h2>
                  {lane.item ? (
                    <ItemLink project={projectKey} id={lane.item.id} className="text-xs" />
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    {lane.progress.done}/{lane.progress.total}
                  </span>
                  <Progress
                    value={lane.progress.done}
                    max={lane.progress.total}
                    label={`${name}: ${lane.progress.done} of ${lane.progress.total} stories done`}
                    className="w-20"
                    indicatorClassName="bg-[hsl(var(--status-done))]"
                  />
                </header>
                {box.stub ? (
                  <button
                    type="button"
                    aria-expanded={lane.folded === 0}
                    onClick={() => {
                      onToggleFold(lane.id);
                    }}
                    className="absolute flex items-center gap-2 rounded-md border border-dashed border-[hsl(var(--status-done)/0.5)] bg-card px-3 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    style={{
                      left: box.stub.x,
                      top: box.stub.y - box.y,
                      width: CARD_WIDTH,
                      height: STUB_HEIGHT,
                    }}
                  >
                    <CheckCircle2
                      aria-hidden="true"
                      className="h-4 w-4 text-[hsl(var(--status-done))]"
                    />
                    {lane.folded > 0 ? `${lane.folded} finished` : 'Finished items'}
                    <span className="ml-auto underline underline-offset-2">
                      {lane.folded > 0 ? 'Show' : 'Hide'}
                    </span>
                  </button>
                ) : null}
              </section>
            );
          })}

          <svg
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-0 overflow-visible"
            width={layout.width}
            height={layout.height}
          >
            <defs>
              {(['muted', 'accent'] as const).map((tone) => (
                <marker
                  key={tone}
                  id={`graph-arrow-${tone}`}
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="8"
                  markerHeight="8"
                  markerUnits="userSpaceOnUse"
                  orient="auto"
                >
                  <path
                    d="M 0 0 L 8 4 L 0 8 z"
                    className={tone === 'accent' ? 'fill-accent' : 'fill-muted-foreground'}
                  />
                </marker>
              ))}
            </defs>
            {graph.edges.map((edge) => {
              const path = layout.paths.get(edge.id);
              if (!path) return null;
              const dependency = edge.kind === 'dependency';
              const active =
                edge.id === selectedEdge ||
                (chain !== null &&
                  (dependency
                    ? (chain.before.has(edge.from) && chain.before.has(edge.to)) ||
                      (chain.behind.has(edge.from) && chain.behind.has(edge.to))
                    : edge.from === focus || edge.to === focus));
              // An implied dependency adds no information until one of its ends
              // is the question, so it stays out of the picture until then.
              const touched = edge.from === focus || edge.to === focus || edge.id === selectedEdge;
              if (edge.implied && !touched) return null;
              const tone = active ? 'accent' : 'muted';
              return (
                <g
                  key={edge.id}
                  data-edge={edge.id}
                  className={cn(chain && !active && 'opacity-25')}
                >
                  <path
                    d={path}
                    fill="none"
                    strokeWidth={active ? 2 : 1.5}
                    strokeDasharray={dependency ? (edge.implied ? '6 4' : undefined) : '2 5'}
                    strokeLinecap="round"
                    markerEnd={dependency ? `url(#graph-arrow-${tone})` : undefined}
                    className={active ? 'stroke-accent' : 'stroke-muted-foreground'}
                  />
                  {dependency ? (
                    <path
                      d={path}
                      fill="none"
                      strokeWidth={14}
                      stroke="transparent"
                      className="cursor-pointer"
                      pointerEvents="stroke"
                      onClick={() => {
                        onSelectEdge(edge.id);
                      }}
                    >
                      <title>{`${edge.from} blocks ${edge.to}`}</title>
                    </path>
                  ) : (
                    <path
                      d={path}
                      fill="none"
                      strokeWidth={14}
                      stroke="transparent"
                      pointerEvents="stroke"
                    >
                      <title>
                        {`${edge.from}: ${linkKindName(edge.relation ?? 'relates_to').toLowerCase()} ${edge.to}`}
                      </title>
                    </path>
                  )}
                </g>
              );
            })}
          </svg>

          {[...layout.cards].map(([id, box]) => {
            const node = graph.nodes.get(id);
            return node ? (
              <GraphCard
                key={id}
                node={node}
                box={box}
                project={project}
                state={cardState(id)}
                problem={problemFor?.get(id)}
                canConnect={canWrite}
                onSelect={onSelect}
                onHover={setHovered}
                onFocusCard={focusCard}
                onConnectStart={stableConnectStart}
              />
            ) : null;
          })}

          {drag ? (
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute left-0 top-0 overflow-visible"
              width={layout.width}
              height={layout.height}
            >
              <path
                d={`M ${drag.start.x} ${drag.start.y} L ${drag.end.x} ${drag.end.y}`}
                strokeWidth={2}
                strokeDasharray="6 4"
                className={
                  drag.over && problemFor?.has(drag.over) ? 'stroke-destructive' : 'stroke-accent'
                }
              />
            </svg>
          ) : null}
        </div>
      </div>

      <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-md border border-border bg-card p-1 shadow-card">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Zoom out"
          onClick={() => zoomBy(1 / 1.2)}
        >
          <Minus aria-hidden="true" className="h-4 w-4" />
        </Button>
        <span className="w-11 text-center font-mono text-xs text-muted-foreground">
          {Math.round(viewport.zoom * 100)}%
        </span>
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => zoomBy(1.2)}>
          <Plus aria-hidden="true" className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Fit the graph"
          title="Fit the graph"
          onClick={() => fit(layout.width, layout.height)}
        >
          <Maximize2 aria-hidden="true" className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
