---
id: GIT-US-0226
type: story
title: Graph filter field follows the URL on back and forward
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

Found in the review of PR #168. The text filter of the project graph copies `?q=` into its field only on mount (`web/src/features/graph/GraphPage.tsx`). Browser back and forward change the URL, and the filter applied, but the field keeps the old text.

## Acceptance Criteria

- [ ] The field shows the value of `?q=` after back and forward navigation.
- [ ] A test covers it.
