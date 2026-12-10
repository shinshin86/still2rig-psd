import type { PsdAvatar } from 'still2rig-psd-runtime';
import type { CameraPosition } from './codeSnippets';

interface Point {
  x: number;
  y: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function bindCameraGestures(
  canvas: HTMLCanvasElement,
  getAvatar: () => PsdAvatar | null,
  onChange: (camera: CameraPosition) => void,
) {
  const pointers = new Map<number, Point>();
  let keepVisible: Point | null = null;

  function moveCamera(from: Point, to: Point, zoom: number) {
    const avatar = getAvatar();
    if (!avatar) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const view = avatar.getCamera();
    const scale = clamp(view.scale * zoom, 0.5, 3);
    if (from.x === to.x && from.y === to.y && scale === view.scale) return;

    // Keep the part that started in the middle of the chosen framing in view.
    // Store its position in canvas pixels so resizing the stage preserves it.
    keepVisible ??= { x: -view.x * canvas.width / view.scale, y: -view.y * canvas.height / view.scale };
    const ratio = scale / view.scale;
    const anchorX = (from.x - rect.left) / rect.width - 0.5;
    const anchorY = (from.y - rect.top) / rect.height - 0.5;
    const x = anchorX + (view.x - anchorX) * ratio + (to.x - from.x) / rect.width;
    const y = anchorY + (view.y - anchorY) * ratio + (to.y - from.y) / rect.height;
    const visibleX = -keepVisible.x * scale / canvas.width;
    const visibleY = -keepVisible.y * scale / canvas.height;
    const next = {
      x: clamp(x, visibleX - 0.45, visibleX + 0.45),
      y: clamp(y, visibleY - 0.45, visibleY + 0.45),
      scale,
    };
    if (next.x === view.x && next.y === view.y && next.scale === view.scale) return;
    avatar.setCamera({ ...next, duration: 0, allowExtendedOffsets: true });
    onChange(avatar.getCamera());
  }

  function finishPointer(event: PointerEvent) {
    pointers.delete(event.pointerId);
    if (pointers.size === 0) canvas.classList.remove('camera-dragging');
  }

  canvas.addEventListener('pointerdown', event => {
    if (!getAvatar() || event.button !== 0 || pointers.size === 2) return;
    if (pointers.size && (event.pointerType !== 'touch' || event.isPrimary)) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    canvas.classList.add('camera-dragging');
  });

  canvas.addEventListener('pointermove', event => {
    const from = pointers.get(event.pointerId);
    if (!from) return;
    const to = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, to);
    if (pointers.size === 1) {
      moveCamera(from, to, 1);
      return;
    }

    const other = Array.from(pointers.entries()).find(([id]) => id !== event.pointerId)![1];
    const distance = Math.hypot(from.x - other.x, from.y - other.y);
    const nextDistance = Math.hypot(to.x - other.x, to.y - other.y);
    moveCamera(
      { x: (from.x + other.x) / 2, y: (from.y + other.y) / 2 },
      { x: (to.x + other.x) / 2, y: (to.y + other.y) / 2 },
      distance > 1 ? nextDistance / distance : 1,
    );
  });

  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);
  canvas.addEventListener('lostpointercapture', finishPointer);

  canvas.addEventListener('wheel', event => {
    if (!getAvatar()) return;
    event.preventDefault();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? canvas.clientHeight : 1;
    const point = { x: event.clientX, y: event.clientY };
    moveCamera(point, point, Math.exp(-event.deltaY * unit * 0.002));
  }, { passive: false });

  return function resetGestures() {
    for (const pointerId of pointers.keys()) {
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    }
    pointers.clear();
    canvas.classList.remove('camera-dragging');
    keepVisible = null;
  };
}
