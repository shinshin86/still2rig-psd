export interface HairFollower {
  position: number;
  velocity: number;
  previousTarget: number;
  offset: number;
  ready: boolean;
}

export function createHairFollower(): HairFollower {
  return { position: 0, velocity: 0, previousTarget: 0, offset: 0, ready: false };
}

export function hairGravityPull(tilt: number, length: number, weight: number) {
  // Positive roll moves a point below its root to the left on screen.
  return Math.sin(tilt) * length * weight;
}

export function saturateHairTip(travel: number, length: number) {
  const limit = .45 * length;
  return limit * Math.tanh(travel / limit);
}

export function sampleHairSCurve(free: number, mid: number, tip: number, length: number) {
  if (free === 0) return { travel: 0, heightDrop: 0 };
  const difference = tip - mid;
  const travel = free === 1 ? tip : (mid + difference * free) * free * free;
  const slope = Math.max(-.95, Math.min(.95, (2 * free * mid + 3 * free * free * difference) / Math.max(1, length)));
  const heightRatio = Math.abs(slope) > .001
    ? .5 * (Math.sqrt(1 - slope * slope) + Math.asin(slope) / slope)
    : 1 - slope * slope / 6;
  return { travel, heightDrop: length * free * (1 - heightRatio) };
}

/** Advance the free end of one lock in model pixels. A longer lock has a
 * longer pendulum period. The crown and facial artwork do not use this offset. */
export function advanceHairFollower(state: HairFollower, root: number, drive: number,
  length: number, faceHeight: number, lag: number, softness: number, afterMotion: number, dt: number, reachScale = 1) {
  const target = root + drive;
  if (!state.ready) {
    state.position = root;
    state.velocity = 0;
    state.previousTarget = root;
    state.offset = 0;
    state.ready = true;
  }
  if (dt <= 0) return;
  advancePendulum(state, target, length, faceHeight, lag, softness, afterMotion, dt);
  // Short locks cannot swing farther than their visible free length.
  const limit = Math.min(length * (.18 * reachScale), faceHeight * (.10 * reachScale));
  state.offset = limit > 0 ? limit * Math.tanh((state.position - root) / limit) : 0;
}

export function advanceTrailingHairFollower(state: HairFollower, mid: number, length: number,
  faceHeight: number, lag: number, softness: number, afterMotion: number, dt: number) {
  if (!state.ready) Object.assign(state, { ready: true, position: mid, previousTarget: mid, velocity: 0, offset: mid });
  if (dt <= 0) return;
  advancePendulum(state, mid, length, faceHeight, Math.min(1, lag * 1.25 + .12), softness + .25, afterMotion, dt);
  if (Math.abs(state.position - mid) < 1e-8 && Math.abs(state.velocity) < 1e-8) {
    state.position = mid;
    state.velocity = 0;
  }
  // The input already has a travel bound. Limiting it again here would
  // make the hanging tip settle at a different angle than the midsection.
  state.offset = state.position;
}

function advancePendulum(state: HairFollower, target: number, length: number, faceHeight: number,
  lag: number, softness: number, afterMotion: number, dt: number) {
  const relativeLength = Math.min(2, Math.max(.08, length / Math.max(1, faceHeight)));
  const frequency = 15 / (Math.sqrt(relativeLength) * (.55 + lag));
  const normalDamping = .69 - .22 * softness / (1 + softness);
  const damping = afterMotion <= .5
    ? .96 + (normalDamping - .96) * (2 * afterMotion)
    : normalDamping + (.12 - normalDamping) * (2 * afterMotion - 1);
  const decay = damping * frequency;
  const oscillation = frequency * Math.sqrt(1 - damping * damping);
  // Interpolate the attachment between input samples. In the frame of this
  // moving equilibrium the remaining spring has an exact damped solution.
  const targetSpeed = (target - state.previousTarget) / dt;
  const dragDistance = 2 * damping * targetSpeed / frequency;
  const separation = state.position - (state.previousTarget - dragDistance);
  const relativeSpeed = state.velocity - targetSpeed;
  const cosine = Math.cos(oscillation * dt);
  const sine = Math.sin(oscillation * dt);
  const envelope = Math.exp(-decay * dt);
  state.position = target - dragDistance + envelope * (separation * cosine +
    (relativeSpeed + decay * separation) * sine / oscillation);
  state.velocity = targetSpeed + envelope * (relativeSpeed * cosine -
    (decay * relativeSpeed + frequency * frequency * separation) * sine / oscillation);
  state.previousTarget = target;
}
