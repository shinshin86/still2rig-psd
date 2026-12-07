import type { Anime25MotionTuning, AvatarTrackingInput } from '../rig/anime25Renderer';
import type { PsdMotionParameters } from '../psdMotionProfile';
import type { AvatarRuntimeKind } from '../rig/avatarRuntime';
import type { CameraPreset } from '../rig/cameraFraming';
import type { ExpressionId } from '../../../src/motionRegions.mjs';
export interface LiveSettings {
  runtimeKind: AvatarRuntimeKind;
  mode: 'static' | 'physics' | 'idle-physics'; autoBlink: boolean; eyeOpen: number; mouthOpen: number;
  parameters: Partial<PsdMotionParameters>; tuning: Partial<Anime25MotionTuning & { intensity: number }>;
}
export interface LiveState {
  activeAction?: string | null;
  actionSpeed?: number;
  activeExpression?: ExpressionId | null;
  cameraPreset?: CameraPreset | null;
  cameraView?: { x: number; y: number; scale: number } | null;
  lookTarget?: { x: number; y: number } | null;
  voiceMouth?: number | null;
  layerOrder?: string[] | null; source: string; psd: string; input: AvatarTrackingInput | null; weight: number; settings: LiveSettings;
}
export const trackingRanges: Record<string, [number, number]>;
export function parseLiveState(value: unknown): LiveState;

export function parseLayerOrder(value: unknown): string[] | null;
