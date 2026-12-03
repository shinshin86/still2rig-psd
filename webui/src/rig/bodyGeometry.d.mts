interface Layer {
  bn: string; side?: string | null; x: number; y: number; w: number; h: number; synthetic?: boolean;
  img: { width: number; height: number; data: Uint8ClampedArray };
}
interface Anchors {
  face: { x0: number; x1: number; y0: number; y1: number; cy: number };
  eyeL?: { icx: number; icy: number }; eyeR?: { icx: number; icy: number };
  mouth: { cy: number }; neckPivot: { cx: number; cy: number };
}
interface Contact { x: number; y: number; width: number }
export interface ShoulderSupport { x: number; y: number; left: number; right: number; length: number }
interface BodyGeometry {
  limits: number[]; shoulders: ShoulderSupport | null;
  width: number; height: number; middleX: number; middleY: number;
  pivotX: number; pivotY: number; leftRange: number; rightRange: number;
  jaw: Contact | null; collar: Contact | null;
  cheeks: { left: number; right: number; top: number; bottom: number; span: number } | null;
}
interface BodyPose {
  body: BodyGeometry; cos: number; sin: number; rollCosDelta: number; rollSinDelta: number; narrowX: number; narrowY: number;
  advanceX: number; advanceY: number; depthX: number; depthY: number; cheekTravel: number;
}
export function measureBody(layers: Layer[], anchors: Anchors): BodyGeometry | null;
export function turnAllowance(body: BodyGeometry, yaw: number, pitch: number): number;
export function solveBodyPose(body: BodyGeometry, yaw: number, pitch: number, roll: number): BodyPose;
export function projectJoint(out: Float32Array, pose: BodyPose, x: number, y: number, weight: number, depth: number, surface: number): void;
export function projectFaceX(pose: BodyPose, x: number, y: number): number;
export function nearestMount(layer: Layer, targetX: number, targetY: number): { x: number; y: number } | null;
