import { ListChecks, Lock } from 'lucide-react';
import { memo, type PointerEvent } from 'react';

import type { ProjectSummary } from '@/api/provider';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/features/backlog/Badges';
import { statusCategory, type StatusCategory } from '@/features/backlog/item-meta';
import { cn } from '@/lib/cn';

import { CARD_HEIGHT, CARD_WIDTH, type CardBox } from './layout';
import type { GraphNode } from './model';

const tint: Record<StatusCategory, string> = {
  todo: 'border-[hsl(var(--status-todo)/0.5)]',
  in_progress:
    'border-[hsl(var(--status-in-progress)/0.7)] bg-[linear-gradient(hsl(var(--status-in-progress)/0.08),hsl(var(--status-in-progress)/0.08))]',
  done: 'border-[hsl(var(--status-done)/0.5)] bg-[linear-gradient(hsl(var(--status-done)/0.08),hsl(var(--status-done)/0.08))]',
  cancelled: 'border-dashed border-border-strong',
  unknown: 'border-border-strong',
};

/** Hatched as well as labelled, so a blocked card never depends on its colour. */
const hatched =
  'border-border-strong bg-[repeating-linear-gradient(135deg,transparent_0_7px,hsl(var(--border)/0.6)_7px_11px)]';

export type CardState = 'plain' | 'selected' | 'dimmed' | 'invalid' | 'target';

type GraphCardProps = {
  node: GraphNode;
  box: CardBox;
  project: ProjectSummary | undefined;
  state: CardState;
  /** Why the line being drawn cannot end here. */
  problem?: string | undefined;
  canConnect: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  onFocusCard: (id: string) => void;
  onConnectStart: (id: string, side: 'in' | 'out', event: PointerEvent) => void;
};

export const GraphCard = memo(function GraphCard({
  node,
  box,
  project,
  state,
  problem,
  canConnect,
  onSelect,
  onHover,
  onFocusCard,
  onConnectStart,
}: GraphCardProps) {
  const { item, blocked, waitingFor, tasks } = node;
  const [first, ...rest] = waitingFor;
  const assignees = item.assignees ?? [];

  return (
    <div
      data-graph-card={item.id}
      data-state={state}
      title={problem}
      className={cn(
        'group absolute transition-opacity duration-fast',
        (state === 'dimmed' || state === 'invalid') && 'opacity-35',
      )}
      style={{ left: box.x, top: box.y, width: CARD_WIDTH, height: CARD_HEIGHT }}
      onPointerEnter={() => {
        onHover(item.id);
      }}
      onPointerLeave={() => {
        onHover(null);
      }}
    >
      <button
        type="button"
        aria-pressed={state === 'selected'}
        aria-label={`${item.id} ${item.title}`}
        onClick={() => {
          onSelect(item.id);
        }}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) onFocusCard(item.id);
        }}
        className={cn(
          'flex h-full w-full flex-col gap-1 rounded-md border bg-card p-2.5 text-left text-sm shadow-xs transition-shadow duration-fast hover:shadow-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          blocked ? hatched : tint[statusCategory(project, item.status)],
          item.type === 'task' && 'rounded-lg border-l-4',
          (state === 'selected' || state === 'target') && 'ring-2 ring-accent',
        )}
      >
        <span className="flex w-full items-center justify-between gap-2">
          <span className="truncate font-mono text-xs text-muted-foreground">{item.id}</span>
          {blocked ? (
            <Badge variant="outline" size="sm" className="shrink-0 bg-card">
              Blocked
            </Badge>
          ) : (
            <StatusBadge
              status={item.status}
              project={project}
              className="shrink-0 px-1.5 py-0 text-2xs"
            />
          )}
        </span>
        <span
          className={cn(
            'line-clamp-2 font-medium leading-snug',
            node.finished && 'text-muted-foreground',
          )}
        >
          {item.title}
        </span>
        <span className="mt-auto flex w-full items-center gap-3 text-xs text-muted-foreground">
          {first ? (
            <span
              className="flex items-center gap-1 font-mono"
              title={`Waiting for ${waitingFor.join(', ')}`}
            >
              <Lock aria-hidden="true" className="h-3 w-3" />
              {first}
              {rest.length > 0 ? ` +${rest.length}` : ''}
            </span>
          ) : null}
          {tasks.total > 0 ? (
            <span
              className="flex items-center gap-1"
              title={`${tasks.done} of ${tasks.total} tasks done`}
            >
              <ListChecks aria-hidden="true" className="h-3 w-3" />
              {tasks.done}/{tasks.total}
            </span>
          ) : null}
          {assignees.length > 0 ? (
            <span className="ml-auto truncate" title={assignees.join(', ')}>
              {assignees[0]}
              {assignees.length > 1 ? ` +${assignees.length - 1}` : ''}
            </span>
          ) : null}
        </span>
      </button>

      {canConnect
        ? (['in', 'out'] as const).map((side) => (
            // Pointer only: the panel adds and removes dependencies by keyboard.
            <span
              key={side}
              aria-hidden="true"
              data-handle={side}
              title={
                side === 'out'
                  ? 'Drag to an item that has to wait for this one'
                  : 'Drag to an item this one has to wait for'
              }
              onPointerDown={(event) => {
                onConnectStart(item.id, side, event);
              }}
              className={cn(
                'absolute top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-crosshair touch-none items-center justify-center opacity-0 transition-opacity duration-fast group-hover:opacity-100',
                side === 'in' ? '-left-3' : '-right-3',
              )}
            >
              <span className="h-3 w-3 rounded-full border-2 border-accent bg-card" />
            </span>
          ))
        : null}
    </div>
  );
});
