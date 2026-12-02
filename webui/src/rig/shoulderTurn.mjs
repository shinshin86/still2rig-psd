// One critically damped follower per avatar. Keeping velocity on a reversal
// avoids an abrupt change of direction at the collar.
export function advanceShoulders(state, yaw, body, authority, dt) {
  const follow = yaw * (.24 + .76 * Math.abs(yaw));
  const target = follow + (body - follow) * authority;
  const rate = 13, offset = state.turn - target;
  const slope = state.velocity + rate * offset, decay = Math.exp(-rate * dt);
  state.turn = target + (offset + slope * dt) * decay;
  state.velocity = (state.velocity - rate * slope * dt) * decay;
}

function ramp(t) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

// The central chest moves forward on the turn. The outer sleeve and lower
// torso reach zero displacement with zero slope, including on a single
// painted shirt. Head layers inherit the rigid translation at the collar.
export function shoulderWeights(support, x, y, head) {
  const span = Math.min(support.left, support.right);
  if (head) return [span * .105, 0];
  const side = (x - support.x) / (x < support.x ? support.left : support.right);
  const center = 1 - ramp((Math.abs(side) - .28) / .72);
  const height = 1 - ramp((y - support.y) / support.length);
  const forward = span * .105 * center * height;
  const lift = span * .075 * side * center * height * ramp((y - support.y + span * .42) / (span * .42));
  return [forward, lift];
}
