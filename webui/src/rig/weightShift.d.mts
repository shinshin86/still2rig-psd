interface Bounds { bn: string; x: number; y: number; w: number; h: number }
interface Anchors {
  face: { x0: number; x1: number; y0: number; y1: number; cy: number };
  neckBottom: number;
  neckPivot: { cx: number };
}
interface WeightShiftSupport {
  supportY: number; hipY: number; hipX: number; shoulderY: number;
  standing: boolean; travel: number; lean: number;
}
export function locateWeightShift(layers: readonly Bounds[], anchors: Anchors,
  canvasWidth: number, canvasHeight: number): WeightShiftSupport | null;
export function applyWeightShift(points: Float32Array, support: WeightShiftSupport | null, amount: number): void;
