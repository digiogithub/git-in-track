---
id: GIT-US-0225
type: story
title: Graph reports a partly saved dependency removal
status: backlog
priority: low
author: claude-code
labels: [web]
estimate: 1
links:
  - { kind: relates_to, target: GIT-US-0223 }
created: 2026-12-16T19:32:37Z
updated: 2026-12-16T19:32:37Z
---

## Description

Found in the review of PR #168. Removing a dependency in the project graph can touch two files (`blocked_by` on the waiting item, `blocks` on the blocker), written one after the other. When the second write is refused with `stale_revision`, the first one has already landed, and the toast only says "Try again".

## Acceptance Criteria

- [ ] When a multi-file change fails after the first write, the toast says which part was saved and which was not.
- [ ] A test covers a removal whose second write is stale.
