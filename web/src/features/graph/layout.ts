/**
 * Where everything goes. Columns are dependency depth, shared by every lane, so
 * an arrow always points right; lanes are stacked and size themselves. Pure
 * arithmetic over fixed card sizes: nothing is measured in the DOM.
 */

import type { GraphEdge } from './model';

export const CARD_WIDTH = 240;
export const CARD_HEIGHT = 104;
export const STUB_HEIGHT = 40;
export const LANE_HEADER = 44;
const COLUMN_GAP = 88;
const ROW_GAP = 20;
const LANE_PADDING = 16;
const LANE_GAP = 20;
/** Cards without dependencies wrap into rows of at least this many. */
const MIN_COLUMNS = 4;

export type Point = { x: number; y: number };
export type CardBox = Point & { column: number };
export type LaneBox = { id: string; y: number; height: number; stub: Point | null };

export type GraphLayout = {
  cards: Map<string, CardBox>;
  lanes: LaneBox[];
  /** SVG path per edge id. */
  paths: Map<string, string>;
  width: number;
  height: number;
};

type LaneInput = { id: string; cards: string[]; foldable: boolean };

const columnX = (column: number) => LANE_PADDING + column * (CARD_WIDTH + COLUMN_GAP);
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** Longest chain of dependencies behind each card. Edges closing a cycle are skipped. */
function depths(ids: string[], before: Map<string, string[]>): Map<string, number> {
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const visit = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    visiting.add(id);
    let value = 0;
    for (const from of before.get(id) ?? []) {
      if (!visiting.has(from)) value = Math.max(value, visit(from) + 1);
    }
    visiting.delete(id);
    depth.set(id, value);
    return value;
  };
  ids.forEach(visit);
  return depth;
}

export function layoutGraph(lanes: LaneInput[], edges: GraphEdge[]): GraphLayout {
  const ids = lanes.flatMap((lane) => lane.cards);
  const visible = new Set(ids);
  const drawn = edges.filter((edge) => visible.has(edge.from) && visible.has(edge.to));
  const before = new Map<string, string[]>();
  const after = new Map<string, string[]>();
  for (const edge of drawn) {
    if (edge.kind !== 'dependency') continue;
    before.set(edge.to, [...(before.get(edge.to) ?? []), edge.from]);
    after.set(edge.from, [...(after.get(edge.from) ?? []), edge.to]);
  }
  const depth = depths(ids, before);
  const connected = (id: string) => before.has(id) || after.has(id);
  const columns = Math.max(MIN_COLUMNS, ...ids.map((id) => (depth.get(id) ?? 0) + 1));

  // Order each column by the average position of its neighbours, back and
  // forth, which is the usual cheap way to take crossings out.
  const order = lanes.map((lane) => {
    const byColumn: string[][] = Array.from({ length: columns }, () => []);
    for (const id of lane.cards) if (connected(id)) byColumn[depth.get(id) ?? 0]?.push(id);
    return byColumn;
  });
  const position = new Map<string, number>();
  const index = () => {
    order.forEach((byColumn, lane) => {
      for (const column of byColumn) {
        column.forEach((id, row) => position.set(id, lane * 1000 + row));
      }
    });
  };
  index();
  for (let sweep = 0; sweep < 6; sweep += 1) {
    const side = sweep % 2 === 0 ? before : after;
    const weight = (id: string) => {
      const near = (side.get(id) ?? []).map((other) => position.get(other) ?? 0);
      return near.length > 0 ? mean(near) : (position.get(id) ?? 0);
    };
    for (const byColumn of order) {
      for (const column of byColumn) {
        const weights = new Map(column.map((id) => [id, weight(id)]));
        column.sort((a, b) => (weights.get(a) ?? 0) - (weights.get(b) ?? 0));
      }
    }
    index();
  }

  const cards = new Map<string, CardBox>();
  const boxes: LaneBox[] = [];
  let top = 0;
  lanes.forEach((lane, laneIndex) => {
    const start = top + LANE_HEADER;
    const stub = lane.foldable ? { x: columnX(0), y: start } : null;
    const belowStub = stub ? start + STUB_HEIGHT + ROW_GAP : start;
    let bottom = belowStub - ROW_GAP;

    order[laneIndex]?.forEach((column, columnIndex) => {
      let cursor = columnIndex === 0 ? belowStub : start;
      for (const id of column) {
        // Level with what it depends on when there is room: straight arrows.
        const level = (before.get(id) ?? []).flatMap((from) => {
          const box = cards.get(from);
          return box && box.y >= start && box.column < columnIndex ? [box.y] : [];
        });
        const y = Math.max(cursor, level.length > 0 ? Math.round(mean(level)) : cursor);
        cards.set(id, { x: columnX(columnIndex), y, column: columnIndex });
        cursor = y + CARD_HEIGHT + ROW_GAP;
        bottom = Math.max(bottom, y + CARD_HEIGHT);
      }
    });

    // Depth says nothing about a card without dependencies, so those fill rows
    // underneath instead of piling up in the first column.
    const loose = lane.cards.filter((id) => !connected(id));
    const looseTop = bottom + ROW_GAP;
    loose.forEach((id, i) => {
      const column = i % columns;
      const y = looseTop + Math.floor(i / columns) * (CARD_HEIGHT + ROW_GAP);
      cards.set(id, { x: columnX(column), y, column });
      bottom = Math.max(bottom, y + CARD_HEIGHT);
    });

    const height = bottom + LANE_PADDING - top;
    boxes.push({ id: lane.id, y: top, height, stub });
    top += height + LANE_GAP;
  });

  return {
    cards,
    lanes: boxes,
    paths: routeEdges(drawn, cards),
    width: columnX(columns - 1) + CARD_WIDTH + LANE_PADDING,
    height: Math.max(0, top - LANE_GAP),
  };
}

