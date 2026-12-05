// Idle acting in the manner of keyframed character animation: hold a pose,
// move to the next with ease in and out, hold again. The eyes lead, the head
// follows, the torso and then the arms trail, so every change reads as one
// motivated action instead of a continuous drift.

const ease = t => {
  const u = Math.max(0, Math.min(1, t));
  return u < .5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
};

// Seconds after the action starts and seconds spent moving, per channel.
export const CHANNEL_TIMING = {
  ex: [0, .12], ey: [0, .12],
  ax: [.06, .34], ay: [.06, .34], az: [.08, .4],
  bd: [.16, .5],
  arm: [.24, .42],
  // Hands in front is a drawing switch; the value only selects it.
  front: [.2, .05],
};
const CHANNELS = Object.keys(CHANNEL_TIMING);

// Pose targets in parameter units; arm is in degrees of lift from the
// resting pose (negative brings the hands further in).
const POSES = [
  side => ({ ax: .85 * side, ay: .05, az: .38 * side, bd: .42 * side, ex: .8 * side, ey: 0, arm: 2 }),
  side => ({ ax: .25 * side, ay: -.12, az: .85 * side, bd: -.3 * side, ex: .25 * side, ey: .1, arm: -2 }),
  side => ({ ax: .4 * side, ay: .58, az: -.14 * side, bd: .14 * side, ex: .4 * side, ey: .6, arm: 3 }),
  side => ({ ax: -.2 * side, ay: -.48, az: .28 * side, bd: .2 * side, ex: -.25 * side, ey: -.5, arm: 0 }),
  // A small gesture: the hands lift away from the skirt, then drop.
  side => ({ ax: .14 * side, ay: .2, az: -.34 * side, bd: -.24 * side, ex: 0, ey: .2, arm: 9 }),
  // Hands drawn a little further in with a shy downward look.
  side => ({ ax: .3 * side, ay: -.4, az: .45 * side, bd: -.12 * side, ex: .3 * side, ey: -.55, arm: -5 }),
  // Hands together in front of the waist, facing the viewer.
  side => ({ ax: .12 * side, ay: .1, az: .3 * side, bd: .1 * side, ex: 0, ey: 0, arm: 0, front: 1 }),
];
const CENTER = { ax: 0, ay: 0, az: 0, bd: 0, ex: 0, ey: 0, arm: 0, front: 0 };

export function createIdleChoreography() {
  const segments = Object.fromEntries(CHANNELS.map(key => [key, { from: 0, to: 0, start: 0, duration: 1 }]));
  return { segments, next: 0, last: -1 };
}

export function sampleChannel(state, key, time) {
  const s = state.segments[key];
  return s.from + (s.to - s.from) * ease((time - s.start) / s.duration);
}

// Advance to `time` (seconds) and write the channel values to `out`.
// `random` returns [0, 1); intensity scales the poses, not the timing.
export function advanceIdleChoreography(state, time, intensity, random, out) {
  if (time >= state.next) {
    let pose = CENTER, index = -1;
    if (state.last >= 0 && random() < .3) index = -1;
    else {
      do index = Math.floor(random() * POSES.length); while (POSES.length > 1 && index === state.last);
      pose = POSES[index](random() < .5 ? -1 : 1);
    }
    for (const key of CHANNELS) {
      const [delay, duration] = CHANNEL_TIMING[key];
      const s = state.segments[key];
      s.from = sampleChannel(state, key, time);
      s.to = pose[key] ?? 0;
      s.start = time + delay;
      s.duration = duration;
    }
    state.last = index;
    // A gesture is short: return before the hands have rested long.
    const hold = index === 4 ? .55 + random() * .3 : index === POSES.length - 1 ? 2.4 + random() * 1.6 : 1.1 + random() * 1.9;
    state.next = time + CHANNEL_TIMING.arm[0] + CHANNEL_TIMING.arm[1] + hold;
  }
  for (const key of CHANNELS) out[key] = sampleChannel(state, key, time) * intensity;
  return out;
}

// Underdamped spring: the arm overshoots a little when a move stops and
// settles like a hanging weight. Angles are in degrees.
export const ARM_SPRING = { frequency: 1.7, damping: .38 };
export function advanceArmSpring(spring, target, dt) {
  const omega = 2 * Math.PI * ARM_SPRING.frequency;
  const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
  const h = Math.min(dt, .1) / steps;
  for (let i = 0; i < steps; i += 1) {
    spring.velocity += (-omega * omega * (spring.angle - target) - 2 * ARM_SPRING.damping * omega * spring.velocity) * h;
    spring.angle += spring.velocity * h;
  }
  return spring.angle;
}
