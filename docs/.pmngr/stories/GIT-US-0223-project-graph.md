---
id: GIT-US-0223
type: story
title: Project graph of work items, their dependencies and status
status: in_review
priority: medium
author: claude-code
labels: [web]
estimate: 8
created: 2026-12-16T13:11:53Z
updated: 2026-12-16T13:21:24Z
---

## Description

As someone planning a project, I want to see its work items on a canvas with their dependencies and status, so that I can tell what is in flight, what is blocked and what it is waiting for, and fix the dependencies where I see them.

## Acceptance Criteria

- [x] Each backlog project has a "graph" entry in the sidebar, at `/p/<KEY>/graph`.
- [x] Stories are cards with their status and task progress; a switch adds the tasks.
- [x] Lanes group by epic or by milestone and show their progress; finished cards fold.
- [x] Epics and milestones that are fully done are hidden until a switch shows them.
- [x] Arrows follow `blocks`/`blocked_by`; blocked cards are recognisable without colour.
- [x] Selecting a card highlights its chain and opens a panel that links to the item view.
- [x] Dependencies can be added and removed, by pointer and by keyboard, and undone; cycles are refused.
- [x] Text, status and blocked filters; grouping, filters and selection live in the URL.
- [x] Tests: model, layout, link changes, page. docs/05 updated.
