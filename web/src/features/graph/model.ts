/**
 * The project graph as data (story GIT-US-0223): which items are cards, which
 * lane each one sits in, what blocks it and which lines join them. Everything
 * here is a pure function of the item list, so the canvas only draws.
 */

import type { Item, ProjectSummary } from '@/api/provider';
import { bareItemId, statusCategory, type LinkKind } from '@/features/backlog/item-meta';

export type GroupBy = 'epic' | 'milestone';

/** The lane of every card whose item names no epic (or milestone). */
export const NO_LANE = '';

/** A lane folds its finished cards into one stub from this many on. */
export const FOLD_FROM = 3;

export type Tally = { done: number; total: number };

export type GraphNode = {
  item: Item;
  lane: string;
  /** Done or cancelled: it holds nothing up any more. */
  finished: boolean;
  /** Unfinished items this one waits for. */
  waitingFor: string[];
  /** Not started, and something it waits for is unfinished. */
  blocked: boolean;
  /** Roll-up of the item's tasks; `total` is zero for an item without any. */
  tasks: Tally;
};

export type GraphEdge = {
  id: string;
  /** For a dependency, the item that has to finish first. */
  from: string;
  to: string;
  kind: 'dependency' | 'related';
  /** The stored relation of a `related` edge, for its label. */
  relation?: LinkKind;
  /** A longer chain of dependencies already implies this one. */
  implied: boolean;
};

export type GraphLane = {
  id: string;
  /** The epic or milestone; absent for the catch-all lane. */
  item?: Item;
  progress: Tally;
  /** Every card in it is finished, whatever the epic's own status says. */
  finished: boolean;
};

/** Item id → the ids of everything that has to finish before it. */
export type Blockers = ReadonlyMap<string, ReadonlySet<string>>;

export type ProjectGraph = {
  nodes: Map<string, GraphNode>;
  edges: GraphEdge[];
  lanes: GraphLane[];
  /** Over every item, hidden ones included: it is what a cycle check needs. */
  blockers: Blockers;
  items: Map<string, Item>;
};

export function isFinished(item: Item, project: ProjectSummary | undefined): boolean {
  const category = statusCategory(project, item.status);
  return category === 'done' || category === 'cancelled';
}

/** An item in the triage queue is not backlog work yet (ADR-033). */
function inTriage(item: Item, project: ProjectSummary | undefined): boolean {
  return project?.statuses.find((s) => s.id === item.status)?.category === 'triage';
}

/**
 * Reads `blocked_by` and `blocks` into one direction. A relation is stored on
 * either side, or redundantly on both (docs/03 §12.1), and is one dependency.
 */
export function blockersOf(items: Iterable<Item>): Blockers {
  const result = new Map<string, Set<string>>();
  const add = (blocked: string, by: string) => {
    if (blocked === by) return;
    const set = result.get(blocked) ?? new Set<string>();
    set.add(by);
    result.set(blocked, set);
  };
  for (const item of items) {
    for (const link of item.links ?? []) {
      const target = bareItemId(link.target);
      if (link.kind === 'blocked_by') add(item.id, target);
      if (link.kind === 'blocks') add(target, item.id);
    }
  }
  return result;
}

/** Everything reachable from `start`, itself excluded unless it is on a cycle. */
export function reach(
  start: string,
  next: (id: string) => Iterable<string> | undefined,
): Set<string> {
  const seen = new Set<string>();
  const queue = [...(next(start) ?? [])];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...(next(id) ?? []));
  }
  return seen;
}

/** Why `from` cannot be made to block `to`, or `null` when it can. */
export function dependencyProblem(blockers: Blockers, from: string, to: string): string | null {
  if (from === to) return 'An item cannot depend on itself.';
  if (blockers.get(to)?.has(from)) return `${to} already depends on ${from}.`;
  if (reach(from, (id) => blockers.get(id)).has(to)) {
    return `${from} already waits for ${to}, so this would be a cycle.`;
  }
  return null;
}

