import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { beforeEach, expect, it, vi } from 'vitest';
import type { UIComponent } from '../types';
import { GraphRenderer, type GraphCameraControls, type GraphCameraSnapshot } from './GraphRenderer';

const engine = vi.hoisted(() => ({
  render: vi.fn(async () => {}),
  fitView: vi.fn(async () => {}),
  focusElement: vi.fn(async () => {}),
  getSize: vi.fn(() => [500, 300]),
  getZoom: vi.fn(() => 1.25),
  getViewportByCanvas: vi.fn(() => [40, 30, 0]),
  zoomTo: vi.fn(async (_zoom: number, _animate: boolean) => {}),
  translateBy: vi.fn(async (_delta: [number, number], _animate: boolean) => {}),
}));

vi.mock('@antv/g6', () => ({
  Graph: class {
    render = engine.render;
    fitView = engine.fitView;
    focusElement = engine.focusElement;
    getSize = engine.getSize;
    getZoomRange = () => [0.01, 10];
    getZoom = engine.getZoom;
    getViewportByCanvas = engine.getViewportByCanvas;
    zoomTo = engine.zoomTo;
    translateBy = engine.translateBy;
    resize() {}
    destroy() {}
  },
}));

const component: UIComponent = {
  id: 'card',
  type: 'graph',
  position: { colStart: 1, colSpan: 6 },
  params: { nodes: [{ id: 'start' }] },
};

const saved: GraphCameraSnapshot = {
  zoom: 1.25,
  origin: [90, 75],
  width: 500,
  height: 300,
  fullscreen: false,
};

beforeEach(() => vi.clearAllMocks());

it('exposes controls after the graph render and initial reading view', async () => {
  let finishRender!: () => void;
  engine.render.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finishRender = resolve;
  }));
  let finishFocus!: () => void;
  engine.focusElement.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finishFocus = resolve;
  }));
  engine.getZoom.mockReturnValueOnce(0.5);
  const ready = vi.fn<(camera: GraphCameraControls) => void>();
  render(() => (
    <GraphRenderer component={component} readingView={{ minZoom: 0.8, focusNodeId: 'start' }} onCameraReady={ready} />
  ));
  await waitFor(() => expect(engine.render).toHaveBeenCalledOnce());
  expect(ready).not.toHaveBeenCalled();
  finishRender();
  await waitFor(() => expect(engine.focusElement).toHaveBeenCalledOnce());
  expect(ready).not.toHaveBeenCalled();
  finishFocus();
  await waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const camera = ready.mock.calls[0][0];
  expect(camera.capture()).toEqual({ ...saved, origin: [40, 30] });

  expect(await camera.restore(saved)).toBe(true);
  expect(engine.zoomTo.mock.calls).toEqual([[0.8, false], [1.25, false]]);
  expect(engine.translateBy).toHaveBeenCalledExactlyOnceWith([50, 45], false);
});

it.each([
  { width: 499 },
  { height: 299 },
  { fullscreen: true },
  { zoom: Infinity },
  { zoom: 11 },
  { origin: [NaN, 0] as const },
  { origin: [1e30, 0] as const },
])('rejects incompatible camera geometry %# before changing G6', async (incompatible) => {
  const ready = vi.fn<(camera: GraphCameraControls) => void>();
  render(() => <GraphRenderer component={component} onCameraReady={ready} />);
  await waitFor(() => expect(ready).toHaveBeenCalledOnce());
  expect(await ready.mock.calls[0][0].restore({ ...saved, ...incompatible })).toBe(false);
  expect(engine.zoomTo).not.toHaveBeenCalled();
  expect(engine.translateBy).not.toHaveBeenCalled();
});

it('rejects same-size inline snapshots in fullscreen when only camera controls are enabled', async () => {
  const ready = vi.fn<(camera: GraphCameraControls) => void>();
  render(() => <GraphRenderer component={component} onCameraReady={ready} />);
  await waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const camera = ready.mock.calls[0][0];
  const inline = camera.capture()!;
  expect(inline.fullscreen).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
  const dialog = await screen.findByRole('dialog');
  const fullscreen = camera.capture()!;
  expect(await camera.restore(inline)).toBe(false);
  expect(fullscreen).toEqual({ ...inline, fullscreen: true });
  expect(engine.zoomTo).not.toHaveBeenCalled();

  fireEvent.click(within(dialog).getByRole('button', { name: 'Close expanded view' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await camera.restore(fullscreen)).toBe(false);
  expect(await camera.restore(inline)).toBe(true);
  expect(engine.fitView).not.toHaveBeenCalled();
});

it('rejects camera operations until the queued inline fit completes after fullscreen recenter', async () => {
  const ready = vi.fn<(camera: GraphCameraControls) => void>();
  render(() => (
    <GraphRenderer component={component} recenterLabel="Recenter" onCameraReady={ready} />
  ));
  await waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const camera = ready.mock.calls[0][0];
  const inline = camera.capture()!;

  fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Recenter' }));
  await waitFor(() => expect(camera.capture()?.fullscreen).toBe(true));
  expect(engine.fitView).toHaveBeenCalledOnce();

  let runFrame!: FrameRequestCallback;
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementationOnce((callback) => {
    runFrame = callback;
    return 0;
  });
  try {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close expanded view' }));
    await waitFor(() => expect(frame).toHaveBeenCalledOnce());
    expect(engine.fitView).toHaveBeenCalledOnce();
    expect(await camera.restore(inline)).toBe(false);
    expect(camera.capture()).toBeUndefined();

    let finishFit!: () => void;
    engine.fitView.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishFit = resolve;
    }));
    runFrame(0);
    expect(engine.fitView).toHaveBeenCalledTimes(2);
    expect(await camera.restore(inline)).toBe(false);
    expect(camera.capture()).toBeUndefined();
    expect(engine.zoomTo).not.toHaveBeenCalled();
    finishFit();
    await waitFor(() => expect(camera.capture()).toEqual(inline));
    expect(await camera.restore(inline)).toBe(true);
  } finally {
    frame.mockRestore();
  }
});

it('recenter and teardown invalidate a pending restore before translation', async () => {
  const ready = vi.fn<(camera: GraphCameraControls) => void>();
  const view = render(() => (
    <GraphRenderer component={component} recenterLabel="Recenter" onCameraReady={ready} />
  ));
  await waitFor(() => expect(ready).toHaveBeenCalledOnce());
  const camera = ready.mock.calls[0][0];

  let finishZoom!: () => void;
  engine.zoomTo.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finishZoom = resolve;
  }));
  const recentered = camera.restore(saved);
  fireEvent.click(screen.getByRole('button', { name: 'Recenter' }));
  finishZoom();
  expect(await recentered).toBe(false);
  expect(engine.fitView).toHaveBeenCalledOnce();

  engine.zoomTo.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finishZoom = resolve;
  }));
  const unmounted = camera.restore(saved);
  view.unmount();
  finishZoom();
  expect(await unmounted).toBe(false);
  expect(camera.capture()).toBeUndefined();
  expect(await camera.restore(saved)).toBe(false);
  expect(engine.zoomTo).toHaveBeenCalledTimes(2);
  expect(engine.translateBy).not.toHaveBeenCalled();
});
