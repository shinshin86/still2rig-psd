import { wrapXmpElements, xmpJson } from './psdXmp.mjs';

const opening = '<s2r:rig xmlns:s2r="urn:still2rig:rig:1">';
const closing = '</s2r:rig>';
const maxLength = 131072;
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(id);
const record = value => value != null && typeof value === 'object' && !Array.isArray(value);
const within = (v, a, b) => Number.isFinite(v) && v >= a && v <= b;
const optional = (value, key, check, output) => {
  if (value[key] === undefined) return;
  if (!check(value[key])) throw new Error('Invalid rig ' + key + '.');
  output[key] = value[key];
};

export function validateRigExtensions(value, width, height, layerNames) {
  if (!record(value) || value.version !== 1 || !Array.isArray(value.canvas) ||
      value.canvas.length !== 2 || value.canvas[0] !== width || value.canvas[1] !== height) {
    throw new Error('Rig metadata must use version 1 and match the PSD canvas.');
  }
  if (JSON.stringify(value).length > maxLength) throw new Error('Rig metadata exceeds the PSD reader limit.');
  if (!Array.isArray(value.bones) || value.bones.length < 1 || value.bones.length > 32) {
    throw new Error('Rig metadata requires 1 to 32 bones.');
  }

  const maxDim = Math.max(width, height);
  const point = p => Array.isArray(p) && p.length === 2 && within(p[0], 0, width) && within(p[1], 0, height);
  const ids = new Set();
  const layers = new Set(layerNames);
  const bones = value.bones.map(bone => {
    if (!record(bone) || !validId(bone.id) || ids.has(bone.id) || !point(bone.pivot)) throw new Error('Invalid rig bone.');
    const output = { id: bone.id, pivot: [...bone.pivot] };
    optional(bone, 'parent', id => ids.has(id), output);
    ids.add(bone.id);
    optional(bone, 'layer', name => typeof name === 'string' && layers.has(name), output);
    optional(bone, 'tip', point, output);
    optional(bone, 'outline', p => Boolean(output.layer) && Array.isArray(p) && p.length >= 3 && p.length <= 64 && p.every(point), output);
    optional(bone, 'feather', n => within(n, 1, maxDim), output);
    optional(bone, 'weight', n => within(n, 0, 1), output);
    if (output.tip) output.tip = [...output.tip];
    if (output.outline) output.outline = output.outline.map(p => [...p]);
    return output;
  });

  const result = { version: 1, canvas: [width, height], bones };
  if (value.actions === undefined) return result;
  if (!Array.isArray(value.actions) || value.actions.length > 16) throw new Error('Rig metadata accepts up to 16 actions.');
  const actionIds = new Set();
  const limits = { rotate: 1.2, translateX: .35 * maxDim, translateY: .35 * maxDim, scaleX: .35, scaleY: .35 };
  result.actions = value.actions.map(action => {
    if (!record(action) || !validId(action.id) || action.id === 'none' || actionIds.has(action.id) ||
        typeof action.label !== 'string' || !action.label || [...action.label].length > 24 ||
        action.label !== action.label.trim() || /[\u0000-\u001f\u007f-\u009f]/u.test(action.label) ||
        !within(action.periodSeconds, .2, 12) || !Array.isArray(action.channels) || !action.channels.length ||
        action.channels.length > 64) throw new Error('Invalid rig action.');
    actionIds.add(action.id);
    const channels = action.channels.map(channel => {
      if (!record(channel) || typeof channel.property !== 'string' || !Object.hasOwn(limits, channel.property) ||
          !ids.has(channel.bone)) throw new Error('Invalid rig action channel.');
      const bound = limits[channel.property];
      if (!within(channel.amp, -bound, bound)) throw new Error('Invalid rig amplitude.');
      const output = { bone: channel.bone, property: channel.property, amp: channel.amp };
      optional(channel, 'phase', n => within(n, -4, 4), output);
      optional(channel, 'offset', n => within(n, -bound, bound), output);
      optional(channel, 'waveform', type => ['sine', 'hop', 'triangle'].includes(type), output);
      optional(channel, 'power', n => within(n, .5, 4), output);
      return output;
    });
    return { id: action.id, label: action.label, periodSeconds: action.periodSeconds, channels };
  });
  return result;
}

export function encodeRigElement(value, width, height, names) {
  const text = xmpJson(validateRigExtensions(value, width, height, names));
  if (text.length > maxLength) throw new Error('Rig metadata exceeds the PSD reader limit.');
  return opening + text + closing;
}

export function encodeRigExtensions(value, width, height, names) {
  return wrapXmpElements(encodeRigElement(value, width, height, names));
}

export function readRigExtensions(xmp, width, height, names) {
  if (typeof xmp !== 'string') return null;
  const start = xmp.indexOf(opening);
  if (start < 0) return null;
  const payload = start + opening.length;
  const end = xmp.indexOf(closing, payload);
  if (end < 0 || end - payload > maxLength) return null;
  try {
    return validateRigExtensions(JSON.parse(xmp.slice(payload, end)), width, height, names);
  } catch {
    return null;
  }
}
