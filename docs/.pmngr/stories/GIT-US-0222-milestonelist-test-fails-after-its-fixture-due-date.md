---
id: GIT-US-0222
type: story
title: MilestoneList test fails after its fixture due date
status: in_review
priority: high
author: claude-code
labels: [web]
estimate: 1
created: 2026-12-16T12:36:25Z
updated: 2026-12-16T12:36:25Z
---

## Description

Bug, date-dependent test. `MilestoneList.test.tsx` expects the exact text `Due 2026-11-15`, but the
component appends `· overdue` once that date is past, so `make test-web` fails on every run after
2026-11-15, on `main` and on every PR. The component is right; the test read the real clock.

## Acceptance Criteria

- [x] The test pins the current date, so it passes on any day.
- [x] A test covers the overdue label.
- [x] The component is unchanged.
