import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLiveState } from '../webui/src/live/protocol.mjs';
const state = () => ({ source: 'source-test-123', psd: 'opaque_psd', input: { angleX: 0.4, eyeOpenL: 0 }, weight: 1,
  settings: { mode: 'static', autoBlink: false, eyeOpen: 1, mouthOpen: 0, parameters: { physAmp: 2 }, tuning: { intensity: 1 } } });
test('the relay preserves the runtime choice and reads settings saved before the selector', () => {
  const value = state();
  assert.equal(parseLiveState(value).settings.runtimeKind, 'original');
  value.settings.parameters.detailMotion = 1;
  assert.equal(parseLiveState(value).settings.runtimeKind, 'extended');
  value.settings.runtimeKind = 'original';
  assert.equal(parseLiveState(value).settings.runtimeKind, 'original');
  value.settings.runtimeKind = 'unknown';
  assert.throws(() => parseLiveState(value));
});
test('live state bounds all permitted numbers and preserves separate settings', () => {
  const input = state(); input.input.angleX = 8; input.input.eyeOpenL = -3; input.weight = 5;
  input.settings.parameters.physAmp = 200; input.settings.tuning.intensity = 10;
  const parsed = parseLiveState(input);
  assert.equal(parsed.input.angleX, 1); assert.equal(parsed.input.eyeOpenL, 0); assert.equal(parsed.weight, 1);
  assert.equal(parsed.settings.parameters.physAmp, 3); assert.equal(parsed.settings.tuning.intensity, 2);
});
test('the relay accepts motion tuning through 200 percent and keeps the hair softness limit', () => {
  const keys = ['intensity', 'idleScale', 'idleHeadScale', 'breathScale', 'hairAmplitudeScale', 'hairWindScale', 'dragScale'];
  for (const [value, limit] of [[-1, 0], [1.75, 1.75], [2, 2], [3, 2]]) {
    const input = state();
    input.settings.tuning = { ...Object.fromEntries(keys.map(key => [key, value])), hairSoftnessScale: 2 };
    const tuning = parseLiveState(input).settings.tuning;
    for (const key of keys) assert.equal(tuning[key], limit, key);
    assert.equal(tuning.hairSoftnessScale, 1.2);
  }
});
test('only normalized look coordinates are relayed; older senders have no target', () => {
  assert.equal(parseLiveState(state()).lookTarget, null);
  assert.equal(parseLiveState({ ...state(), lookTarget: null }).lookTarget, null);
  assert.deepEqual(parseLiveState({ ...state(), lookTarget: { x: -3, y: .4 } }).lookTarget, { x: -1, y: .4 });
  for (const lookTarget of [{}, { x: 0 }, [1, 0], { x: 0, y: NaN }, { x: 0, y: 0, clientX: 100 }]) {
    assert.throws(() => parseLiveState({ ...state(), lookTarget }));
  }
});
test('live state rejects media fields, unknown keys, wrong types and non-finite numbers', () => {
  for (const change of [value => { value.image = 'data:image/png;base64,private'; }, value => { value.input.landmarks = [1, 2]; },
    value => { value.input.angleX = Infinity; }, value => { value.weight = '1'; }, value => { value.settings.autoBlink = 1; },
    value => { value.settings.mode = 'other'; }, value => { value.settings.parameters.image = 1; }, value => { value.input = []; }]) {
    const value = state(); change(value); assert.throws(() => parseLiveState(value));
  }
});
test('live layer orders accept optional originals and bounded unique PSD IDs', () => {
  assert.equal(parseLiveState(state()).layerOrder, null);
  assert.equal(parseLiveState({ ...state(), layerOrder: null }).layerOrder, null);
  const layerOrder = ['0:face', '1:front hair', '2:顔'];
  assert.deepEqual(parseLiveState({ ...state(), layerOrder }).layerOrder, layerOrder);
  const full = { ...state(), layerOrder: Array.from({ length: 256 }, (_, i) => `${i}:part`) };
  assert.equal(parseLiveState(full).layerOrder.length, 256);
  assert.ok(Buffer.byteLength(JSON.stringify(full)) < 16384);
  for (const invalid of [[], ['0:face', '0:face'], ['0:' + 'a'.repeat(159)], ['0:face\n'], ['1:\u0085'], ['face'], [1], '0:face', {}, Array.from({ length: 257 }, (_, i) => `${i}:part`)]) {
    assert.throws(() => parseLiveState({ ...state(), layerOrder: invalid }));
  }
});

test('voice mouth is optional, nullable, finite and bounded without accepting audio data', () => {
  assert.equal(parseLiveState(state()).voiceMouth, null);
  assert.equal(parseLiveState({ ...state(), voiceMouth: null }).voiceMouth, null);
  assert.equal(parseLiveState({ ...state(), voiceMouth: 0.6 }).voiceMouth, 0.6);
  assert.equal(parseLiveState({ ...state(), voiceMouth: 4 }).voiceMouth, 1);
  assert.equal(parseLiveState({ ...state(), voiceMouth: -4 }).voiceMouth, 0);
  for (const voiceMouth of ['1', NaN, Infinity, [], {}]) assert.throws(() => parseLiveState({ ...state(), voiceMouth }));
});

