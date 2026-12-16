import { Link } from '@tanstack/react-router';
import { ArrowRight, Trash2, X } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

import type { ProjectSummary } from '@/api/provider';
import { ItemPicker } from '@/components/editor/ItemPicker';
import { Button } from '@/components/ui/button';
import { ItemLink, PriorityBadge, StatusBadge, TypeBadge } from '@/features/backlog/Badges';
import {
  acceptanceProgress,
  bareItemId,
  linkKindName,
  projectKeyOf,
} from '@/features/backlog/item-meta';
import { ItemBody } from '@/features/backlog/ItemBody';
import { useItem } from '@/features/backlog/queries';

import { dependencyProblem, type GraphEdge, type ProjectGraph } from './model';

type PanelProps = {
  graph: ProjectGraph;
  project: ProjectSummary | undefined;
  projectKey: string;
  canWrite: boolean;
  /** A write is in flight: one at a time, so every one carries a fresh `rev`. */
  busy: boolean;
  onSelect: (id: string) => void;
  onClose: () => void;
  onConnect: (from: string, to: string) => void;
  onDisconnect: (from: string, to: string) => void;
};

function PanelFrame({
  label,
  title,
  onClose,
  children,
}: {
  label: string;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <aside
      aria-label={label}
      className="absolute inset-y-0 right-0 z-10 flex w-96 max-w-full flex-col rounded-r-lg border border-border bg-card shadow-overlay"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
        {title}
        <Button variant="ghost" size="icon-sm" aria-label="Close the panel" onClick={onClose}>
          <X aria-hidden="true" className="h-4 w-4" />
        </Button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto p-4 text-sm">{children}</div>
    </aside>
  );
}

/** One related item: select it on the graph, or open it when it has no card. */
function Row({
  id,
  graph,
  project,
  projectKey,
  onSelect,
  onRemove,
  removeLabel,
  busy,
}: {
  id: string;
  graph: ProjectGraph;
  project: ProjectSummary | undefined;
  projectKey: string;
  onSelect: (id: string) => void;
  onRemove?: (() => void) | undefined;
  removeLabel?: string;
  busy?: boolean;
}) {
  const item = graph.items.get(id);
  return (
    <li className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {graph.nodes.has(id) ? (
            <button
              type="button"
              className="font-mono text-xs text-accent underline-offset-4 hover:underline"
              onClick={() => {
                onSelect(id);
              }}
            >
              {id}
            </button>
          ) : (
            <ItemLink project={projectKeyOf(id, projectKey)} id={id} className="text-xs" />
          )}
          {item ? (
            <StatusBadge status={item.status} project={project} className="px-1.5 py-0 text-2xs" />
          ) : (
            <span className="text-xs text-muted-foreground">not in this project</span>
          )}
        </div>
        {item ? <p className="truncate text-xs">{item.title}</p> : null}
      </div>
      {onRemove ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={removeLabel}
          title={removeLabel}
          disabled={busy}
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
        </Button>
      ) : null}
    </li>
  );
}

