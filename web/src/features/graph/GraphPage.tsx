import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { ProviderError, type Item, type ItemFilter } from '@/api/provider';
import { useProvider } from '@/api/provider-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components/ui/toast';
import { backlogKeys, useBacklogEvents, useItems, useProject } from '@/features/backlog/queries';
import { cn } from '@/lib/cn';

import { GraphCanvas } from './GraphCanvas';
import { EdgePanel, ItemPanel } from './GraphPanel';
import { addDependency, invert, linkPatch, removeDependency, type LinkChange } from './links';
import { buildGraph, dependencyProblem, visibleLanes, type GroupBy } from './model';
import type { GraphSearch } from './search';

const PAGE_SIZE = 200;

/** Every item the graph can name: cards, the lanes they sit in, their blockers. */
function useGraphItems(projectKey: string) {
  const filter = useMemo<ItemFilter>(
    () => ({
      project: projectKey,
      type: ['epic', 'story', 'task', 'milestone'],
      limit: PAGE_SIZE,
      sort: 'id',
      order: 'asc',
    }),
    [projectKey],
  );
  const query = useItems(filter);
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query;
  // A dependency on a page that has not arrived would look like none at all, so
  // the graph reads all of them before it draws.
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  return { items, error: query.error, loading: query.isPending || hasNextPage };
}

function FilterChip({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-full border border-border px-2.5 text-xs text-muted-foreground transition-colors duration-fast hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active && 'border-accent bg-accent-subtle text-foreground',
      )}
    >
      {label}
      <span className="font-mono">{count}</span>
    </button>
  );
}

/**
 * The project graph (`/p/$project/graph`, story GIT-US-0223): stories as cards
 * in one lane per epic or milestone, left to right by dependency, with an arrow
 * from each item to the ones that wait for it. Dependencies are edited here and
 * stored as ordinary `links` in the item files.
 */
