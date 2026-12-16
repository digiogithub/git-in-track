import { describe, expect, it } from 'vitest';

import { sampleProject, sampleTriageProject } from '@/api/fake-provider';
import type { Item } from '@/api/provider';

import { CARD_HEIGHT, CARD_WIDTH, layoutGraph } from './layout';
import { addDependency, invert, linkPatch, removeDependency } from './links';
import { buildGraph, dependencyProblem, NO_LANE, visibleLanes } from './model';

type Links = NonNullable<Item['links']>;

function make(id: string, over: Partial<Item> = {}): Item {
  return {
    id,
    type: 'story',
    title: `Title of ${id}`,
    status: 'todo',
    body: '',
    path: `${id}.md`,
    rev: `rev-${id}`,
    ...over,
  };
}
const waits = (...targets: string[]): Links =>
  targets.map((target) => ({ kind: 'blocked_by', target }));
const build = (items: Item[], options: { groupBy?: 'epic' | 'milestone'; tasks?: boolean } = {}) =>
  buildGraph(items, sampleProject, { groupBy: 'epic', tasks: false, ...options });
const everything = { status: [], blocked: false, text: '' };

describe('buildGraph', () => {
  it('reads both directions of a dependency as one arrow', () => {
    const graph = build([
      make('A', { links: [{ kind: 'blocks', target: 'B' }] }),
      make('B', { links: waits('ACME/A') }),
    ]);
    expect(graph.edges).toEqual([
      { id: 'A>B', from: 'A', to: 'B', kind: 'dependency', implied: false },
    ]);
  });

  it('blocks a card only while something it waits for is unfinished', () => {
    const graph = build([
      make('A', { status: 'done' }),
      make('B', { status: 'in_progress' }),
      make('C', { links: waits('A') }),
      make('D', { links: waits('A', 'B') }),
      make('E', { status: 'in_progress', links: waits('B') }),
      make('F', { links: waits('WEB/WEB-US-0001') }),
    ]);
    expect(graph.nodes.get('C')).toMatchObject({ blocked: false, waitingFor: [] });
    expect(graph.nodes.get('D')).toMatchObject({ blocked: true, waitingFor: ['B'] });
    // Started work shows what it waits for, but it is not "blocked".
    expect(graph.nodes.get('E')).toMatchObject({ blocked: false, waitingFor: ['B'] });
    expect(graph.nodes.get('F')).toMatchObject({ blocked: false, waitingFor: [] });
  });

  it('counts a hidden task as a blocker and as progress of its story', () => {
    const items = [
      make('S', { links: waits('T') }),
      make('T', { type: 'task', parent: 'S' }),
      make('U', { type: 'task', parent: 'S', status: 'done' }),
    ];
    const graph = build(items);
    expect([...graph.nodes.keys()]).toEqual(['S']);
    expect(graph.nodes.get('S')).toMatchObject({ blocked: true, tasks: { done: 1, total: 2 } });
    expect([...build(items, { tasks: true }).nodes.keys()]).toEqual(['S', 'T', 'U']);
  });

  it('marks a dependency that a longer chain already implies', () => {
    const graph = build([
      make('A'),
      make('B', { links: waits('A') }),
      make('C', { links: waits('A', 'B') }),
    ]);
    expect(graph.edges.filter((edge) => edge.implied).map((edge) => edge.id)).toEqual(['A>C']);
  });

  it('keeps every arrow of a cycle that is already in the files', () => {
    const graph = build([
      make('A', { links: waits('C') }),
      make('B', { links: waits('A') }),
      make('C', { links: waits('B') }),
    ]);
    expect(graph.edges).toHaveLength(3);
    expect(graph.edges.every((edge) => !edge.implied)).toBe(true);
  });

  it('draws a symmetric relation once', () => {
    const graph = build([
      make('A', { links: [{ kind: 'relates_to', target: 'B' }] }),
      make('B', { links: [{ kind: 'relates_to', target: 'A' }] }),
    ]);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toMatchObject({ kind: 'related', relation: 'relates_to' });
  });

  it('groups by epic or milestone, tasks with their story, open lanes first', () => {
    const items = [
      make('E1', { type: 'epic' }),
      make('E2', { type: 'epic' }),
      make('M1', { type: 'milestone' }),
      make('S1', { parent: 'E1', status: 'done' }),
      make('S2', { parent: 'E2', milestone: 'M1' }),
      make('S3'),
      make('T1', { type: 'task', parent: 'S2' }),
    ];
    const byEpic = build(items, { tasks: true });
    expect(byEpic.lanes.map((lane) => lane.id)).toEqual(['E2', NO_LANE, 'E1']);
    expect(byEpic.nodes.get('T1')?.lane).toBe('E2');
    expect(byEpic.lanes[2]?.progress).toEqual({ done: 1, total: 1 });
    const byMilestone = build(items, { tasks: true, groupBy: 'milestone' });
    expect(byMilestone.nodes.get('T1')?.lane).toBe('M1');
    expect(byMilestone.nodes.get('S1')?.lane).toBe(NO_LANE);
  });

  it('leaves deleted items and the triage queue out', () => {
    const graph = buildGraph(
      [make('A', { status: 'triage' }), make('B', { deleted: true }), make('C')],
      sampleTriageProject,
      { groupBy: 'epic', tasks: false },
    );
    expect([...graph.nodes.keys()]).toEqual(['C']);
  });
});

