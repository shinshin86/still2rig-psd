import type { RigBone, RigChannel, RigExtensions } from '../../../src/rigExtensions.mjs';

const tau = 2 * Math.PI;
type Affine = [number, number, number, number, number, number];
const identity = (): Affine => [1, 0, 0, 1, 0, 0];
const zero = (): Record<RigChannel['property'], number> => ({ rotate: 0, translateX: 0, translateY: 0, scaleX: 0, scaleY: 0 });

function compose(out: Affine, a: Affine, b: Affine) {
  out[0] = a[0] * b[0] + a[2] * b[1];
  out[1] = a[1] * b[0] + a[3] * b[1];
  out[2] = a[0] * b[2] + a[2] * b[3];
  out[3] = a[1] * b[2] + a[3] * b[3];
  out[4] = a[0] * b[4] + a[2] * b[5] + a[4];
  out[5] = a[1] * b[4] + a[3] * b[5] + a[5];
}

function sampleChannel(channel: RigChannel, cycles: number) {
  const turns = cycles + (channel.phase ?? 0);
  const wave = Math.sin(tau * turns);
  const value = channel.waveform === 'hop' ? Math.max(0, wave) ** (channel.power ?? 1.4)
    : channel.waveform === 'triangle' ? 2 / Math.PI * Math.asin(wave) : wave;
  const shaped = channel.waveform === 'hop' || channel.power === undefined ? value
    : Math.sign(value) * Math.abs(value) ** channel.power;
  return (channel.offset ?? 0) + channel.amp * shaped;
}

export function boneWeight(bone: RigBone, x: number, y: number) {
  const weight = bone.weight ?? 1;
  if (!bone.outline) return weight;
  const points = bone.outline;
  let inside = false, distanceSquared = Infinity;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[j], [bx, by] = points[i];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    distanceSquared = Math.min(distanceSquared, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
  }
  if (!inside) return 0;
  const t = Math.min(1, Math.sqrt(distanceSquared) / (bone.feather ?? 12));
  return weight * t * t * (3 - 2 * t);
}

export function createArticulatedRig(extensions: RigExtensions) {
  const ids = new Map(extensions.bones.map((bone, i) => [bone.id, i]));
  const bones = extensions.bones.map(bone => ({
    ...bone, parentIndex: bone.parent === undefined ? undefined : ids.get(bone.parent),
    local: identity(), world: identity(), values: zero(),
  }));
  const boundLayers = new Set(bones.flatMap(bone => bone.layer ? [bone.layer] : []));
  const actions = new Map((extensions.actions ?? []).map(action => [action.id, {
    period: action.periodSeconds, channels: action.channels.map(channel => ({ channel, index: ids.get(channel.bone)! })),
  }]));
  const bindings = new WeakMap<Float32Array, { index: number; weights: Float32Array }[]>();
  let active = false;

  function prepareLayer(name: string, base: Float32Array) {
    if (bindings.has(base)) return;
    const matching = bones.flatMap((bone, index) =>
      bone.layer === name || (bone.layer === name.replace(/_[lr]$/i, '') && !boundLayers.has(name)) ? [index] : []);
    const list = matching.reverse().map(index => ({ index, weights: new Float32Array(base.length / 2) }));
    for (let i = 0; i < base.length && list.length; i += 2) {
      let remaining = 1;
      // A child already inherits its parent's transform. Give it priority
      // in overlapping painted regions so the parent is applied only once.
      for (const binding of list) {
        const weight = remaining * boneWeight(bones[binding.index], base[i], base[i + 1]);
        binding.weights[i / 2] = weight;
        remaining -= weight;
        if (!remaining) break;
      }
    }
    bindings.set(base, list);
  }

  function setPose(id: string, time: number, amount: number) {
    const action = actions.get(id);
    active = Boolean(action && amount > 0);
    if (!action || !active) return;
    for (const bone of bones) {
      const { values } = bone;
      values.rotate = values.translateX = values.translateY = values.scaleX = values.scaleY = 0;
    }
    const phase = time / action.period;
    for (const { channel, index } of action.channels) bones[index].values[channel.property] += sampleChannel(channel, phase);
    const translationLimit = Math.max(...extensions.canvas) * .7;
    const limit = (n: number, bound: number) => Math.max(-bound, Math.min(bound, n));
    for (const bone of bones) {
      const [x, y] = bone.pivot;
      const { values, local, world } = bone;
      const angle = limit(values.rotate, 2.4) * amount;
      const sin = Math.sin(angle), cos = Math.cos(angle);
      const sx = 1 + limit(values.scaleX, .7) * amount, sy = 1 + limit(values.scaleY, .7) * amount;
      local[0] = cos * sx;
      local[1] = sin * sx;
      local[2] = -sin * sy;
      local[3] = cos * sy;
      local[4] = x + limit(values.translateX, translationLimit) * amount - local[0] * x - local[2] * y;
      local[5] = y + limit(values.translateY, translationLimit) * amount - local[1] * x - local[3] * y;
      if (bone.parentIndex === undefined) for (let i = 0; i < 6; i++) world[i] = local[i];
      else compose(world, bones[bone.parentIndex].world, local);
    }
  }

  function deformLayer(name: string, base: Float32Array, current: Float32Array) {
    if (!active) return;
    prepareLayer(name, base);
    for (const { index, weights } of bindings.get(base)!) {
      const [a, b, c, d, tx, ty] = bones[index].world;
      for (let i = 0; i < base.length; i += 2) {
        const weight = weights[i / 2];
        if (!weight) continue;
        const [x, y] = [base[i], base[i + 1]];
        current[i] += weight * ((a - 1) * x + c * y + tx);
        current[i + 1] += weight * (b * x + (d - 1) * y + ty);
      }
    }
  }
  return { prepareLayer, setPose, deformLayer };
}
