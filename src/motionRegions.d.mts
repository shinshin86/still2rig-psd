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
export type ExpressionId = 'neutral' | 'joy' | 'shy' | 'angry' | 'sad' | 'surprised' | 'flustered' | 'unamused' | 'wink';
export interface RegionPhysics {
  stiffness?: number;
  damping?: number;
  gain?: number;
  gravity?: number;
  bounce?: number;
}
export interface RegionAttachment {
  mode?: 'deform' | 'plate' | 'hang' | 'stand';
  followLayer?: string;
  anchor?: CanvasPoint;
}
export interface RegionIdleTwitch {
  minInterval: number;
  maxInterval: number;
  impulse: number;
  count?: number;
  gap?: number;
}
export interface MotionRegion extends RegionGeometry {
  layer: string;
  material: 'chain' | 'ribbon' | 'hem' | 'tuft' | 'rigid';
  parent?: number;
  folds?: ClothFold[];
  bows?: GarmentBow[];
  id?: string;
  stiff?: boolean;
  physics?: RegionPhysics;
  attachment?: RegionAttachment;
  expressionAngles?: Partial<Record<ExpressionId, number>>;
  idleTwitch?: RegionIdleTwitch;
}
export function validateMotionRegions(value: unknown, width: number, height: number, layerNames: string[]): MotionRegion[];
export function encodeMotionRegions(value: unknown, width: number, height: number, names: string[]): string;
export function encodeMotionRegionElement(value: unknown, width: number, height: number, names: string[]): string;
export function readMotionRegions(xmp: string | undefined, width: number, height: number, names: string[]): MotionRegion[];
