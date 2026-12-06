export type CameraPreset = 'full' | 'bust' | 'face';
export type CameraView = { offsetX: number; offsetY: number; scale: number };

interface CameraGeometry {
  canvasWidth: number;
  canvasHeight: number;
  face: { x0: number; y0: number; x1: number; y1: number };
}

export function isCameraPreset(value: unknown): value is CameraPreset {
  return value === 'full' || value === 'bust' || value === 'face';
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const cameraDuration = .42;

export function computeCameraPreset(preset: CameraPreset, { canvasWidth, canvasHeight, face }: CameraGeometry): CameraView {
  if (preset === 'full') return { offsetX: 0, offsetY: 0, scale: .9 };
  const faceHeight = Math.max(1, face.y1 - face.y0);
  const width = Number.isFinite(canvasWidth) && canvasWidth > 0 ? canvasWidth : 1;
  const height = Number.isFinite(canvasHeight) && canvasHeight > 0 ? canvasHeight : 1;
  const x = (face.x0 + face.x1) / 2, y = (face.y0 + face.y1) / 2;
  const tx = Number.isFinite(x) ? x : width / 2, ty = Number.isFinite(y) ? y : height / 2;
  const bust = preset === 'bust';
  const scale = clamp(height * (bust ? .24 : .41) / (Number.isNaN(faceHeight) ? 1 : faceHeight),
    bust ? 1.15 : 1.45, bust ? 1.85 : 2.8);
  return {
    offsetX: clamp((width / 2 - tx) * scale, -2 * width, 2 * width),
    offsetY: clamp(height * ((bust ? .36 : .52) - .5) - (ty - height / 2) * scale, -2 * height, 2 * height),
    scale,
  };
}

type Transition = { from: CameraView; to: CameraView; elapsed: number; duration: number };
export function createCameraState(view: CameraView = { offsetX: 0, offsetY: 0, scale: 1 }) {
  return { view: { ...view }, transition: null as Transition | null };
}

export type CameraState = ReturnType<typeof createCameraState>;

export function snapCamera(state: CameraState, view: CameraView) {
  Object.assign(state.view, view);
  state.transition = null;
}

export function startCameraTransition(state: CameraState, to: CameraView, duration = cameraDuration) {
  if (!Number.isFinite(duration)) duration = cameraDuration;
  const from = state.view;
  if (duration <= 0 || (from.offsetX === to.offsetX && from.offsetY === to.offsetY && from.scale === to.scale)) {
    snapCamera(state, to);
    return;
  }
  state.transition = { from: { ...from }, to: { ...to }, elapsed: 0, duration };
}

export function advanceCamera(state: CameraState, dt: number) {
  const move = state.transition;
  if (!move) return state.view;
  move.elapsed += dt;
  if (move.elapsed >= move.duration - 1e-9) {
    snapCamera(state, move.to);
  } else {
    const t = move.elapsed / move.duration, ease = t * t * (3 - 2 * t);
    const { from, to } = move;
    state.view.offsetX = from.offsetX + (to.offsetX - from.offsetX) * ease;
    state.view.offsetY = from.offsetY + (to.offsetY - from.offsetY) * ease;
    state.view.scale = from.scale + (to.scale - from.scale) * ease;
  }
  return state.view;
}