export function GraphPage() {
  const params = useParams({ strict: false });
  const projectKey = params.project ?? '';
  const search = useSearch({ from: '/p/$project/graph' });
  const navigate = useNavigate();
  const provider = useProvider();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canWrite = provider.capabilities.write;

  useBacklogEvents(projectKey);
  const project = useProject(projectKey).data;
  const { items, error, loading } = useGraphItems(projectKey);

  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set());
  const groupId = useId();
  const [edgeId, setEdgeId] = useState<string>();

  const groupBy: GroupBy = search.group ?? 'epic';
  const tasks = search.tasks === true;
  const finishedLanes = search.done === true;
  const status = useMemo(() => search.status?.split(',').filter(Boolean) ?? [], [search.status]);
  const blocked = search.blocked === true;
  // Typing must not wait for the router, so the field owns its text and the URL
  // follows it.
  const [text, setText] = useState(search.q ?? '');

  const latest = useRef(search);
  latest.current = search;
  const setSearch = useCallback(
    (patch: { [K in keyof GraphSearch]?: GraphSearch[K] | undefined }) => {
      void navigate({
        to: '/p/$project/graph',
        params: { project: projectKey },
        search: { ...latest.current, ...patch },
        replace: true,
      });
    },
    [navigate, projectKey],
  );

  const graph = useMemo(
    () => buildGraph(items, project, { groupBy, tasks }),
    [items, project, groupBy, tasks],
  );
  const selected = search.item && graph.nodes.has(search.item) ? search.item : undefined;
  const edge = graph.edges.find((candidate) => candidate.id === edgeId);
  const lanes = useMemo(
    () => visibleLanes(graph, { status, blocked, text }, { unfolded, selected, finishedLanes }),
    [graph, status, blocked, text, unfolded, selected, finishedLanes],
  );

  const select = useCallback(
    (id: string | undefined) => {
      setEdgeId(undefined);
      setSearch({ item: id });
    },
    [setSearch],
  );
  const selectEdge = useCallback(
    (id: string) => {
      setSearch({ item: undefined });
      setEdgeId(id);
    },
    [setSearch],
  );

  useEffect(() => {
    if (!selected && !edgeId) return;
    const onKey = (event: KeyboardEvent) => {
      // A picker closes its own list first, and a field keeps its Escape.
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (event.target instanceof HTMLInputElement) return;
      select(undefined);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [selected, edgeId, select]);

  const write = useMutation({
    mutationFn: async ({ changes, fresh }: { changes: LinkChange[]; fresh?: boolean }) => {
      for (const change of changes) {
        // The revision on screen guards the edit: if the file moved on since,
        // the write is refused. An undo comes later, so it reads the file first.
        const item: Item | undefined = fresh
          ? await provider.getItem(change.id)
          : graph.items.get(change.id);
        if (!item) throw new Error(`${change.id} is not in this project.`);
        await provider.updateItem(item.id, linkPatch(item, change), item.rev);
      }
    },
    onError: (failure) => {
      const stale = failure instanceof ProviderError && failure.code === 'stale_revision';
      toast({
        title: stale ? 'The item changed on disk' : 'The dependency could not be saved',
        description: stale ? 'The graph shows the latest version now. Try again.' : failure.message,
        variant: 'destructive',
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: backlogKeys.project(projectKey) }),
  });

  const apply = (changes: LinkChange[], title: string) => {
    if (write.isPending) return;
    write.mutate(
      { changes },
      {
        onSuccess: () => {
          toast({
            title,
            action: {
              label: 'Undo',
              onClick: () => write.mutate({ changes: invert(changes), fresh: true }),
            },
          });
        },
      },
    );
  };

  const connect = (from: string, to: string) => {
    const problem = dependencyProblem(graph.blockers, from, to);
    if (problem) {
      toast({ title: 'That dependency is not possible', description: problem });
      return;
    }
    if (!graph.items.has(to)) {
      toast({ title: `${to} is not in this project`, variant: 'destructive' });
      return;
    }
    apply(addDependency(from, to), `${to} now waits for ${from}`);
  };

  const disconnect = (from: string, to: string) => {
    setEdgeId(undefined);
    apply(removeDependency(graph.items, from, to), `${to} no longer waits for ${from}`);
  };

  const nodes = [...graph.nodes.values()];
  const finishedCount = graph.lanes.filter((lane) => lane.finished).length;
  const laneNoun = groupBy === 'epic' ? 'epics' : 'milestones';
  const filtering = text.trim() !== '' || blocked || status.length > 0;
  const panel = {
    graph,
    project,
    projectKey,
    canWrite,
    busy: write.isPending,
    onSelect: select,
    onClose: () => {
      select(undefined);
    },
    onConnect: connect,
    onDisconnect: disconnect,
  };

  return (
    <div className="flex h-[calc(100dvh-6rem)] min-h-[32rem] flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="page-title">Project graph</h1>
          <p className="text-sm text-muted-foreground">
            What <strong>{projectKey}</strong> is working on and what waits for what.
            {canWrite ? ' Drag from the edge of a card to another one to add a dependency.' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <div className="flex items-center gap-2">
            <Switch
              checked={tasks}
              aria-label="Show tasks"
              onCheckedChange={(checked) => {
                setSearch({ tasks: checked || undefined });
              }}
            />
            <span aria-hidden="true">Tasks</span>
          </div>
          <div className="flex items-center gap-2">
            <Switch
              checked={finishedLanes}
              aria-label={`Show done ${laneNoun}`}
              onCheckedChange={(checked) => {
                setSearch({ done: checked || undefined });
              }}
            />
            <span aria-hidden="true">
              Done {laneNoun} <span className="text-muted-foreground">({finishedCount})</span>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor={groupId} className="whitespace-nowrap">
              Group by
            </label>
            <Select
              id={groupId}
              value={groupBy}
              onChange={(event) => {
                setSearch({ group: event.target.value === 'milestone' ? 'milestone' : undefined });
              }}
            >
              <option value="epic">Epic</option>
              <option value="milestone">Milestone</option>
            </Select>
          </div>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-1.5">
        <Input
          type="search"
          value={text}
          aria-label="Filter the graph"
          placeholder="Filter by id or title"
          className="mr-2 h-8 w-56"
          onChange={(event) => {
            setText(event.target.value);
            setSearch({ q: event.target.value || undefined });
          }}
        />
        <FilterChip
          label="Blocked"
          count={nodes.filter((node) => node.blocked).length}
          active={blocked}
          onClick={() => {
            setSearch({ blocked: blocked ? undefined : true });
          }}
        />
        {(project?.statuses ?? [])
          .filter((entry) => entry.category !== 'triage')
          .map((entry) => {
            const active = status.includes(entry.id);
            return (
              <FilterChip
                key={entry.id}
                label={entry.name}
                count={nodes.filter((node) => node.item.status === entry.id).length}
                active={active}
                onClick={() => {
                  const next = active
                    ? status.filter((id) => id !== entry.id)
                    : [...status, entry.id];
                  setSearch({ status: next.join(',') || undefined });
                }}
              />
            );
          })}
      </div>

      {error ? (
        <Card>
          <CardHeader>
            <CardTitle>The index could not be read</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">{error.message}</CardContent>
        </Card>
      ) : loading ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Loading the graph…</p>
      ) : lanes.length === 0 ? (
        <p className="empty-state">
          {nodes.length === 0
            ? 'No stories yet. They appear here as soon as the project has one.'
            : filtering
              ? 'No item matches the filter.'
              : `Everything here is finished. Turn on “Done ${laneNoun}” to see it.`}
        </p>
      ) : (
        <div className="relative min-h-0 flex-1">
          <GraphCanvas
            // A new grouping is a new picture, so it starts from a fitted view.
            key={`${projectKey}:${groupBy}`}
            graph={graph}
            lanes={lanes}
            project={project}
            projectKey={projectKey}
            selected={selected}
            selectedEdge={edge?.id}
            canWrite={canWrite && !write.isPending}
            noLaneLabel={groupBy === 'epic' ? 'No epic' : 'No milestone'}
            onSelect={select}
            onSelectEdge={selectEdge}
            onToggleFold={(lane) => {
              setUnfolded((current) => {
                const next = new Set(current);
                if (!next.delete(lane)) next.add(lane);
                return next;
              });
            }}
            onConnect={connect}
          />
          {selected ? <ItemPanel key={selected} id={selected} {...panel} /> : null}
          {!selected && edge ? <EdgePanel edge={edge} {...panel} /> : null}
        </div>
      )}
    </div>
  );
}
