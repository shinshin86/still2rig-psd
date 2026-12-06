import type { ExpressionId } from '../../../src/motionRegions.mjs';

type BlinkCue = 'none' | 'double' | 'hold';
type Pose = { bodyLift: number; angleX: number; angleY: number; angleZ: number; body: number;
  eyeX: number; eyeY: number; armLift: number };

const still: Pose = { bodyLift: 0, angleX: 0, angleY: 0, angleZ: 0, body: 0, eyeX: 0, eyeY: 0, armLift: 0 };
const channels = Object.keys(still) as (keyof Pose)[];
const profiles = {
  joy: 'buoyant', wink: 'buoyant', surprised: 'startle', flustered: 'startle',
  angry: 'firm', unamused: 'firm', sad: 'shy', shy: 'shy',
} satisfies Record<Exclude<ExpressionId, 'neutral'>, string>;

const smooth = (x: number) => x * x * (3 - 2 * x);
const rise = (t: number, duration: number) => smooth(Math.max(0, Math.min(1, t / duration)));

// Each lobe reaches exactly zero with zero slope. The reaction can leave
// the follow-through to the hair and clothing instead of bouncing again.
export function gesturePulse(t: number, start: number, peak: number, end: number) {
  return t <= peak ? rise(t - start, peak - start) : rise(end - t, end - peak);
}

export function createExpressionReaction() {
  return { id: 'neutral' as ExpressionId, side: -1, elapsed: 0, carry: null as Pose | null };
}

export type ExpressionReaction = ReturnType<typeof createExpressionReaction>;

function sample({ id, side, elapsed: t, carry }: ExpressionReaction): Pose {
  if (!carry && (id === 'neutral' || t >= .78)) return still;
  const pose = { ...still };
  switch (id === 'neutral' ? undefined : profiles[id]) {
    case 'buoyant': {
      const anticipation = gesturePulse(t, 0, .065, .095);
      const lift = gesturePulse(t, .095, .23, .61);
      pose.bodyLift = 4.2 * lift - 1.65 * anticipation;
      pose.angleY = -.14 * lift;
      pose.angleZ = side * .18 * lift;
      pose.body = side * .09 * lift;
      pose.armLift = 3.6 * lift;
      break;
    }
    case 'startle': {
      const startle = gesturePulse(t, 0, .095, .53);
      pose.bodyLift = 5.1 * startle;
      pose.angleX = -.064 * side * startle;
      pose.angleY = .19 * startle;
      pose.body = -.11 * side * startle;
      break;
    }
    case 'firm': {
      const settle = gesturePulse(t, 0, .16, .72);
      pose.bodyLift = -3.25 * settle;
      pose.angleY = -.17 * settle;
      pose.body = .065 * side * settle;
      break;
    }
    case 'shy': {
      const settle = gesturePulse(t, 0, .24, .78);
      pose.bodyLift = -2.75 * settle;
      pose.angleZ = side * .13 * settle;
      pose.eyeX = side * .27 * settle;
      pose.eyeY = .22 * settle;
      break;
    }
  }
  if (carry) {
    const blend = rise(t, id === 'neutral' ? .27 : .14);
    for (const key of channels) pose[key] = carry[key] * (1 - blend) + pose[key] * blend;
  }
  return pose;
}

export function startExpressionReaction(state: ExpressionReaction, id: ExpressionId) {
  if (id === state.id) return;
  const previous = sample(state);
  state.carry = channels.some(key => previous[key] !== 0) ? previous : null;
  state.id = id;
  state.elapsed = 0;
  if (id !== 'neutral') state.side = -state.side;
}

export function advanceExpressionReaction(state: ExpressionReaction, dt: number) {
  const previous = state.elapsed;
  state.elapsed = Math.min(1, previous + dt);
  if (state.elapsed >= .27) state.carry = null;
  const profile = state.id === 'neutral' ? undefined : profiles[state.id];
  let blinkCue: BlinkCue = 'none';
  if (profile === 'startle' && previous < .40 && state.elapsed >= .40 - 1e-8 && dt > 0) blinkCue = 'double';
  if (profile === 'firm' && previous === 0 && dt > 0) blinkCue = 'hold';
  // Snap the timing boundary so a floating-point near-hit can't repeat the cue.
  if (blinkCue === 'double') state.elapsed = Math.max(.40, state.elapsed);
  return { ...sample(state), blinkCue };
}

const neutralStance = { bodyLift: 0, angleZ: 0, angleY: 0, eyeX: 0, tempo: 1, swayScale: 1 };
type Stance = typeof neutralStance;
const stanceChannels = Object.keys(neutralStance) as (keyof Stance)[];
const buoyant = { bodyLift: .7, angleZ: .075, angleY: -.03, tempo: 1.14, swayScale: 1.10 };
const guarded = { bodyLift: -.5, angleY: -.045, angleZ: .105, eyeX: .10, tempo: 1.04, swayScale: .88 };
const stances = {
  neutral: neutralStance,
  joy: buoyant, wink: buoyant,
  angry: { bodyLift: -.8, angleY: -.085, tempo: .85, swayScale: .68 },
  unamused: { bodyLift: -.4, angleY: -.045, angleZ: .06, tempo: .76, swayScale: .65 },
  sad: { bodyLift: -1.1, angleY: -.105, angleZ: .085, tempo: .72, swayScale: .72 },
  shy: guarded, flustered: guarded,
  surprised: { bodyLift: .9, angleY: .055, tempo: 1.08, swayScale: .84 },
} satisfies Record<ExpressionId, Partial<Stance>>;

export function createExpressionStance() {
  return { id: 'neutral' as ExpressionId, side: -1, from: neutralStance, to: neutralStance, elapsed: .30 };
}

export type ExpressionStance = ReturnType<typeof createExpressionStance>;

function sampleStance(state: ExpressionStance) {
  const duration = state.id === 'neutral' ? .30 : .35;
  if (state.elapsed >= duration - 1e-9) return state.to;
  const weight = rise(state.elapsed, duration);
  const pose = { ...state.from };
  for (const key of stanceChannels) pose[key] += (state.to[key] - pose[key]) * weight;
  return pose;
}

export function setExpressionStance(state: ExpressionStance, id: ExpressionId, side: number) {
  if (state.id === id && state.side === side) return;
  const to = { ...neutralStance, ...stances[id] };
  if (to.angleZ) to.angleZ *= side;
  if (to.eyeX) to.eyeX *= side;
  state.from = sampleStance(state);
  state.to = to;
  state.id = id;
  state.side = side;
  state.elapsed = 0;
}

export function advanceExpressionStance(state: ExpressionStance, dt: number) {
  state.elapsed = Math.min(.35, state.elapsed + dt);
  return sampleStance(state);
}