function tally(items: Item[], project: ProjectSummary | undefined): Tally {
  const counted = items.filter((item) => statusCategory(project, item.status) !== 'cancelled');
  return {
    done: counted.filter((item) => statusCategory(project, item.status) === 'done').length,
    total: counted.length,
  };
}

/** The epic or milestone an item belongs to; a task inherits its story's. */
function laneOf(item: Item, groupBy: GroupBy, items: Map<string, Item>): string {
  const type = groupBy;
  let current: Item | undefined = item;
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (groupBy === 'milestone' && current.milestone) {
      const id = bareItemId(current.milestone);
      return items.get(id)?.type === type ? id : NO_LANE;
    }
    const parent: Item | undefined = current.parent
      ? items.get(bareItemId(current.parent))
      : undefined;
    if (groupBy === 'epic' && parent?.type === type) return parent.id;
    // A story does not take its epic's milestone: the epic spans several.
    current = parent?.type === 'story' ? parent : undefined;
  }
  return NO_LANE;
}

export function buildGraph(
  list: Item[],
  project: ProjectSummary | undefined,
  options: { groupBy: GroupBy; tasks: boolean },
): ProjectGraph {
  const live = list.filter((item) => item.deleted !== true);
  const items = new Map(live.map((item) => [item.id, item]));
  const blockers = blockersOf(live);

  const tasksOf = new Map<string, Item[]>();
  for (const item of live) {
    if (item.type !== 'task' || !item.parent) continue;
    const parent = bareItemId(item.parent);
    tasksOf.set(parent, [...(tasksOf.get(parent) ?? []), item]);
  }

  const nodes = new Map<string, GraphNode>();
  for (const item of live) {
    const isCard = item.type === 'story' || (options.tasks && item.type === 'task');
    if (!isCard || inTriage(item, project)) continue;
    // A target outside this project has no status here, so it is not counted.
    const waitingFor = [...(blockers.get(item.id) ?? [])].filter((id) => {
      const blocker = items.get(id);
      return blocker !== undefined && !isFinished(blocker, project);
    });
    const category = statusCategory(project, item.status);
    nodes.set(item.id, {
      item,
      lane: laneOf(item, options.groupBy, items),
      finished: isFinished(item, project),
      waitingFor: waitingFor.sort(),
      blocked: waitingFor.length > 0 && (category === 'todo' || category === 'unknown'),
      tasks: tally(tasksOf.get(item.id) ?? [], project),
    });
  }

  return {
    nodes,
    edges: buildEdges(nodes, blockers),
    lanes: buildLanes(nodes, items, project, options.groupBy),
    blockers,
    items,
  };
}

function buildEdges(nodes: Map<string, GraphNode>, blockers: Blockers): GraphEdge[] {
  const edges: GraphEdge[] = [];
  const visibleBlockers = (id: string) =>
    [...(blockers.get(id) ?? [])].filter((blocker) => nodes.has(blocker));

  for (const to of nodes.keys()) {
    const direct = visibleBlockers(to);
    // Everything the direct blockers wait for is already implied by them.
    const behind = new Map(direct.map((id) => [id, reach(id, visibleBlockers)]));
    for (const from of direct) {
      // On a cycle every edge is implied by the others; none may disappear.
      const implied = direct.some(
        (other) => other !== from && behind.get(other)?.has(from) && !behind.get(from)?.has(other),
      );
      edges.push({ id: `${from}>${to}`, from, to, kind: 'dependency', implied });
    }
  }

  const related = new Set<string>();
  for (const { item } of nodes.values()) {
    for (const link of item.links ?? []) {
      const target = bareItemId(link.target);
      if (link.kind === 'blocks' || link.kind === 'blocked_by') continue;
      if (target === item.id || !nodes.has(target)) continue;
      // Either side may store it, so the pair is what makes it one line.
      const id = [item.id, target].sort().join('~');
      if (related.has(id)) continue;
      related.add(id);
      edges.push({
        id,
        from: item.id,
        to: target,
        kind: 'related',
        relation: link.kind,
        implied: false,
      });
    }
  }
  return edges;
}

