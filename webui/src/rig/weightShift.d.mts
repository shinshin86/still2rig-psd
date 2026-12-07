interface Bounds {
  bn: string; x: number; y: number; w: number; h: number;
  img?: { width: number; height: number; data: Uint8ClampedArray };
}
interface Anchors {
  face: { x0: number; x1: number; y0: number; y1: number; cy: number };
  neckBottom: number;
  neckPivot: { cx: number };
}
interface WeightShiftSupport {
  supportY: number; hipY: number; hipX: number; shoulderY: number; floorY: number;
  standing: boolean; stance: { left: number; right: number; groundedClothingY: number | null } | null;
  travel: number; lean: number;
}
export function locateWeightShift(layers: readonly Bounds[], anchors: Anchors,
  canvasWidth: number, canvasHeight: number): WeightShiftSupport | null;
export function groundStandingLegs(points: Float32Array, base: Float32Array,
  support: WeightShiftSupport | null, layer: Bounds, strength?: number): void;
export function applyWeightShift(points: Float32Array, support: WeightShiftSupport | null, amount: number): void;
