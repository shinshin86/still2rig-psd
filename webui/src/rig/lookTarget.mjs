// Input uses screen coordinates. The renderer's positive face pitch points up.
const axes = [
  ['eyeX', 'x', .86, 28], ['eyeY', 'y', .74, 28],
  ['angleX', 'x', .36, 8], ['angleY', 'y', -.30, 8],
];
const clamp = value => Math.min(1, Math.max(-1, value));
const spring = () => ({ value: 0, speed: 0 });
const channel = () => ({ mix: spring(), position: spring() });

// Exact critically damped response to a held input, including on reversal.
function follow(s, target, rate, dt) {
  const decay = Math.exp(-rate * dt);
  const offset = s.value - target;
  const slope = s.speed + rate * offset;
  s.value = target + (offset + slope * dt) * decay;
  s.speed = (s.speed - rate * slope * dt) * decay;
  if (Math.abs(s.value - target) < 1e-6 && Math.abs(s.speed) < 1e-5) {
    s.value = target;
    s.speed = 0;
  }
}

export function createLookTargetController() {
  let target = null;
  let channels = Object.fromEntries(axes.map(([key]) => [key, channel()]));
  let pose = null;
  return {
    hasTarget: () => target !== null,
    setTarget(point) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        target = null;
        return;
      }
      const x = clamp(point.x), y = clamp(point.y);
      if (target?.x !== x || target.y !== y) target = { x, y };
    },
    apply(params, authored, tracking, trackingWeight, dt, headResponse = 1) {
      if (!target && !pose) return;
      if (!pose) pose = {};
      let moving = false;
      for (const [key, coord, gain, rate] of axes) {
        const state = channels[key];
        // A measured or explicitly posed axis keeps its full value. Restart
        // its attention response from the current pose when control returns.
        const reserved = Boolean(authored[key]) || (trackingWeight > 0 && tracking?.[key] !== undefined);
        if (reserved) {
          state.mix.value = state.mix.speed = 0;
          state.position.value = state.position.speed = 0;
        } else {
          const step = key.startsWith('angle') ? dt * headResponse : dt;
          follow(state.mix, target ? 1 : 0, rate, step);
          follow(state.position, target ? target[coord] * gain : 0, rate, step);
          params[key] = clamp(params[key] * (1 - state.mix.value) + state.position.value);
          moving ||= state.mix.value !== 0 || state.mix.speed !== 0 || state.position.value !== 0 || state.position.speed !== 0;
        }
        pose[key] = params[key];
      }
      if (!moving && !target) pose = null;
    },
    snapshot() {
      return pose ? structuredClone({ channels, pose }) : undefined;
    },
    restore(snapshot) {
      if (!snapshot) return;
      // A snapshot carries inertia, never the previous pointer or stream input.
      ({ channels, pose } = structuredClone(snapshot));
    },
  };
}
