import { isExpressionId } from '../../../src/expressionPresets.mjs';

const unit = [0, 1];
const signed = [-1, 1];
export const trackingRanges = Object.fromEntries([
  ...['angleX', 'angleY', 'angleZ', 'body', 'estimatedBody', 'eyeX', 'eyeY', 'mouthForm', 'brow'].map(key => [key, signed]),
  ...['eyeOpenL', 'eyeOpenR', 'mouthOpen'].map(key => [key, unit]),
]);
const parameterRanges = {
  poseResponse: unit, poseStrength: [0, 1.5], secondarySettling: unit, expressiveMotion: unit,
  foreheadShadow: unit, eyeDim: unit,
  hairPeriodSeconds: [1.6, 6.4], hairAfterMotion: unit,
  weightShift: signed, weightShiftFollow: unit, armSpreadLeft: unit, armSpreadRight: unit,
  conversationMotion: unit, detailMotion: unit, detailClothRoot: [0, .85], detailSkirt: unit, detailHairLag: unit, detailClothLag: unit, detailGaze: unit, detailHair: unit,
  detailShoulder: unit, detailChest: unit, detailCloth: unit, detailAccessory: unit, detailOrnamentRoot: [0, .9],
  ...trackingRanges, eyeAngry: unit, eyeSad: unit, eyeSurprised: unit, eyeShy: unit, eyeFlustered: unit, eyeHalf: unit,  mouthFrown: unit, eyeSmile: unit, eyeSmileL: unit, eyeSmileR: unit, browWorry: unit, browAngry: unit, browFlat: unit, upperLid: unit, lidTilt: signed, eyeWide: unit, eyeNarrow: unit, eyeWinkL: unit, eyeWinkR: unit, blush: unit, tears: unit, sweat: unit, angerMark: unit, armY: signed, armPos: signed, armFront: unit, irisScale: [0.5, 1.3], eyeEase: unit,
  eyeCY: signed, eyeCAng: signed, eyeScaleL: [0.5, 1.5], eyeScaleR: [0.5, 1.5],
  browAngL: signed, browAngR: signed, browAngSym: signed,
  expressionMouthOpen: unit, mouthLaugh: unit, mouthRound: unit, mouthCY: signed, mouthEase: unit, mouthCAng: signed, mouthScale: [0.5, 1.5],
  physAmp: [0, 3], soft: [0, 3], fhAmp: [0, 3], fhSoft: [0, 2],
  bangL: signed, bangC: signed, bangR: signed, bust: [0, 4], bustY: [-3, 3],
};
const tuningRanges = Object.fromEntries(['idleScale', 'idleHeadScale', 'breathScale', 'hairWindScale', 'dragScale'].map(key => [key, [0, 1.5]]));
Object.assign(tuningRanges, { hairAmplitudeScale: [0, 2], hairSoftnessScale: [0, 1.2], intensity: [0, 1.5] });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keysOnly = (value, keys) => record(value) && Object.keys(value).every(key => keys.includes(key));
function number(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid number');
  return Math.max(min, Math.min(max, value));
}
function numbers(value, ranges) {
  if (!record(value) || Object.keys(value).some(key => !Object.hasOwn(ranges, key))) throw new Error('Invalid fields');
  return Object.fromEntries(Object.entries(value).map(([key, n]) => [key, number(n, ...ranges[key])]));
}
export function parseLayerOrder(value) {
  if (value == null) return null;
  if (!Array.isArray(value) || value.length < 1 || value.length > 256 ||
      value.some(id => typeof id !== 'string' || id.length > 160 || !/^\d+:[^\x00-\x1f\x7f-\x9f]*$/u.test(id)) ||
      new Set(value).size !== value.length) throw new Error('Invalid layer order');
  return [...value];
}
export function parseLiveState(value) {
  if (!keysOnly(value, ['source', 'psd', 'input', 'weight', 'settings', 'layerOrder', 'voiceMouth', 'lookTarget',
    'activeExpression', 'cameraPreset', 'cameraView', 'activeAction', 'actionSpeed'])) throw new Error('Invalid state');
  if (typeof value.source !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(value.source)) throw new Error('Invalid source');
  if (typeof value.psd !== 'string' || !/^[a-zA-Z0-9_-]{1,1024}$/.test(value.psd)) throw new Error('Invalid PSD');
  const s = value.settings;
  if (!keysOnly(s, ['runtimeKind', 'mode', 'autoBlink', 'eyeOpen', 'mouthOpen', 'parameters', 'tuning']) ||
      (s.runtimeKind !== undefined && !['original', 'extended'].includes(s.runtimeKind)) ||
      !['static', 'physics', 'idle-physics'].includes(s.mode) || typeof s.autoBlink !== 'boolean') throw new Error('Invalid settings');
  const parameters = numbers(s.parameters, parameterRanges);
  // Allow older senders to keep sending poses without forwarding retired arm controls.
  delete parameters.armSpreadLeft;
  delete parameters.armSpreadRight;
  const runtimeKind = s.runtimeKind ?? (parameters.detailMotion > 0 || parameters.conversationMotion > 0 ? 'extended' : 'original');
  if (runtimeKind === 'extended') {
    delete parameters.armY;
    delete parameters.armPos;
  }
  const point = value.lookTarget;
  if (point != null && !keysOnly(point, ['x', 'y'])) throw new Error('Invalid look target');
  const activeExpression = value.activeExpression ?? null;
  if (activeExpression !== null && !isExpressionId(activeExpression)) throw new Error('Invalid expression');
  const activeAction = value.activeAction ?? null;
  if (activeAction !== null && (typeof activeAction !== 'string' || !/^[a-zA-Z0-9_-]{1,48}$/.test(activeAction))) {
    throw new Error('Invalid action');
  }
  const cameraPreset = value.cameraPreset ?? null;
  if (cameraPreset !== null && !['full', 'bust', 'face'].includes(cameraPreset)) throw new Error('Invalid camera framing');
  const view = value.cameraView;
  if (view != null && !keysOnly(view, ['x', 'y', 'scale'])) throw new Error('Invalid camera view');
  return {
    source: value.source, psd: value.psd, layerOrder: parseLayerOrder(value.layerOrder),
    activeExpression, cameraPreset, activeAction,
    actionSpeed: value.actionSpeed === undefined ? 1 : number(value.actionSpeed, .5, 2),
    cameraView: view == null ? null : { x: number(view.x, -2, 2), y: number(view.y, -2, 2), scale: number(view.scale, .5, 3) },
    lookTarget: point == null ? null : { x: number(point.x, -1, 1), y: number(point.y, -1, 1) },
    input: value.input === null ? null : numbers(value.input, trackingRanges),
    weight: number(value.weight, 0, 1),
    voiceMouth: value.voiceMouth == null ? null : number(value.voiceMouth, 0, 1),
    settings: { runtimeKind, mode: s.mode, autoBlink: s.autoBlink, eyeOpen: number(s.eyeOpen, 0, 1), mouthOpen: number(s.mouthOpen, 0, 1),
      parameters, tuning: numbers(s.tuning, tuningRanges) },
  };
}
