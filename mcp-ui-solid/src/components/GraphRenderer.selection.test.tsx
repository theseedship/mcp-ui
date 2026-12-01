import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createSignal, Show } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UIComponent } from '../types';
import { GraphRenderer } from './GraphRenderer';

const graph = vi.hoisted(() => ({
  construct: vi.fn(),
  render: vi.fn(),
  setElementState: vi.fn(),
  getElementState: vi.fn(),
  setNode: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
  fitView: vi.fn(),
  getZoom: vi.fn(),
  focusElement: vi.fn(),
  destroy: vi.fn(),
}));

vi.mock('@antv/g6', () => ({
  Graph: class {
    constructor({ container }: { container: HTMLElement }) {
      Object.assign(container.style, { position: 'relative', display: 'grid', isolation: 'isolate' });
      graph.construct(container);
    }
    render = graph.render;
    setElementState = graph.setElementState;
    getElementState = graph.getElementState;
    setNode = graph.setNode;
    on = graph.on;
    off = graph.off;
    fitView = graph.fitView;
    getZoom = graph.getZoom;
    focusElement = graph.focusElement;
    destroy = graph.destroy;
    getOptions() { return { node: { state: { existing: { lineWidth: 2 } } } }; }
  },
}));

const component: UIComponent = {
  id: 'card-1',
  type: 'graph',
  position: { colStart: 1, colSpan: 6 },
  params: { nodes: [{ id: 'first' }, { id: 'second' }] },
};

const controlledSelection = 'mcp-ui-controlled-selection';

beforeEach(() => {
  vi.resetAllMocks();
  const states: Record<string, string[]> = { first: ['selected'], second: ['active'] };
  graph.render.mockResolvedValue(undefined);
  graph.getElementState.mockImplementation((id: string) => states[id]);
  graph.setElementState.mockImplementation(async (updates) => {
    Object.assign(states, updates);
  });
});

afterEach(cleanup);

it('updates the live graph from external step buttons while preserving other states and the viewport', async () => {
  render(() => {
    const [selected, setSelected] = createSignal<string | undefined>('first');
    return (
      <>
        <button onClick={() => setSelected('second')}>Second step</button>
        <button onClick={() => setSelected('missing')}>Removed step</button>
        <GraphRenderer component={component} selectedNodeId={selected()} />
      </>
    );
  });

  await waitFor(() => expect(graph.setElementState).toHaveBeenLastCalledWith({
    first: ['selected', controlledSelection],
  }, false));
  expect(graph.setNode).toHaveBeenCalledExactlyOnceWith({
    state: {
      existing: { lineWidth: 2 },
      [controlledSelection]: expect.objectContaining({ halo: true, lineWidth: 4 }),
    },
  });
  const button = screen.getByRole('button', { name: 'Second step' });
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(graph.setElementState).toHaveBeenLastCalledWith({
    first: ['selected'],
    second: ['active', controlledSelection],
  }, false));
  expect(document.activeElement).toBe(button);

  fireEvent.click(screen.getByRole('button', { name: 'Removed step' }));
  await waitFor(() => expect(graph.setElementState).toHaveBeenLastCalledWith({
    second: ['active'],
  }, false));
  expect(graph.getElementState).not.toHaveBeenCalledWith('missing');
  expect(graph.construct).toHaveBeenCalledOnce();
  expect(graph.render).toHaveBeenCalledOnce();
  expect(graph.fitView).not.toHaveBeenCalled();
  expect(graph.getZoom).not.toHaveBeenCalled();
  expect(graph.focusElement).not.toHaveBeenCalled();
});

