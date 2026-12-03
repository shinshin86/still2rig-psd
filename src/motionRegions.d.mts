export type CanvasPoint = [number, number];
export interface MotionRegion {
  layer: string;
  material: 'chain' | 'ribbon' | 'hem';
  parent?: number;
  pivot: CanvasPoint;
  tip: CanvasPoint;
  outline: CanvasPoint[];
  feather: number;
}
export function readMotionRegions(xmp: string | undefined, width: number, height: number, names: string[]): MotionRegion[];
