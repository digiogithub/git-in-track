import type { SearchHit } from '@/api/provider';

/** Nothing is queried below this length: one letter matches everything. */
export const MIN_QUERY = 2;

/** Terms shorter than this are not highlighted: they match almost any word. */
const MIN_TERM = 2;

/**
 * The query, split into the terms worth highlighting inside a snippet. The
 * terms are lower-cased and de-duplicated; matching happens on the snippet
 * itself, so a term the passage does not contain simply highlights nothing.
 */
export function queryTerms(query: string): string[] {
  const seen = new Set<string>();
  for (const raw of query.split(/\s+/)) {
    const term = raw.trim().toLowerCase();
    if (term.length >= MIN_TERM) seen.add(term);
  }
  return [...seen];
}

/**
 * A stable key for a hit: two repositories can hold the same path, and the
 * requirements of one spec share its path, so a requirement is keyed by its
 * ref (GIT-US-0118).
 */
export function hitKey(hit: SearchHit): string {
  if (hit.kind === 'requirement' && hit.id) return `${hit.vaultId ?? ''}:${hit.id}`;
  return `${hit.vaultId ?? ''}:${hit.path ?? hit.id ?? hit.title}`;
}

/** The screen a hit opens: an item's detail view or a knowledge-base page. */
export type HitTarget =
  { kind: 'item'; project: string; id: string } | { kind: 'page'; project: string; path: string };

/**
 * Where choosing a hit goes, or `null` when it has no screen: a `file` hit is
 * a document the index owns neither as an item nor as a page. `project` is the
 * scope of the search, for a hit that does not name its own; a workspace search
 * has none, so there such a hit has no screen either.
 */
export function hitTarget(hit: SearchHit, project?: string): HitTarget | null {
  const key = hit.project ?? project;
  if (!key) return null;
  if (hit.kind === 'item' && hit.id) return { kind: 'item', project: key, id: hit.id };
  // A requirement opens the spec that holds it (story GIT-US-0118).
  if (hit.kind === 'requirement' && hit.spec) return { kind: 'item', project: key, id: hit.spec };
  // The KB route's splat is the vault path, which is what a page hit carries.
  if (hit.kind === 'page' && hit.path) return { kind: 'page', project: key, path: hit.path };
  return null;
}
