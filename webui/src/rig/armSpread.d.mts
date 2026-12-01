export type ArmSide = 'left' | 'right';
interface Joint { x: number; y: number; sign: number; faceHeight: number; seamY: number; cropY: number | null }
interface Layer {
  name: string; x: number; y: number; w: number; h: number;
  img: { width: number; height: number; data: Uint8ClampedArray };
}
export function isArmLayer(name: string): boolean;
export function findArmJoints(layers: Layer[], anchors: {
  face: { x0: number; x1: number; y0: number; y1: number }; neckPivot: { cx: number }; neckBottom: number;
}, canvas: { w: number; h: number }): Record<ArmSide, Joint | null>;
export function armPose(joint: Joint | null, amount: number):
  ((x: number, y: number, output: Float32Array, index: number) => void) | null;