function buildLanes(
  nodes: Map<string, GraphNode>,
  items: Map<string, Item>,
  project: ProjectSummary | undefined,
  groupBy: GroupBy,
): GraphLane[] {
  const members = new Map<string, GraphNode[]>();
  for (const node of nodes.values()) {
    members.set(node.lane, [...(members.get(node.lane) ?? []), node]);
  }
  const open = (id: string) => (members.get(id) ?? []).some((node) => !node.finished);

  return [...members.keys()]
    .sort((a, b) => {
      // Work in flight first, the catch-all after its peers, then by id — or,
      // for milestones, by the date they are due.
      if (open(a) !== open(b)) return open(a) ? -1 : 1;
      if ((a === NO_LANE) !== (b === NO_LANE)) return a === NO_LANE ? 1 : -1;
      const due = (id: string) => (groupBy === 'milestone' ? (items.get(id)?.due ?? '9999') : '');
      return due(a).localeCompare(due(b)) || a.localeCompare(b);
    })
    .map((id) => {
      const item = items.get(id);
      // Stories carry the progress of a lane; its tasks are part of them.
      const stories = (members.get(id) ?? []).map((n) => n.item).filter((i) => i.type === 'story');
      return {
        id,
        ...(item ? { item } : {}),
        progress: tally(stories, project),
        finished: !open(id),
      };
    });
}

export type GraphFilter = {
  /** Workflow statuses to keep; empty keeps all of them. */
  status: readonly string[];
  blocked: boolean;
  text: string;
};

export type VisibleLane = GraphLane & {
  cards: string[];
  /** Finished cards behind the stub, zero when there is none. */
  folded: number;
  /** The lane has enough finished cards to fold, whether or not it is. */
  foldable: boolean;
};

/**
 * What is on screen: the filter applied, finished lanes left out unless asked
 * for, finished work in the others folded. A filter is a question about specific
 * cards, so neither of those ever hides its answer.
 */
export function visibleLanes(
  graph: ProjectGraph,
  filter: GraphFilter,
  options: {
    unfolded: ReadonlySet<string>;
    selected?: string | undefined;
    /** Keep the lanes in which every card is finished. */
    finishedLanes?: boolean;
  },
): VisibleLane[] {
  const text = filter.text.trim().toLowerCase();
  const filtering = text !== '' || filter.blocked || filter.status.length > 0;
  const matches = (node: GraphNode) =>
    (filter.status.length === 0 || filter.status.includes(node.item.status ?? '')) &&
    (!filter.blocked || node.blocked) &&
    (text === '' || `${node.item.id} ${node.item.title}`.toLowerCase().includes(text));

  const byLane = new Map<string, GraphNode[]>();
  for (const node of graph.nodes.values()) {
    if (node.item.id !== options.selected && !matches(node)) continue;
    byLane.set(node.lane, [...(byLane.get(node.lane) ?? []), node]);
  }

  return graph.lanes.flatMap((lane) => {
    const nodes = byLane.get(lane.id) ?? [];
    if (nodes.length === 0) return [];
    // A link to a finished item still has to land on its card.
    const open = nodes.some((node) => node.item.id === options.selected);
    if (lane.finished && !filtering && !options.finishedLanes && !open) return [];
    const finished = nodes.filter((node) => node.finished);
    const foldable = !filtering && finished.length >= FOLD_FROM;
    const fold = foldable && !options.unfolded.has(lane.id);
    // The open card stays on screen even when its lane is folded.
    const cards = nodes.filter(
      (node) => !fold || !node.finished || node.item.id === options.selected,
    );
    return [
      {
        ...lane,
        cards: cards.map((node) => node.item.id).sort(),
        folded: nodes.length - cards.length,
        foldable,
      },
    ];
  });
}
