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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

async function openPngMenu(dialog?: HTMLElement) {
  const toolbar = dialog ? within(dialog) : screen;
  fireEvent.click(toolbar.getByRole('button', { name: 'Export graph' }));
  return within(await screen.findByRole('menu')).getByRole<HTMLButtonElement>('button', { name: /Download PNG/ });
}

async function selectPng(dialog?: HTMLElement) {
  fireEvent.click(await openPngMenu(dialog));
}

const pngDataUrl = 'data:image/png;base64,iVBORw0KGgo=';

function observeDownloads() {
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:graph');
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL() {}
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return { createObjectURL, click };
}

it('downloads a PNG without a fetch when connect-src blocks data URLs', async () => {
  graph.toDataURL.mockResolvedValue(pngDataUrl);
  const fetch = vi.fn().mockRejectedValue(new TypeError('CSP blocked the request'));
  vi.stubGlobal('fetch', fetch);
  const { createObjectURL, click } = observeDownloads();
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

it('ignores a second PNG click while an export is pending', async () => {
  graph.toDataURL.mockReturnValue(new Promise(() => {}));
  render(() => <GraphRenderer component={component} recenterLabel="Recenter" />);
  await screen.findByRole('button', { name: 'Recenter' });

  vi.useFakeTimers();
  const png = await openPngMenu();
  fireEvent.click(png);
  fireEvent.click(png);
  await vi.advanceTimersByTimeAsync(0);

  expect(graph.toDataURL).toHaveBeenCalledOnce();
  expect(png.disabled).toBe(true);
});

it('recovers from a stalled PNG export and ignores its late result after retry', async () => {
  let completeFirst!: (url: string) => void;
  graph.toDataURL.mockReturnValueOnce(new Promise<string>((resolve) => {
    completeFirst = resolve;
  })).mockResolvedValueOnce(pngDataUrl);
  const { click } = observeDownloads();
  render(() => <GraphRenderer component={component} recenterLabel="Recenter" />);
  const recenter = await screen.findByRole('button', { name: 'Recenter' });

  vi.useFakeTimers();
  await selectPng();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('alert').textContent).toBe('PNG export failed');
  fireEvent.click(recenter);
  expect(graph.fitView).toHaveBeenCalledOnce();

  await selectPng();
  await vi.advanceTimersByTimeAsync(0);
  expect(graph.toDataURL).toHaveBeenCalledTimes(2);
  expect(click).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();

  completeFirst(pngDataUrl);
  await vi.advanceTimersByTimeAsync(0);
  expect(click).toHaveBeenCalledOnce();
});

it('clears the export deadline at unmount and discards a late PNG result', async () => {
  let complete!: (url: string) => void;
  graph.toDataURL.mockReturnValue(new Promise<string>((resolve) => {
    complete = resolve;
  }));
  const { click } = observeDownloads();
  const { unmount } = render(() => <GraphRenderer component={component} recenterLabel="Recenter" />);
  await screen.findByRole('button', { name: 'Recenter' });

  vi.useFakeTimers();
  await selectPng();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
  complete(pngDataUrl);
  await vi.advanceTimersByTimeAsync(0);
  expect(click).not.toHaveBeenCalled();
});
