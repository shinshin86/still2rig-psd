interface GarmentLayer {
  x: number;
  y: number;
  w: number;
  h: number;
  img: { width: number; height: number; data: Uint8ClampedArray };
}

interface GarmentAnchors {
  face: { x0: number; x1: number; y0: number; y1: number };
  neckPivot: { cx: number };
  neckBottom: number;
}

export function createGarmentWeightField(
  kind: 'shirt' | 'sleeve' | 'skirt',
  layer: GarmentLayer,
  anchors: GarmentAnchors,
  canvasWidth: number,
  canvasHeight: number,
): { sample(x: number, y: number): number };
