import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { afterEach, expect, it, vi } from 'vitest';
import type { UIComponent } from '../types';
import { GraphRenderer } from './GraphRenderer';

const graph = vi.hoisted(() => ({
  toDataURL: vi.fn(),
  fitView: vi.fn(async () => {}),
}));

vi.mock('@antv/g6', () => ({
  Graph: class {
    toDataURL = graph.toDataURL;
    fitView = graph.fitView;
    resize() {}
    async render() {}
    destroy() {}
  },
}));

const component: UIComponent = {
  id: 'process-card',
  type: 'graph',
  position: { colStart: 1, colSpan: 6 },
  params: { nodes: [{ id: 'receive' }, { id: 'check' }] },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

async function selectPng(dialog?: HTMLElement) {
  const toolbar = dialog ? within(dialog) : screen;
  fireEvent.click(toolbar.getByRole('button', { name: 'Export graph' }));
  fireEvent.click(within(await screen.findByRole('menu')).getByRole('button', { name: /Download PNG/ }));
}

it('downloads a PNG without a fetch when connect-src blocks data URLs', async () => {
  const pngSignature = 'iVBORw0KGgo=';
  graph.toDataURL.mockResolvedValue(`data:image/png;base64,${pngSignature}`);
  const fetch = vi.fn().mockRejectedValue(new TypeError('CSP blocked the request'));
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:graph');
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL() {}
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(() => <GraphRenderer component={component} recenterLabel="Recenter" />);
  await screen.findByRole('button', { name: 'Recenter' });

  await selectPng();
  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(fetch).not.toHaveBeenCalled();
  expect(graph.toDataURL).toHaveBeenCalledWith({ type: 'image/png' });

  const blob = createObjectURL.mock.calls[0][0];
  expect(blob).toBeInstanceOf(Blob);
  expect(blob.type).toBe('image/png');
  expect(blob.size).toBe(8);
  expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('graph.png');
});

it('reports a PNG failure while the same graph can still recenter and return inline', async () => {
  graph.toDataURL.mockRejectedValue(new Error('Canvas export failed'));
  render(() => <GraphRenderer component={component} recenterLabel="Recenter" />);

  const recenter = await screen.findByRole('button', { name: 'Recenter' });
  fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
  const dialog = await screen.findByRole('dialog');
  await selectPng(dialog);
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

  expect(within(dialog).getByRole('alert').textContent).toBe('PNG export failed');
  expect(within(dialog).queryByRole('table')).toBeNull();
  expect(within(dialog).getByRole('button', { name: 'Recenter' })).toBe(recenter);
  fireEvent.click(recenter);
  expect(graph.fitView).toHaveBeenCalledExactlyOnceWith(undefined, false);

  fireEvent.click(within(dialog).getByRole('button', { name: 'Close expanded view' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Recenter' })).toBe(recenter));
});
