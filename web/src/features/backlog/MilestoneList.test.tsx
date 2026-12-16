import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderBacklog } from './test-utils';

describe('MilestoneList', () => {
  // The fixture milestone is due 2026-11-15 and the list compares it with today.
  // Only `Date` is faked, so the async queries keep their real timers.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-01T12:00:00Z') });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists milestones with their due date and progress', async () => {
    renderBacklog({ path: '/p/ACME/milestones' });

    expect(await screen.findByRole('link', { name: 'ACME-M-0001' })).toBeInTheDocument();
    expect(screen.getByText('Public Beta')).toBeInTheDocument();
    expect(screen.getByText('Due 2026-11-15')).toBeInTheDocument();

    // One story points at the milestone and it is not done yet.
    const bar = screen.getByRole('progressbar', { name: /Public Beta/ });
    expect(bar).toHaveAttribute('aria-valuenow', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '1');

    const link = screen.getByRole('link', { name: 'See its items' });
    expect(link).toHaveAttribute('href', '/p/ACME/items?milestone=ACME-M-0001');
  });

  it('marks an unfinished milestone as overdue once its due date has passed', async () => {
    vi.setSystemTime(new Date('2026-11-20T12:00:00Z'));
    renderBacklog({ path: '/p/ACME/milestones' });

    expect(await screen.findByText('Due 2026-11-15 · overdue')).toBeInTheDocument();
  });

  it('creates a milestone from the header and a story inside one', async () => {
    renderBacklog({ path: '/p/ACME/milestones' });

    await screen.findByRole('link', { name: 'ACME-M-0001' });

    const create = screen.getByRole('link', { name: 'New milestone' });
    expect(create.getAttribute('href')).toContain('/p/ACME/items/new');
    expect(create.getAttribute('href')).toContain('type=milestone');

    const story = screen.getByRole('link', { name: 'New story in ACME-M-0001' });
    expect(story.getAttribute('href')).toContain('type=story');
    expect(story.getAttribute('href')).toContain('milestone=ACME-M-0001');
  });
});
