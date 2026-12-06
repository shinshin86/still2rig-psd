import type { IdleChannel } from './idleChoreography.mjs';

type Pose = Record<IdleChannel, number>;
const rest: Pose = { ex: 0, ey: 0, ax: 0, ay: 0, az: 0, bd: 0, arm: 0, front: 0 };
const poses: readonly Pose[] = [
  { ex: .52, ey: -.20, ax: .37, ay: .16, az: .25, bd: .23, arm: 2.5, front: 0 },
  { ex: -.48, ey: .22, ax: -.30, ay: -.18, az: -.43, bd: -.22, arm: -1.8, front: 0 },
  { ex: .11, ey: -.45, ax: .08, ay: .34, az: -.15, bd: .10, arm: 4.5, front: 0 },
  { ex: -.12, ey: .38, ax: -.10, ay: -.29, az: .19, bd: -.12, arm: .8, front: 0 },
  { ex: .47, ey: .10, ax: .42, ay: -.11, az: -.29, bd: .31, arm: -2.8, front: 0 },
  { ex: -.50, ey: -.17, ax: -.39, ay: .14, az: .35, bd: -.20, arm: 3, front: 0 },
  rest,
];
const delay = { ex: 0, ey: 0, ax: .12, ay: .16, az: .21, bd: .28, arm: .38, front: .38 };
const channels = Object.keys(delay) as IdleChannel[];
const longestDelay = delay.arm;

type Glide = { from: number; to: number; start: number; end: number };

export function createOrganicIdle() {
  return { elapsed: 0, error: 0, seed: undefined as number | undefined, glides: [] as Glide[] };
}

type OrganicIdle = ReturnType<typeof createOrganicIdle>;

export function advanceOrganicIdle(state: OrganicIdle, dt: number, tempo: number, random: () => number): Pose {
  if (!state.glides.length && dt <= 0) return { ...rest };
  if (state.seed === undefined) state.seed = (random() * 2 ** 32) >>> 0;
  const draw = () => {
    state.seed = (Math.imul(1664525, state.seed!) + 1013904223) >>> 0;
    return state.seed / 2 ** 32;
  };
  // Compensate for rounding so equally timed samples take the same path,
  // regardless of how the browser divided the interval into frames.
  if (dt > 0) {
    const step = dt * tempo - state.error;
    const next = state.elapsed + step;
    state.error = next - state.elapsed - step;
    state.elapsed = next;
  }
  const glides = state.glides;
  while (!glides.length || glides[glides.length - 1].end <= state.elapsed) {
    const previous = glides[glides.length - 1];
    const from = previous?.to ?? poses.length - 1;
    const to = (from + 1 + Math.floor(draw() * (poses.length - 1))) % poses.length;
    const start = previous?.end ?? 0;
    glides.push({ from, to, start, end: start + 1.4 + draw() * 1.2 });
  }
  while (glides.length > 1 && glides[0].end < state.elapsed - longestDelay) glides.shift();
  const values = { ...rest };
  for (const key of channels) {
    const time = state.elapsed - delay[key];
    if (time <= 0) continue;
    const glide = glides.find(({ end }) => time <= end)!;
    const u = (time - glide.start) / (glide.end - glide.start);
    const blend = .5 - .5 * Math.cos(Math.PI * u);
    const from = poses[glide.from][key], to = poses[glide.to][key];
    values[key] = from + (to - from) * blend;
  }
  return values;
}
