import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UIComponent } from '../types';
import { GraphRenderer } from './GraphRenderer';

const graph = vi.hoisted(() => ({
  getZoom: vi.fn(),
  zoomTo: vi.fn(),
  fitView: vi.fn(),
  focusElement: vi.fn(),
  destroy: vi.fn(),
}));

vi.mock('@antv/g6', () => ({
  Graph: class {
    getZoom = graph.getZoom;
    zoomTo = graph.zoomTo;
    fitView = graph.fitView;
    focusElement = graph.focusElement;
    destroy = graph.destroy;
    resize() {}
    async render() {}
  },
}));

const component: UIComponent = {
  id: 'process-card',
  type: 'graph',
  position: { colStart: 1, colSpan: 6 },
  params: { nodes: [{ id: 'first' }, { id: 'second' }] },
};

const readingView = { minZoom: 0.8, focusNodeId: 'first' };

beforeEach(() => {
  vi.resetAllMocks();
  graph.getZoom.mockReturnValue(0.9);
  graph.fitView.mockResolvedValue(undefined);
  graph.zoomTo.mockResolvedValue(undefined);
  graph.focusElement.mockResolvedValue(undefined);
});

afterEach(cleanup);

it('leaves the default fitting behavior intact', async () => {
  render(() => <GraphRenderer component={component} recenterLabel="Recenter" />);

  fireEvent.click(await screen.findByRole('button', { name: 'Recenter' }));
  expect(graph.fitView).toHaveBeenCalledOnce();
  expect(graph.getZoom).not.toHaveBeenCalled();
  expect(graph.zoomTo).not.toHaveBeenCalled();
  expect(graph.focusElement).not.toHaveBeenCalled();
});

it('keeps the fitted viewport when it meets the reading scale', async () => {
  render(() => (
    <GraphRenderer component={component} recenterLabel="Recenter" readingView={readingView} />
  ));

  fireEvent.click(await screen.findByRole('button', { name: 'Recenter' }));
  await waitFor(() => expect(graph.getZoom).toHaveBeenCalledTimes(2));
  expect(graph.fitView).toHaveBeenCalledOnce();
  expect(graph.zoomTo).not.toHaveBeenCalled();
  expect(graph.focusElement).not.toHaveBeenCalled();
});

it('zooms and focuses the selected node when fitting shrinks the labels', async () => {
  graph.getZoom.mockReturnValue(0.3);
  render(() => (
    <GraphRenderer component={component} recenterLabel="Recenter" readingView={readingView} />
  ));

  const recenter = await screen.findByRole('button', { name: 'Recenter' });
  expect(graph.zoomTo).toHaveBeenCalledExactlyOnceWith(0.8, false);
  expect(graph.focusElement).toHaveBeenCalledExactlyOnceWith('first', false);

  fireEvent.click(recenter);
  await waitFor(() => expect(graph.focusElement).toHaveBeenCalledTimes(2));
  expect(graph.fitView).toHaveBeenCalledExactlyOnceWith(undefined, false);
  expect(graph.zoomTo).toHaveBeenNthCalledWith(2, 0.8, false);
  expect(graph.focusElement).toHaveBeenNthCalledWith(2, 'first', false);
});

it('abandons the camera reposition when unmounted during zoom', async () => {
  const pendingZoom = Promise.withResolvers<void>();
  graph.getZoom.mockReturnValue(0.3);
  graph.zoomTo.mockReturnValue(pendingZoom.promise);
  const { unmount } = render(() => (
    <GraphRenderer component={component} recenterLabel="Recenter" readingView={readingView} />
  ));

  await waitFor(() => expect(graph.zoomTo).toHaveBeenCalledExactlyOnceWith(0.8, false));
  unmount();
  pendingZoom.resolve();
  await pendingZoom.promise;

  expect(graph.destroy).toHaveBeenCalledOnce();
  expect(graph.zoomTo).toHaveBeenCalledOnce();
  expect(graph.focusElement).not.toHaveBeenCalled();
});

it('keeps the same legend accessible when expanding and returning inline', async () => {
  render(() => (
    <GraphRenderer component={component} legend={<aside aria-label="Branch conditions">Review the lot</aside>} />
  ));

  const legend = await screen.findByRole('complementary', { name: 'Branch conditions' });
  fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(dialog.contains(legend)).toBe(true));
  fireEvent.click(screen.getByRole('button', { name: 'Close expanded view' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('complementary', { name: 'Branch conditions' })).toBe(legend);
});
