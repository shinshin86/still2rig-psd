export interface LookTarget { x: number; y: number }
type Axis = 'eyeX' | 'eyeY' | 'angleX' | 'angleY';
type Pose = Record<Axis, number>;
interface Spring { value: number; speed: number }
export interface LookTargetState {
  channels: Record<Axis, { mix: Spring; position: Spring }>;
  pose: Pose | null;
}
export function createLookTargetController(): {
  hasTarget(): boolean;
  setTarget(point: LookTarget | null): void;
  apply(params: Pose, authored: Pose, tracking: Partial<Pose> | null, trackingWeight: number, dt: number, headResponse?: number): void;
  snapshot(): LookTargetState | undefined;
  restore(snapshot: LookTargetState | undefined): void;
};
