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
export interface BowPiece extends Omit<RegionGeometry, 'pivot'> {
  kind: 'loop' | 'tail';
}
export interface GarmentBow {
  knot: CanvasPoint;
  radius: number;
  pieces: BowPiece[];
}
export interface Ruffle {
  /** Left-to-right triples of canvas x, sewn-edge y and loose-edge y. */
  sections: [number, number, number][];
  feather: number;
}
export interface MotionRegion extends RegionGeometry {
  layer: string;
  material: 'chain' | 'ribbon' | 'hem';
  parent?: number;
  folds?: ClothFold[];
  bows?: GarmentBow[];
  ruffles?: Ruffle[];
}
export function readMotionRegions(xmp: string | undefined, width: number, height: number, names: string[]): MotionRegion[];
