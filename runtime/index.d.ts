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
  /** Play a loop using the selected speed (0.5–2). Null eases back to rest. */
  setAction(id: string | null, options?: { speed?: number }): boolean;
  getAvailableActions(): Array<{ id: string; label: string; custom: boolean }>;
  /** Frame the full character, bust, or face. Eases over 0.42 seconds by default, or snaps at 0. */
  setCameraPreset(preset: 'full' | 'bust' | 'face', options?: { duration?: number }): void;
  /** Set offsets as canvas fractions (−1 to 1 by default) and scale (0.5–3).
   * Pass allowExtendedOffsets to accept offsets beyond ±1 when continuing from a preset.
   * Omitted offsets and scale retain their current values. Duration is in seconds and defaults to 0. */
  setCamera(view: { x?: number; y?: number; scale?: number; duration?: number; allowExtendedOffsets?: boolean }): void;
  /** Read the current offsets as canvas fractions and scale, including during a transition. */
  getCamera(): { x: number; y: number; scale: number };
  /** Set forehead shadow and iris dimming from 0 to 1. Omitted effects retain their current strength. */
  setMoodEffects(effects: { foreheadShadow?: number; eyeDim?: number }): void;
  /** Change posture response (0–1), travel (0–1.5), secondary settling (0–1), and expressive motion (0–1).
   * Pose strength above 1 smoothly expands head roll, torso sway, and hair reach.
   * Defaults are 0.5, 1, 0.5, and 1. Omitted values retain their current setting. */
  setMotionStyle(settings: { poseResponse?: number; poseStrength?: number; secondarySettling?: number; expressiveMotion?: number }): void;
  /** Set skirt motion, accessory motion (including garment bows) and fabric lag.
   * All range from 0 to 1 and default to 1, 1 and 0.6 respectively. */
  setClothMotion(settings: { skirt?: number; accessories?: number; lag?: number }): void;
  /** Unspecified settings keep their current values. */
  setHairMotion(settings: {
    /** Sway control from 0 to 2. Default 1. */
    amplitude?: number;
    /** Duration of one wind cycle, from 1.6 to 6.4 seconds. Default 3.2. */
    periodSeconds?: number;
    /** Residual motion after the head stops, from 0 (short) to 1 (long). Default 0.5. */
    afterMotion?: number;
    /** Wind strength from 0 to 2. Set to 0 to isolate head-driven motion. */
    wind?: number;
  }): void;
  setLookTarget(target: { x: number; y: number } | null): void;
  /** For a continuous stream of raw camera samples, pass smoothing from 0 to 1.
   * The default 0 also supports occasional pose commands and prefiltered input. */
  setTrackingInput(pose: TrackingPose | null, weight: number, smoothing?: number): void;
  /** Returns false when the expression is unknown or the PSD lacks the required drawing. */
  setExpression(id: 'neutral' | 'joy' | 'shy' | 'angry' | 'sad' | 'surprised' | 'flustered' | 'unamused' | 'wink'): boolean;
  /** Queue an angular velocity kick (clamped to ±2 radians per second) for an authored motion region ID.
   * Returns false if the ID is unavailable, the impulse is non-finite, or the avatar has been disposed. */
  triggerRegionImpulse(regionId: string, impulse: number): boolean;
  /** Optional synchronized lip form ranges from -1 (spread) to 1 (rounded). */
  setVoiceMouth(openness: number | null, form?: number): void;
  dispose(): void;
}

export function loadAvatar(canvas: HTMLCanvasElement, psd: ArrayBuffer): Promise<PsdAvatar>;
