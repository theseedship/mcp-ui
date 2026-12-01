import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { beforeEach, expect, it, vi } from 'vitest';
import type { UIComponent } from '../types';
import { GraphRenderer } from './GraphRenderer';

const graph = vi.hoisted(() => ({
  construct: vi.fn(),
  render: vi.fn(async () => {}),
  resize: vi.fn(),
  fitView: vi.fn(async () => {}),
}));
vi.mock('@antv/g6', () => ({
  Graph: class {
    render = graph.render;
    resize = graph.resize;
    fitView = graph.fitView;
    destroy() {}
    constructor(options: unknown) {
      graph.construct(options);
    }
  },
}));

const component: UIComponent = {
  id: 'process-card',
  type: 'graph',
  position: { colStart: 1, colSpan: 6 },
  params: { nodes: [{ id: 'receive' }, { id: 'check' }] },
};

beforeEach(() => vi.clearAllMocks());

it('keeps the existing graph toolbar when the host does not opt in', async () => {
  render(() => <GraphRenderer component={component} />);
  await waitFor(() => expect(graph.render).toHaveBeenCalledOnce());
  expect(screen.getByRole('button', { name: 'Export graph' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /recenter|recentrer/i })).toBeNull();
});

it.each(['Recentrer', 'Recenter'])('fits the same graph inline and fullscreen with %s', async (label) => {
  render(() => (
    <GraphRenderer component={component} toolbarVariant="always-visible" recenterLabel={label} />
  ));

  const button = await screen.findByRole('button', { name: label });
  const exportButton = screen.getByRole('button', { name: 'Export graph' });
  fireEvent.click(button);
  expect(graph.resize).toHaveBeenCalledOnce();
  expect(graph.fitView).toHaveBeenCalledExactlyOnceWith(undefined, false);

  fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('button', { name: label })).toBe(button);
  expect(within(dialog).getByRole('button', { name: 'Export graph' })).toBe(exportButton);
  fireEvent.click(button);
  expect(graph.resize).toHaveBeenCalledTimes(2);
  expect(graph.fitView).toHaveBeenCalledTimes(2);
  expect(graph.fitView).toHaveBeenLastCalledWith(undefined, false);

  fireEvent.click(within(dialog).getByRole('button', { name: 'Close expanded view' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: label })).toBe(button);
    expect(graph.resize).toHaveBeenCalledTimes(3);
    expect(graph.fitView).toHaveBeenCalledTimes(3);
  });
  expect(graph.construct).toHaveBeenCalledOnce();
  expect(graph.render).toHaveBeenCalledOnce();
});
