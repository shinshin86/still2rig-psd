interface ArmBounds {
  x: number; y: number; w: number; h: number;
  img?: { width: number; height: number; data: Uint8ClampedArray };
}
export interface ArmSupport {
  pivotX: number; pivotY: number; axisX: number; axisY: number; length: number; outward: 1 | -1;
  /** Degrees the arm turns in from the drawing to its resting pose. */
  rest: number;
}
export const ARM_BEND_SPAN: number;
export const ARM_MAX_DEGREES: number;
export const ARM_REST_MAX_DEGREES: number;
export const ARM_INWARD_DEGREES: number;
export const ARM_FRONT_HANDOFF_DEGREES: number;
export const ARM_REST_SHARE: number;
export function armParameterDegrees(value: number, rest?: number): number;
export function isArmLayer(name: string): boolean;
export function isFrontArmLayer(name: string): boolean;
export function locateArm(layer: ArmBounds, bodyCenterX: number): ArmSupport | null;
export function armBend(arm: ArmSupport, x: number, y: number): number;
export function raiseAngle(arm: ArmSupport, raise: number): number;
export function swingArm(arm: ArmSupport, bend: number, x: number, y: number, raise: number, out: Float32Array | number[]): Float32Array | number[];
