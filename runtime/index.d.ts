/** Head angles, body, gaze, brow and mouth form range from -1 to 1.
 * Eye and mouth openness range from 0 to 1. */
export interface TrackingPose {
  angleX?: number;
  angleY?: number;
  angleZ?: number;
  body?: number;
  eyeX?: number;
  eyeY?: number;
  eyeOpenL?: number;
  eyeOpenR?: number;
  mouthOpen?: number;
  mouthForm?: number;
  brow?: number;
}

export interface PsdAvatar {
  setLookTarget(target: { x: number; y: number } | null): void;
  setTrackingInput(pose: TrackingPose | null, weight: number): void;
  setVoiceMouth(openness: number | null): void;
  dispose(): void;
}

export function loadAvatar(canvas: HTMLCanvasElement, psd: ArrayBuffer): Promise<PsdAvatar>;
