/**
 * The state of the graph lives in the URL, so a view of it is a link:
 * `?group=milestone&status=todo&item=ACME-US-0042`. A hand-edited value that
 * makes no sense falls back to the default instead of breaking the route.
 */

import type { SearchSchemaInput } from '@tanstack/react-router';

import type { GroupBy } from './model';

export type GraphSearch = {
  group?: GroupBy;
  tasks?: boolean;
  /** Show the lanes in which everything is finished. */
  done?: boolean;
  /** Comma-separated workflow statuses. */
  status?: string;
  blocked?: boolean;
  q?: string;
  /** The item whose panel is open. */
  item?: string;
};

export function validateGraphSearch(
  input: { [K in keyof GraphSearch]?: GraphSearch[K] | undefined } & SearchSchemaInput,
): GraphSearch {
  const raw = input as Record<string, unknown>;
  const text = (key: string) => {
    const value = raw[key];
    return typeof value === 'string' && value !== '' ? { [key]: value } : {};
  };
  return {
    ...(raw['group'] === 'milestone' ? { group: 'milestone' as const } : {}),
    ...(raw['tasks'] === true ? { tasks: true } : {}),
    ...(raw['done'] === true ? { done: true } : {}),
    ...(raw['blocked'] === true ? { blocked: true } : {}),
    ...text('status'),
    ...text('q'),
    ...text('item'),
  };
}
