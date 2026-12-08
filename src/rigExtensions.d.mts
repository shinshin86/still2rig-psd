import type { CanvasPoint } from './motionRegions.mjs';

export interface RigBone {
  id: string;
  parent?: string;
  layer?: string;
  pivot: CanvasPoint;
  tip?: CanvasPoint;
  outline?: CanvasPoint[];
  feather?: number;
  weight?: number;
}
export interface RigChannel {
  bone: string;
  property: 'rotate' | 'translateX' | 'translateY' | 'scaleX' | 'scaleY';
  amp: number;
  offset?: number;
  phase?: number;
  waveform?: 'sine' | 'hop' | 'triangle';
  power?: number;
}
export interface RigAction {
  id: string;
  label: string;
  periodSeconds: number;
  channels: RigChannel[];
}
export interface RigExtensions {
  version: 1;
  canvas: CanvasPoint;
  bones: RigBone[];
  actions?: RigAction[];
}
export function validateRigExtensions(value: unknown, width: number, height: number, names: readonly string[]): RigExtensions;
export function encodeRigExtensions(value: unknown, width: number, height: number, names: readonly string[]): string;
export function encodeRigElement(value: unknown, width: number, height: number, names: readonly string[]): string;
export function readRigExtensions(xmp: string | undefined, width: number, height: number, names: readonly string[]): RigExtensions | null;
