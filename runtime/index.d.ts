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
  /** Unspecified settings keep their current values. */
  setHairMotion(settings: {
    /** Sway control from 0 to 2. Default 1. */
    amplitude?: number;
    /** Duration of one wind cycle, from 1.6 to 6.4 seconds. Default 3.2. */
    periodSeconds?: number;
    /** Residual motion after the head stops, from 0 (short) to 1 (long). Default 0.5. */
    afterMotion?: number;
    /** Wind strength from 0 to 1.5. Set to 0 to isolate head-driven motion. */
    wind?: number;
  }): void;
  setLookTarget(target: { x: number; y: number } | null): void;
  setTrackingInput(pose: TrackingPose | null, weight: number): void;
  setVoiceMouth(openness: number | null): void;
  dispose(): void;
}

export function loadAvatar(canvas: HTMLCanvasElement, psd: ArrayBuffer): Promise<PsdAvatar>;
