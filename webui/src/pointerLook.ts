import type { Anime25RigResult } from './rig/anime25Rig';

interface Point { x: number; y: number }
interface PointerView {
  rig: Anime25RigResult;
  scale?: number;
  offsetX?: number;
  offsetY?: number;
}

function eyeCenter(rig: Anime25RigResult): Point {
  const { eyeL, eyeR, face } = rig.anchors as {
    eyeL?: { icx: number; icy: number };
    eyeR?: { icx: number; icy: number };
    face?: { cx: number; cy: number };
  };
  return {
    x: eyeL && eyeR ? (eyeL.icx + eyeR.icx) / 2 : face?.cx ?? rig.canvas.w / 2,
    y: eyeL && eyeR ? (eyeL.icy + eyeR.icy) / 2 : eyeL?.icy ?? eyeR?.icy ?? face?.cy ?? rig.canvas.h / 2,
  };
}

// Project the face and each visible edge into CSS pixels, including the preview's pan and zoom.
function axisTarget(
  pointer: number, viewport: number, model: number, center: number,
  fitScale: number, zoom: number, pan: number,
): number | null {
  const frameStart = (viewport - model * fitScale) / 2;
  const drawingStart = frameStart + ((1 - zoom) * model / 2 + pan) * fitScale;
  // The extended renderer may widen the canvas beyond the PSD frame so zoomed
  // arms stay visible; any drawn pixel inside the visible canvas can be looked at.
  const near = Math.max(0, drawingStart);
  const far = Math.min(viewport, drawingStart + model * fitScale * zoom);
  if (far <= near || pointer < near || pointer > far) return null;
  const origin = drawingStart + center * zoom * fitScale;
  const delta = pointer - origin;
  const reach = Math.max((far - near) / 4, delta < 0 ? origin - near : far - origin);
  return Math.max(-1, Math.min(1, delta / reach));
}

export function installPointerLook(
  canvas: HTMLCanvasElement,
  onTarget: (target: Point | null) => void,
  readView: (event: PointerEvent) => PointerView | null,
): () => void {
  const listeners = new AbortController();
  const options = { passive: true, signal: listeners.signal };
  let activePointer: number | null = null;
  let touchStart = 0;
  let releaseTimer: number | undefined;

  function release() {
    clearTimeout(releaseTimer);
    releaseTimer = undefined;
    if (activePointer !== null) onTarget(null);
    activePointer = null;
  }

  function point(event: PointerEvent) {
    if (!event.isPrimary) return;
    if (event.pointerType === 'touch' && !event.buttons) return;
    clearTimeout(releaseTimer);
    releaseTimer = undefined;
    const view = readView(event);
    if (!view || !canvas.clientWidth || !canvas.clientHeight) return release();
    const { rig, scale = 1, offsetX = 0, offsetY = 0 } = view;
    const { w, h } = rig.canvas;
    const { clientWidth: width, clientHeight: height } = canvas;
    const rect = canvas.getBoundingClientRect();
    const pointerX = event.clientX - rect.left - canvas.clientLeft;
    const pointerY = event.clientY - rect.top - canvas.clientTop;
    const fit = getComputedStyle(canvas).objectFit === 'cover' ? Math.max : Math.min;
    const fitScale = fit(width / w, height / h);
    const origin = eyeCenter(rig);
    const x = axisTarget(pointerX, width, w, origin.x, fitScale, scale, offsetX);
    const y = axisTarget(pointerY, height, h, origin.y, fitScale, scale, offsetY);
    if (x === null || y === null) return release();
    if (event.type === 'pointerdown' && event.pointerType === 'touch') touchStart = performance.now();
    activePointer = event.pointerId;
    onTarget({ x, y });
  }

  canvas.addEventListener('pointerdown', point, options);
  canvas.addEventListener('pointermove', point, options);
  canvas.addEventListener('pointerup', event => {
    if (event.pointerType !== 'touch') return point(event);
    if (activePointer !== event.pointerId) return;
    // Give a quick tap time to reach the eyes before returning to idle.
    releaseTimer = window.setTimeout(release, Math.max(0, 180 - (performance.now() - touchStart)));
  }, options);
  function leave(event: PointerEvent) {
    if (activePointer === event.pointerId && releaseTimer === undefined) release();
  }
  canvas.addEventListener('pointerleave', leave, options);
  canvas.addEventListener('lostpointercapture', event => {
    if (event.buttons) leave(event);
  }, options);
  canvas.addEventListener('pointercancel', event => {
    if (activePointer === event.pointerId) release();
  }, options);
  window.addEventListener('blur', release, options);
  window.addEventListener('pagehide', release, options);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); }, options);
  return () => { listeners.abort(); release(); };
}