/** The keyboard way to do what dragging between two cards does. */
function AddDependency({
  label,
  projectKey,
  busy,
  check,
  onAdd,
}: {
  label: string;
  projectKey: string;
  busy: boolean;
  check: (id: string) => string | null;
  onAdd: (id: string) => void;
}) {
  const pickerId = useId();
  const [value, setValue] = useState<string | null>(null);
  const problem = value ? check(value) : null;
  return (
    <div className="space-y-1">
      <div className="flex items-end gap-2">
        <ItemPicker
          id={pickerId}
          label={label}
          value={value}
          onChange={setValue}
          projectKey={projectKey}
          types={['story', 'task']}
          className="min-w-0 flex-1"
        />
        <Button
          variant="outline"
          size="sm"
          aria-label={`Add: ${label.toLowerCase()}`}
          disabled={busy || !value || problem !== null}
          onClick={() => {
            if (!value) return;
            onAdd(value);
            setValue(null);
          }}
        >
          Add
        </Button>
      </div>
      {problem ? <p className="text-xs text-destructive">{problem}</p> : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function ItemPanel({ id, ...props }: PanelProps & { id: string }) {
  const { graph, project, projectKey, canWrite, busy, onSelect, onConnect, onDisconnect } = props;
  // The list carries no bodies, so the description is read when a card opens.
  const detail = useItem(projectKey, id);
  const item = graph.items.get(id);
  if (!item) return null;

  const before = [...(graph.blockers.get(id) ?? [])].sort();
  const after = [...graph.blockers].flatMap(([to, from]) => (from.has(id) ? [to] : [])).sort();
  const others = (item.links ?? []).filter(
    (link) => link.kind !== 'blocks' && link.kind !== 'blocked_by',
  );
  const criteria = acceptanceProgress(detail.data?.body);
  const tasks = graph.nodes.get(id)?.tasks;
  const facts: [string, ReactNode][] = [
    ['Parent', item.parent ? <ItemLink project={projectKey} id={item.parent} /> : null],
    ['Milestone', item.milestone ? <ItemLink project={projectKey} id={item.milestone} /> : null],
    ['Assignees', item.assignees?.join(', ')],
    ['Estimate', item.estimate === undefined ? null : `${item.estimate} pts`],
    ['Tasks', tasks && tasks.total > 0 ? `${tasks.done} of ${tasks.total} done` : null],
    ['Criteria', criteria.total > 0 ? `${criteria.checked} of ${criteria.total} met` : null],
  ];

  return (
    <PanelFrame
      label={`Details of ${id}`}
      onClose={props.onClose}
      title={
        <Link
          to="/p/$project/items/$id"
          params={{ project: projectKey, id }}
          className="inline-flex items-center gap-1 text-xs font-medium text-accent underline-offset-4 hover:underline"
        >
          Open {id}
          <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
        </Link>
      }
    >
      <div className="space-y-2">
        <h2 className="text-base font-semibold leading-snug">{item.title}</h2>
        <div className="flex flex-wrap gap-1.5">
          <StatusBadge status={item.status} project={project} />
          <TypeBadge type={item.type} />
          {item.priority ? <PriorityBadge priority={item.priority} /> : null}
        </div>
      </div>

      <dl className="grid grid-cols-[6rem_1fr] gap-y-1 text-xs">
        {facts.map(([name, value]) =>
          value ? (
            <div key={name} className="contents">
              <dt className="text-muted-foreground">{name}</dt>
              <dd>{value}</dd>
            </div>
          ) : null,
        )}
      </dl>

      <Section title="Waits for">
        {before.length > 0 ? (
          <ul className="space-y-1.5">
            {before.map((other) => (
              <Row
                key={other}
                {...{ id: other, graph, project, projectKey, onSelect, busy }}
                removeLabel={`Stop waiting for ${other}`}
                onRemove={canWrite ? () => onDisconnect(other, id) : undefined}
              />
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">Nothing.</p>
        )}
        {canWrite ? (
          <AddDependency
            key={`before-${id}`}
            label="Has to wait for"
            projectKey={projectKey}
            busy={busy}
            check={(other) => dependencyProblem(graph.blockers, other, id)}
            onAdd={(other) => onConnect(other, id)}
          />
        ) : null}
      </Section>

      <Section title="Holds up">
        {after.length > 0 ? (
          <ul className="space-y-1.5">
            {after.map((other) => (
              <Row
                key={other}
                {...{ id: other, graph, project, projectKey, onSelect, busy }}
                removeLabel={`Stop holding up ${other}`}
                onRemove={canWrite ? () => onDisconnect(id, other) : undefined}
              />
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">Nothing.</p>
        )}
        {canWrite ? (
          <AddDependency
            key={`after-${id}`}
            label="Has to finish before"
            projectKey={projectKey}
            busy={busy}
            check={(other) => dependencyProblem(graph.blockers, id, other)}
            onAdd={(other) => onConnect(id, other)}
          />
        ) : null}
      </Section>

      {others.length > 0 ? (
        <Section title="Other relations">
          <ul className="space-y-1 text-xs">
            {others.map((link) => (
              <li key={`${link.kind}:${link.target}`}>
                {linkKindName(link.kind)}{' '}
                <ItemLink project={projectKeyOf(link.target, projectKey)} id={link.target}>
                  {bareItemId(link.target)}
                </ItemLink>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {detail.data?.body ? (
        <ItemBody
          body={detail.data.body}
          path={detail.data.path}
          project={projectKey}
          cacheKey={`${detail.data.path}@${detail.data.rev}`}
        />
      ) : null}
    </PanelFrame>
  );
}

export function EdgePanel({ edge, ...props }: PanelProps & { edge: GraphEdge }) {
  const { graph, project, projectKey, canWrite, busy, onSelect, onClose, onDisconnect } = props;
  return (
    <PanelFrame
      label="Dependency"
      onClose={onClose}
      title={<h2 className="font-semibold">Dependency</h2>}
    >
      <Section title="Finishes first">
        <ul>
          <Row {...{ id: edge.from, graph, project, projectKey, onSelect }} />
        </ul>
      </Section>
      <Section title="Waits for it">
        <ul>
          <Row {...{ id: edge.to, graph, project, projectKey, onSelect }} />
        </ul>
      </Section>
      {edge.implied ? (
        <p className="text-xs text-muted-foreground">
          Other dependencies already imply this one, so it is only drawn while one of its ends is
          selected.
        </p>
      ) : null}
      {canWrite ? (
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            onDisconnect(edge.from, edge.to);
          }}
        >
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          Remove the dependency
        </Button>
      ) : null}
    </PanelFrame>
  );
}