/** Spreads the lines that share one side of a card, in the order of their far ends. */
function ports(
  edges: GraphEdge[],
  cards: Map<string, CardBox>,
  near: 'from' | 'to',
): Map<string, number> {
  const far = near === 'from' ? 'to' : 'from';
  const bySide = new Map<string, GraphEdge[]>();
  for (const edge of edges) bySide.set(edge[near], [...(bySide.get(edge[near]) ?? []), edge]);
  const result = new Map<string, number>();
  for (const [id, group] of bySide) {
    const box = cards.get(id);
    if (!box) continue;
    group.sort((a, b) => (cards.get(a[far])?.y ?? 0) - (cards.get(b[far])?.y ?? 0));
    const step = Math.min(12, (CARD_HEIGHT - 32) / group.length);
    group.forEach((edge, i) => {
      result.set(edge.id, box.y + CARD_HEIGHT / 2 + (i - (group.length - 1) / 2) * step);
    });
  }
  return result;
}

const curve = (a: Point, b: Point) => {
  const bend = Math.abs(b.x - a.x) / 2;
  return `C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}`;
};

function routeEdges(edges: GraphEdge[], cards: Map<string, CardBox>): Map<string, string> {
  // A related edge has no direction, so it is drawn left to right like the rest.
  const oriented = edges.map((edge) => {
    const from = cards.get(edge.from);
    const to = cards.get(edge.to);
    return edge.kind === 'related' && from && to && from.column > to.column
      ? { ...edge, from: edge.to, to: edge.from }
      : edge;
  });
  const starts = ports(oriented, cards, 'from');
  const ends = ports(oriented, cards, 'to');
  const tops = new Map<number, number[]>();
  for (const box of cards.values()) {
    tops.set(box.column, [...(tops.get(box.column) ?? []), box.y]);
  }

  /** The height nearest to `y` at which a line crosses a column between cards. */
  const clear = (column: number, y: number) => {
    const margin = ROW_GAP / 2;
    const hit = tops.get(column)?.find((top) => y > top - margin && y < top + CARD_HEIGHT + margin);
    if (hit === undefined) return y;
    return y < hit + CARD_HEIGHT / 2 ? hit - margin : hit + CARD_HEIGHT + margin;
  };

  const paths = new Map<string, string>();
  for (const edge of oriented) {
    const from = cards.get(edge.from);
    const to = cards.get(edge.to);
    if (!from || !to) continue;
    let at: Point = { x: from.x + CARD_WIDTH, y: starts.get(edge.id) ?? from.y };
    let path = `M ${at.x} ${at.y}`;
    const endY = ends.get(edge.id) ?? to.y;

    if (from.column === to.column && edge.kind === 'related') {
      const out = at.x + COLUMN_GAP / 2;
      paths.set(edge.id, `${path} C ${out} ${at.y}, ${out} ${endY}, ${at.x} ${endY}`);
      continue;
    }
    for (let column = from.column + 1; column < to.column; column += 1) {
      const entry = { x: columnX(column), y: clear(column, at.y) };
      const exit = { x: entry.x + CARD_WIDTH, y: entry.y };
      path += ` ${curve(at, entry)} L ${exit.x} ${exit.y}`;
      at = exit;
    }
    paths.set(edge.id, `${path} ${curve(at, { x: to.x, y: endY })}`);
  }
  return paths;
}