test('optional expression settings clamp strengths and reject non-finite values', () => {
  const value = state(); value.settings.parameters.eyeSmile = 4; value.settings.parameters.blush = -1;
  assert.equal(parseLiveState(value).settings.parameters.eyeSmile, 1);
  assert.equal(parseLiveState(value).settings.parameters.blush, 0);
  for (const key of ['eyeSmile', 'blush']) for (const invalid of [NaN, Infinity, '1']) {
    const bad = state(); bad.settings.parameters[key] = invalid; assert.throws(() => parseLiveState(bad));
  }
});

test('expression IDs are optional and expressive acting strength is bounded', () => {
  assert.equal(parseLiveState(state()).activeExpression, null);
  for (const activeExpression of [null, 'neutral', 'joy', 'shy', 'angry', 'sad', 'surprised', 'flustered', 'unamused', 'wink']) {
    assert.equal(parseLiveState({ ...state(), activeExpression }).activeExpression, activeExpression);
  }
  for (const activeExpression of ['', 'Joy', 'happy', [], {}, 1, false]) {
    assert.throws(() => parseLiveState({ ...state(), activeExpression }), /Invalid expression/);
  }
  const value = state();
  value.settings.parameters.expressiveMotion = 1.5;
  assert.equal(parseLiveState(value).settings.parameters.expressiveMotion, 1);
  value.settings.parameters.expressiveMotion = -.1;
  assert.equal(parseLiveState(value).settings.parameters.expressiveMotion, 0);
  value.settings.parameters.expressiveMotion = NaN;
  assert.throws(() => parseLiveState(value), /Invalid number/);
});
test('the relay clamps balance controls and ignores retired arm poses from older senders', () => {
  const value = state();
  value.settings.runtimeKind = 'extended';
  value.settings.parameters = { weightShift: -2, armSpreadRight: .3, armSpreadLeft: -1, armY: .75, armPos: .5, weightShiftFollow: 2 };
  assert.deepEqual(parseLiveState(value).settings.parameters, {
    weightShift: -1, weightShiftFollow: 1,
  });
  value.settings.runtimeKind = 'original';
  const savedOriginal = parseLiveState(value).settings.parameters;
  assert.equal(savedOriginal.armY, .75);
  assert.equal(savedOriginal.armPos, .5);
  value.settings.parameters.weightShift = Infinity;
  assert.throws(() => parseLiveState(value));
});

test('camera lean stays distinct from an explicit torso command in the stream', () => {
  const sample = { ...state(), input: { angleX: .8, estimatedBody: .2 } };
  assert.deepEqual(parseLiveState(sample).input, sample.input);
  sample.input.body = 0;
  assert.equal(parseLiveState(sample).input.body, 0);
});

test('the live relay validates camera framing and clamps mood and manual view settings', () => {
  const older = parseLiveState(state());
  assert.equal(older.cameraPreset, null);
  assert.equal(older.cameraView, null);
  for (const cameraPreset of ['full', 'bust', 'face', null]) {
    assert.equal(parseLiveState({ ...state(), cameraPreset }).cameraPreset, cameraPreset);
  }
  for (const cameraPreset of ['close-up', {}, false]) assert.throws(() => parseLiveState({ ...state(), cameraPreset }));
  assert.deepEqual(parseLiveState({ ...state(), cameraView: { x: 5, y: 1.2, scale: 4 } }).cameraView, { x: 2, y: 1.2, scale: 3 });
  assert.throws(() => parseLiveState({ ...state(), cameraView: { x: NaN, y: 0, scale: 1 } }));
  const adjusted = state();
  adjusted.settings.parameters = { foreheadShadow: 1.6, eyeDim: -.6 };
  assert.deepEqual(parseLiveState(adjusted).settings.parameters, { foreheadShadow: 1, eyeDim: 0 });
  adjusted.settings.parameters.eyeDim = Infinity;
  assert.throws(() => parseLiveState(adjusted));
});

test('OBS actions and speed are validated and have compatible defaults', () => {
  assert.equal(parseLiveState(state()).activeAction, null);
  assert.equal(parseLiveState(state()).actionSpeed, 1);
  const received = parseLiveState({ ...state(), activeAction: 'ear_hop', actionSpeed: 1.35 });
  assert.equal(received.activeAction, 'ear_hop');
  assert.equal(received.actionSpeed, 1.35);
  assert.equal(parseLiveState({ ...state(), activeAction: null, actionSpeed: .3 }).actionSpeed, .5);
  for (const activeAction of ['', 'a b', 'a'.repeat(49), false, []]) {
    assert.throws(() => parseLiveState({ ...state(), activeAction }), /Invalid action/);
  }
  for (const actionSpeed of [NaN, Infinity, '1', null, {}]) {
    assert.throws(() => parseLiveState({ ...state(), actionSpeed }), /Invalid number/);
  }
});
