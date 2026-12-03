export interface Pendant {
  left: number;
  right: number;
  top: number;
  bottom: number;
  pivotX: number;
  root: number;
}
export function findHangingHeadwear(image: { width: number; height: number; data: Uint8ClampedArray }, faceHeight: number): Pendant[];
