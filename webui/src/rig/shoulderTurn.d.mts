import type { ShoulderSupport } from './bodyGeometry.mjs';
export function advanceShoulders(state: { turn: number; velocity: number }, yaw: number, body: number, authority: number, dt: number): void;
export function shoulderWeights(support: ShoulderSupport, x: number, y: number, head: boolean): [number, number];
