---
id: GIT-US-0224
type: story
title: Graph undo checks pending writes and cycles before it writes
status: backlog
priority: medium
author: claude-code
labels: [web]
estimate: 2
links:
  - { kind: relates_to, target: GIT-US-0223 }
created: 2026-12-16T19:32:37Z
updated: 2026-12-16T19:32:37Z
---

## Description

Found in the review of PR #168. The "Undo" action of a dependency change in the project graph (`web/src/features/graph/GraphPage.tsx`, the toast action in `apply`) calls `write.mutate` directly. It skips the `isPending` guard that `apply` has and the `dependencyProblem` check that `connect` runs. Undoing a removal can therefore recreate a cycle when someone added the reverse dependency in the meantime, which contradicts docs/05 ("a dependency that would close a cycle is refused"), and it can start a write while another is in flight.

## Acceptance Criteria

- [ ] Undo is refused while a write is pending.
- [ ] Undoing a removal runs the cycle check against the fresh data and refuses with the same message as adding a dependency.
- [ ] A test covers undo of a removal that would close a cycle.
