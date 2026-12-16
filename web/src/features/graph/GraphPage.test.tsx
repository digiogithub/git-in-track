import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DataProviderProvider } from '@/api/DataProviderProvider';
import { FakeProvider, sampleItems } from '@/api/fake-provider';
import { ProviderError } from '@/api/provider';
import { ToastProvider } from '@/components/ui/toast';

import { GraphPage } from './GraphPage';
import { validateGraphSearch } from './search';

function renderGraph(provider = new FakeProvider(), query = '') {
  const root = createRootRoute({ component: Outlet });
  const project = createRoute({ getParentRoute: () => root, path: '/p/$project' });
  const router = createRouter({
    routeTree: root.addChildren([
      project.addChildren([
        createRoute({
          getParentRoute: () => project,
          path: 'graph',
          validateSearch: validateGraphSearch,
          component: GraphPage,
        }),
        createRoute({
          getParentRoute: () => project,
          path: 'items/$id',
          component: () => <p>item view</p>,
        }),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [`/p/ACME/graph${query}`] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DataProviderProvider provider={provider}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </DataProviderProvider>
    </QueryClientProvider>,
  );
  return { provider, router };
}

const card = (id: string) => screen.findByRole('button', { name: new RegExp(`^${id} `) });
const links = async (provider: FakeProvider, id: string) => (await provider.getItem(id)).links;

describe('GraphPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'elementFromPoint');
  });

  it('shows the stories in the lane of their epic, with what blocks them', async () => {
    renderGraph();
    const lane = await screen.findByRole('region', { name: 'Single sign-on' });
    expect(within(lane).getByRole('link', { name: 'ACME-EP-0001' })).toBeInTheDocument();
    const login = await card('ACME-US-0042');
    expect(within(login).getByText('In Progress')).toBeInTheDocument();
    expect(within(login).getByText('ACME-T-0107')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^ACME-T-0107 / })).not.toBeInTheDocument();
  });

  it('adds the tasks and regroups from the header, and keeps both in the URL', async () => {
    const { router } = renderGraph();
    await card('ACME-US-0042');
    await userEvent.click(screen.getByRole('switch', { name: 'Show tasks' }));
    expect(await card('ACME-T-0107')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Group by'), 'milestone');
    expect(await screen.findByRole('region', { name: 'Public Beta' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'No milestone' })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ tasks: true, group: 'milestone' });
  });

  it('hides the epics that are fully done until asked for them', async () => {
    const items = sampleItems.map((item) =>
      item.type === 'story' ? { ...item, status: 'done' } : item,
    );
    const { router } = renderGraph(new FakeProvider({ items }));
    expect(await screen.findByText(/Everything here is finished/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Show done epics' }));
    expect(await screen.findByRole('region', { name: 'Single sign-on' })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ done: true });
  });

  it('filters by text and by status', async () => {
    renderGraph();
    await card('ACME-US-0042');
    await userEvent.type(screen.getByRole('searchbox'), 'logout');
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /^ACME-US-0042 / })).not.toBeInTheDocument();
    });
    expect(await card('ACME-US-0043')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Done/ }));
    expect(await screen.findByText('No item matches the filter.')).toBeInTheDocument();
  });

  it('opens a panel on click, links to the item and closes on Escape', async () => {
    const { router } = renderGraph();
    await userEvent.click(await card('ACME-US-0042'));
    const panel = await screen.findByRole('complementary', { name: 'Details of ACME-US-0042' });
    expect(router.state.location.search).toEqual({ item: 'ACME-US-0042' });
    expect(within(panel).getByRole('link', { name: /Open ACME-US-0042/ })).toHaveAttribute(
      'href',
      '/p/ACME/items/ACME-US-0042',
    );
    expect(await within(panel).findByText('1 of 2 met')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    });
  });

  it('removes a dependency from the panel and undoes it', async () => {
    const { provider } = renderGraph(undefined, '?item=ACME-US-0042');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Stop waiting for ACME-T-0107' }),
    );
    await waitFor(async () => {
      expect(await links(provider, 'ACME-US-0042')).toBeUndefined();
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => {
      expect(await links(provider, 'ACME-US-0042')).toEqual([
        { kind: 'blocked_by', target: 'ACME-T-0107' },
      ]);
    });
  });

  it('adds one from the panel and refuses a cycle', async () => {
    const { provider } = renderGraph(undefined, '?item=ACME-US-0042&tasks=true');
    const panel = await screen.findByRole('complementary');
    await userEvent.type(within(panel).getByLabelText('Has to finish before'), 'ACME-T-0107');
    expect(await within(panel).findByText(/this would be a cycle/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Add: has to finish before' })).toBeDisabled();

    await userEvent.type(within(panel).getByLabelText('Has to wait for'), 'ACME-US-0043');
    await userEvent.click(within(panel).getByRole('button', { name: 'Add: has to wait for' }));
    await waitFor(async () => {
      expect(await links(provider, 'ACME-US-0042')).toContainEqual({
        kind: 'blocked_by',
        target: 'ACME-US-0043',
      });
    });
  });

  it('adds one by dragging from a card to another', async () => {
    const { provider } = renderGraph();
    await card('ACME-US-0042');
    const box = (id: string) => document.querySelector(`[data-graph-card="${id}"]`)!;
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => box('ACME-US-0043'),
    });
    fireEvent.pointerDown(box('ACME-US-0042').querySelector('[data-handle="out"]')!, { button: 0 });
    fireEvent.pointerMove(window, { clientX: 10, clientY: 10 });
    expect(box('ACME-US-0043')).toHaveAttribute('data-state', 'target');
    fireEvent.pointerUp(window);
    await waitFor(async () => {
      expect(await links(provider, 'ACME-US-0043')).toEqual([
        { kind: 'blocked_by', target: 'ACME-US-0042' },
      ]);
    });
  });

  it('says so when the item changed underneath the edit', async () => {
    const provider = new FakeProvider();
    vi.spyOn(provider, 'updateItem').mockRejectedValue(new ProviderError('stale_revision', 'no'));
    renderGraph(provider, '?item=ACME-US-0042');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Stop waiting for ACME-T-0107' }),
    );
    expect(await screen.findByText('The item changed on disk')).toBeInTheDocument();
  });

  it('offers no editing in a read-only workspace', async () => {
    const provider = new FakeProvider();
    Object.assign(provider.capabilities, { write: false });
    renderGraph(provider, '?item=ACME-US-0042');
    await screen.findByRole('complementary');
    expect(document.querySelector('[data-handle]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Stop waiting/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Has to wait for')).not.toBeInTheDocument();
  });

  it('reads every page before it draws', async () => {
    const provider = new FakeProvider();
    const original = provider.listItems.bind(provider);
    vi.spyOn(provider, 'listItems').mockImplementation(async (filter) => {
      if (filter.limit !== 200) return original(filter);
      return filter.cursor
        ? { items: sampleItems.slice(2), total: sampleItems.length }
        : { items: sampleItems.slice(0, 2), nextCursor: 'next', total: sampleItems.length };
    });
    renderGraph(provider);
    expect(await card('ACME-US-0043')).toBeInTheDocument();
  });
});