it('applies the latest request after rendering and ignores the outgoing revision', async () => {
  const pending = Promise.withResolvers<void>();
  graph.render.mockReturnValue(pending.promise);
  const [selected, setSelected] = createSignal<string | undefined>('first');
  const [revision, setRevision] = createSignal(component.id);
  render(() => (
    <GraphRenderer component={{ ...component, id: revision() }} selectedNodeId={selected()} />
  ));
  await waitFor(() => expect(graph.render).toHaveBeenCalledOnce());

  setSelected('second');
  expect(graph.setElementState).not.toHaveBeenCalled();
  pending.resolve();
  await waitFor(() => expect(graph.setElementState).toHaveBeenCalledExactlyOnceWith({
    second: ['active', controlledSelection],
  }, false));

  setRevision('card-2');
  await waitFor(() => expect(graph.setElementState).toHaveBeenLastCalledWith({
    second: ['active'],
  }, false));
  setSelected('first');
  expect(graph.setElementState).toHaveBeenCalledTimes(2);
});

it('reports clicks for mounted nodes and removes the listener on unmount', async () => {
  const clicked = vi.fn();
  const view = render(() => <GraphRenderer component={component} onNodeClick={clicked} />);
  await waitFor(() => expect(graph.on).toHaveBeenCalledExactlyOnceWith('node:click', expect.any(Function)));
  const listener = graph.on.mock.calls[0][1];
  listener({ target: { id: 'missing' } });
  listener({ target: { id: 'second' } });
  expect(clicked).toHaveBeenCalledExactlyOnceWith('second');
  expect(graph.setElementState).not.toHaveBeenCalled();

  view.unmount();
  expect(graph.off).toHaveBeenCalledExactlyOnceWith('node:click', listener);
  listener({ target: { id: 'first' } });
  expect(clicked).toHaveBeenCalledOnce();
});

it('does not apply an update after unmount during rendering', async () => {
  const pending = Promise.withResolvers<void>();
  graph.render.mockReturnValue(pending.promise);
  const [mounted, setMounted] = createSignal(true);
  render(() => (
    <Show when={mounted()}>
      <GraphRenderer component={component} selectedNodeId="second" />
    </Show>
  ));
  await waitFor(() => expect(graph.render).toHaveBeenCalledOnce());
  setMounted(false);
  pending.resolve();
  await pending.promise;

  expect(graph.destroy).toHaveBeenCalledOnce();
  expect(graph.setElementState).not.toHaveBeenCalled();
  expect(graph.on).not.toHaveBeenCalled();
});

it('preserves the engine canvas host styles through the export menu and fullscreen', async () => {
  render(() => {
    const [selected, setSelected] = createSignal('first');
    const [height, setHeight] = createSignal('400px');
    return (
      <>
        <button onClick={() => setSelected('second')}>Second step</button>
        <button onClick={() => setHeight('470px')}>Change height</button>
        <GraphRenderer
          component={{ ...component, params: { ...component.params, height: height() } }}
          selectedNodeId={selected()}
        />
      </>
    );
  });

  await waitFor(() => expect(graph.setElementState).toHaveBeenCalledTimes(1));
  const host = graph.construct.mock.calls[0][0] as HTMLElement;
  function expectEngineStyle(height: string) {
    expect(host.style.position).toBe('relative');
    expect(host.style.display).toBe('grid');
    expect(host.style.isolation).toBe('isolate');
    expect(host.style.height).toBe(height);
    expect(host.style.width).toBe('100%');
  }
  expectEngineStyle('400px');

  fireEvent.click(screen.getByRole('button', { name: 'Export graph' }));
  await screen.findByRole('menu');
  expectEngineStyle('400px');
  fireEvent.click(screen.getByRole('button', { name: 'Export graph' }));
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Second step' }));
  await waitFor(() => expect(graph.setElementState).toHaveBeenCalledTimes(2));
  expectEngineStyle('400px');

  fireEvent.click(screen.getByRole('button', { name: 'Change height' }));
  await waitFor(() => expectEngineStyle('470px'));

  fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(dialog.contains(host)).toBe(true));
  expectEngineStyle('470px');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close expanded view' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expectEngineStyle('470px');
  expect(graph.construct).toHaveBeenCalledOnce();
});
