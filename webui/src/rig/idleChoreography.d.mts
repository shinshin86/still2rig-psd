export type IdleChannel = 'ex' | 'ey' | 'ax' | 'ay' | 'az' | 'bd' | 'arm' | 'front';
export interface IdleChoreography {
  segments: Record<IdleChannel, { from: number; to: number; start: number; duration: number }>;
  next: number; last: number;
}
export const CHANNEL_TIMING: Record<IdleChannel, [number, number]>;
export const ARM_SPRING: { frequency: number; damping: number };
export function createIdleChoreography(): IdleChoreography;
export function sampleChannel(state: IdleChoreography, key: IdleChannel, time: number): number;
export function advanceIdleChoreography(state: IdleChoreography, time: number, intensity: number,
  random: () => number, out: Record<IdleChannel, number>): Record<IdleChannel, number>;
export function advanceArmSpring(spring: { angle: number; velocity: number }, target: number, dt: number): number;
