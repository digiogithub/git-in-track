import type { Item, ItemPatch } from '@/api/provider';
import { bareItemId, type ItemRelation } from '@/features/backlog/item-meta';

/** One file to write: the relations to add to it and the ones to take out. */
export type LinkChange = { id: string; add: ItemRelation[]; remove: ItemRelation[] };

/**
 * `from` has to finish before `to`. Written on the waiting item only: the other
 * direction is computed, and storing both is redundant (R-LINK-1).
 */
export function addDependency(from: string, to: string): LinkChange[] {
  return [{ id: to, add: [{ kind: 'blocked_by', target: from }], remove: [] }];
}

/** Takes the dependency out of every file that declares it, which can be both. */
export function removeDependency(
  items: ReadonlyMap<string, Item>,
  from: string,
  to: string,
): LinkChange[] {
  const declared = (id: string, kind: ItemRelation['kind'], target: string): LinkChange => ({
    id,
    add: [],
    remove: (items.get(id)?.links ?? []).filter(
      (link) => link.kind === kind && bareItemId(link.target) === target,
    ),
  });
  return [declared(to, 'blocked_by', from), declared(from, 'blocks', to)].filter(
    (change) => change.remove.length > 0,
  );
}

/** Undoing restores the very entries that were there, notes included. */
export function invert(changes: LinkChange[]): LinkChange[] {
  return changes.map(({ id, add, remove }) => ({ id, add: remove, remove: add }));
}

const same = (a: ItemRelation, b: ItemRelation) => a.kind === b.kind && a.target === b.target;

export function linkPatch(item: Item, change: LinkChange): ItemPatch {
  const links = (item.links ?? []).filter((link) => !change.remove.some((r) => same(r, link)));
  links.push(...change.add.filter((link) => !links.some((l) => same(l, link))));
  return links.length > 0 ? { set: { links } } : { unset: ['links'] };
}