describe('visibleLanes', () => {
  const graph = build([
    make('A', { status: 'done' }),
    make('B', { status: 'done' }),
    make('C', { status: 'cancelled' }),
    make('D'),
  ]);
  const closed = { unfolded: new Set<string>() };

  it('folds finished cards, except the one that is open', () => {
    expect(visibleLanes(graph, everything, closed)[0]).toMatchObject({ cards: ['D'], folded: 3 });
    expect(visibleLanes(graph, everything, { ...closed, selected: 'B' })[0]).toMatchObject({
      cards: ['B', 'D'],
      folded: 2,
    });
    expect(visibleLanes(graph, everything, { unfolded: new Set([NO_LANE]) })[0]).toMatchObject({
      cards: ['A', 'B', 'C', 'D'],
      folded: 0,
      foldable: true,
    });
  });

  it('leaves a lane out once every card in it is finished', () => {
    const mixed = build([
      make('E1', { type: 'epic', status: 'in_progress' }),
      make('E2', { type: 'epic' }),
      make('A', { parent: 'E1', status: 'done' }),
      make('B', { parent: 'E1', status: 'cancelled' }),
      make('C', { parent: 'E2' }),
    ]);
    const lanes = (filter: Partial<typeof everything>, options = {}) =>
      visibleLanes(mixed, { ...everything, ...filter }, { ...closed, ...options }).map((l) => l.id);
    expect(lanes({})).toEqual(['E2']);
    expect(lanes({}, { finishedLanes: true })).toEqual(['E2', 'E1']);
    // A filter or a link that points at finished work still finds it.
    expect(lanes({ text: 'of a' })).toEqual(['E1']);
    expect(lanes({}, { selected: 'A' })).toEqual(['E2', 'E1']);
  });

  it('never hides what a filter asked for', () => {
    expect(visibleLanes(graph, { ...everything, status: ['done'] }, closed)[0]).toMatchObject({
      cards: ['A', 'B'],
      folded: 0,
    });
    expect(visibleLanes(graph, { ...everything, text: 'of d' }, closed)[0]?.cards).toEqual(['D']);
    expect(visibleLanes(graph, { ...everything, blocked: true }, closed)).toEqual([]);
  });
});

describe('dependencyProblem', () => {
  const { blockers } = build([
    make('A'),
    make('B', { links: waits('A') }),
    make('C', { links: waits('B') }),
  ]);
  it.each([
    ['A', 'A', /itself/],
    ['A', 'B', /already depends/],
    ['C', 'A', /cycle/],
    ['A', 'C', null],
  ])('%s before %s', (from, to, expected) => {
    const problem = dependencyProblem(blockers, from, to);
    if (expected) expect(problem).toMatch(expected);
    else expect(problem).toBeNull();
  });
});

describe('layoutGraph', () => {
  const lay = (items: Item[]) => {
    const graph = build(items);
    return layoutGraph(visibleLanes(graph, everything, { unfolded: new Set() }), graph.edges);
  };

  it('puts a card one column after the deepest thing it waits for', () => {
    const { cards, paths } = lay([
      make('A'),
      make('B', { links: waits('A') }),
      make('C', { links: waits('A', 'B') }),
    ]);
    expect(['A', 'B', 'C'].map((id) => cards.get(id)?.column)).toEqual([0, 1, 2]);
    // A straight chain is drawn level.
    expect(cards.get('B')?.y).toBe(cards.get('A')?.y);
    expect([...paths.keys()].sort()).toEqual(['A>B', 'A>C', 'B>C']);
  });

  it('terminates on a cycle and still places every card', () => {
    const { cards } = lay([make('A', { links: waits('B') }), make('B', { links: waits('A') })]);
    expect(cards.size).toBe(2);
  });

  it('never overlaps two cards and keeps them inside their lane', () => {
    const items = [make('E', { type: 'epic' })];
    for (let i = 0; i < 40; i += 1) {
      const before = [i - 3, i - 7].filter((n) => n >= 0 && i % 4 !== 0).map((n) => `S${n}`);
      items.push(make(`S${i}`, { links: waits(...before), ...(i % 2 ? { parent: 'E' } : {}) }));
    }
    const { cards, lanes, height } = lay(items);
    const boxes = [...cards.values()];
    expect(boxes).toHaveLength(40);
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) {
        const apart = Math.abs(a.x - b.x) >= CARD_WIDTH || Math.abs(a.y - b.y) >= CARD_HEIGHT;
        expect(apart).toBe(true);
      }
      expect(lanes.some((l) => a.y >= l.y && a.y + CARD_HEIGHT <= l.y + l.height)).toBe(true);
    });
    expect(height).toBe((lanes.at(-1)?.y ?? 0) + (lanes.at(-1)?.height ?? 0));
  });
});

describe('link changes', () => {
  it('removes a dependency from both files when both declare it', () => {
    const a = make('A', { links: [{ kind: 'blocks', target: 'B', note: 'why' }] });
    const b = make('B', { links: [...waits('A'), { kind: 'relates_to', target: 'A' }] });
    const changes = removeDependency(new Map([a, b].map((item) => [item.id, item])), 'A', 'B');
    expect(changes.map((change) => change.id)).toEqual(['B', 'A']);
    expect(linkPatch(b, changes[0]!)).toEqual({
      set: { links: [{ kind: 'relates_to', target: 'A' }] },
    });
    expect(linkPatch(a, changes[1]!)).toEqual({ unset: ['links'] });

    // Undo puts back the same entry, its note included.
    const undo = invert(changes);
    expect(linkPatch({ ...a, links: [] }, undo[1]!)).toEqual({ set: { links: a.links } });
  });

  it('writes a new dependency on the waiting item only', () => {
    const [change, ...others] = addDependency('A', 'B');
    expect(others).toEqual([]);
    expect(linkPatch(make('B'), change!)).toEqual({ set: { links: waits('A') } });
  });
});
