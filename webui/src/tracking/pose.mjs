export const neutralInput = Object.freeze({
  angleX: 0, angleY: 0, angleZ: 0, body: 0,
  eyeOpenL: 1, eyeOpenR: 1, eyeX: 0, eyeY: 0, mouthOpen: 0, mouthForm: 0, brow: 0,
});
const clamp = (n, low = -1, high = 1) => Math.min(high, Math.max(low, Number.isFinite(n) ? n : 0));
const delta = (a, b) => ((a - b + 540) % 360) - 180;

export function readFace(matrix, categories) {
  if (!matrix || matrix.length !== 16 || !matrix.every(Number.isFinite)) return null;
  const rotation = [...matrix];
  for (let column = 0; column < 3; column++) {
    const start = column * 4;
    const scale = Math.hypot(...rotation.slice(start, start + 3));
    if (scale < 1e-6) return null;
    for (let row = 0; row < 3; row++) rotation[start + row] /= scale;
  }
  const degrees = 180 / Math.PI;
  return {
    yaw: Math.atan2(rotation[8], rotation[10]) * degrees,
    pitch: Math.asin(clamp(-rotation[9])) * degrees,
    roll: Math.atan2(rotation[1], rotation[5]) * degrees,
    shapes: Object.fromEntries(categories.map(({ categoryName, score }) => [categoryName, clamp(score, 0, 1)])),
  };
}

// Preserve the sensitivity near the calibrated pose. Beyond four degrees,
// gradually use the remaining travel so a larger turn can still be followed.
function headTravel(degrees, gain, fullTurn) {
  if (!Number.isFinite(degrees)) return 0;
  const linearSpan = 20 / gain;
  const limit = Math.max(linearSpan, fullTurn);
  const magnitude = Math.abs(degrees);
  if (magnitude <= 4) return degrees / linearSpan;
  if (magnitude >= limit) return Math.sign(degrees);
  const offset = magnitude - 4;
  const remaining = linearSpan - 4;
  const progress = offset / (remaining + offset * (1 - remaining / (limit - 4)));
  return Math.sign(degrees) * (4 + remaining * progress) / linearSpan;
}

export function mapFace(face, neutral, options) {
  const sample = name => face.shapes[name] ?? 0;
  const base = name => neutral?.shapes[name] ?? 0;
  const change = name => sample(name) - base(name);
  const pair = prefix => (change(`${prefix}Left`) + change(`${prefix}Right`)) / 2;
  const direction = options.mirror ? -1 : 1;
  const gain = clamp(options.sensitivity, 0.25, 3);
  const angleX = headTravel(delta(face.yaw, neutral?.yaw ?? 0), gain, 55) * direction;
  // Upward pitch is negative; positive renderer angleY lifts the face.
  const angleY = headTravel(-delta(face.pitch, neutral?.pitch ?? 0), gain, 35);
  // Camera rotation is counterclockwise in Y-up space; canvas roll is clockwise.
  const angleZ = headTravel(-delta(face.roll, neutral?.roll ?? 0), gain, 60) * direction;
  const eye = side => {
    const blink = sample(`eyeBlink${side}`);
    return blink >= 0.8 ? 0 : clamp((1 - blink) / Math.max(0.2, 1 - base(`eyeBlink${side}`)), 0, 1);
  };
  return {
    angleX, angleY, angleZ, body: (angleX + angleZ) * 0.25,
    eyeOpenL: eye(options.mirror ? 'Right' : 'Left'),
    eyeOpenR: eye(options.mirror ? 'Left' : 'Right'),
    eyeX: clamp((change('eyeLookOutRight') - change('eyeLookInRight') + change('eyeLookInLeft') - change('eyeLookOutLeft')) * direction * 2),
    // Canvas Y grows downward, so looking up needs negative eyeY.
    eyeY: clamp((pair('eyeLookDown') - pair('eyeLookUp')) * 2),
    mouthOpen: clamp((change('jawOpen') - Math.max(0, change('mouthClose'))) * gain / Math.max(0.2, 1 - base('jawOpen')), 0, 1),
    mouthForm: clamp((change('mouthPucker') + change('mouthFunnel') - pair('mouthSmile') - pair('mouthStretch')) * gain),
    brow: clamp((change('browInnerUp') + pair('browOuterUp') - pair('browDown')) * gain),
  };
}

export function smoothInput(current, target, dt, smoothing) {
  const tau = clamp(smoothing, 0, 1) * 0.25;
  const alpha = tau > 0 ? 1 - Math.exp(-Math.max(0, dt) / tau) : 1;
  return Object.fromEntries(Object.entries(target).map(([name, value]) => [
    name, name === 'eyeOpenL' || name === 'eyeOpenR' ? value : current[name] + (value - current[name]) * alpha,
  ]));
}

const postureAxes = ['angleX', 'angleY', 'angleZ', 'body'];

// Estimate signed speed at the camera cadence. Small alternating errors cancel
// in the speed estimate, while a sustained turn opens the position filter.
export class AdaptivePosture {
  axes = new Map();

  reset() { this.axes.clear(); }

  sample(input, timeMs, smoothing) {
    const output = {};
    const amount = clamp(smoothing, 0, 1);
    for (const key of postureAxes) {
      if (!Number.isFinite(input[key])) {
        this.axes.delete(key);
        continue;
      }
      const raw = clamp(input[key]);
      const last = this.axes.get(key);
      const dt = last ? (timeMs - last.timeMs) / 1000 : Infinity;
      if (!last || dt > .5 || !amount) {
        this.axes.set(key, { raw, value: raw, speed: 0, timeMs });
      } else if (dt > 0) {
        const speed = last.speed + ((raw - last.raw) / dt - last.speed) * -Math.expm1(-dt / .065);
        const tau = amount * (.035 + .415 / (1 + speed * speed / .8));
        const value = last.value + (raw - last.value) * -Math.expm1(-dt / tau);
        this.axes.set(key, { raw, value, speed, timeMs });
      }
      output[key] = this.axes.get(key).value;
    }
    return output;
  }
}

export class TrackingPose {
  posture = new AdaptivePosture();
  mirror = null;
  sensitivity = null;
  face = null;
  neutral = null;
  seen = -Infinity;
  input = { ...neutralInput };
  weight = 0;
  update(face, now) {
    if (face && now >= this.seen) { this.face = face; this.seen = now; }
  }
  calibrate(now) {
    if (!this.face || now - this.seen > 500) return false;
    this.neutral = structuredClone(this.face);
    this.posture.reset();
    return true;
  }
  sample(now, dt, options) {
    const visible = !!this.face && now - this.seen <= 500;
    if (visible) {
      if (this.mirror !== options.mirror || this.sensitivity !== options.sensitivity) this.posture.reset();
      this.mirror = options.mirror;
      this.sensitivity = options.sensitivity;
      const mapped = mapFace(this.face, this.neutral, options);
      this.input = { ...smoothInput(this.input, mapped, dt, options.smoothing),
        ...this.posture.sample(mapped, this.seen, options.smoothing) };
    }
    const targetWeight = visible ? 1 : 0;
    this.weight += (targetWeight - this.weight) * (1 - Math.exp(-Math.max(0, dt) / 0.15));
    if (!visible && this.weight < 0.005) this.weight = 0;
    return { input: { ...this.input }, weight: this.weight, visible };
  }
}
