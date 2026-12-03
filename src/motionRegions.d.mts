export type CanvasPoint = [number, number];
export interface RegionGeometry {
  pivot: CanvasPoint;
  tip: CanvasPoint;
  outline: CanvasPoint[];
  feather: number;
}
export interface ClothFold extends RegionGeometry {
  lip: CanvasPoint;
  stiffness?: number;
}
export interface MotionRegion extends RegionGeometry {
  layer: string;
  material: 'chain' | 'ribbon' | 'hem';
  parent?: number;
  folds?: ClothFold[];
}
export function readMotionRegions(xmp: string | undefined, width: number, height: number, names: string[]): MotionRegion[];
