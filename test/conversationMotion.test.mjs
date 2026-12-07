import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const entry = fileURLToPath(new URL('../webui/src/rig/conversationMotion.ts', import.meta.url));
const [bundle] = await build({ configFile: false, logLevel: 'silent', build: {
  lib: { entry, formats: ['es'] }, write: false,
} });
const { createConversationState, advanceConversation, breathingWave, createSpeechArticulation, advanceSpeechArticulation } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

const step = (state, speech, frames, fps = 120) =>
  Array.from({ length: frames }, () => advanceConversation(state, 1 / fps, 0, speech));

test('syllable attacks widen the mouth, tails round it, and silence settles exactly', () => {
  const state = createSpeechArticulation();
  const rest = { form: 0, widthScale: 1 };
  assert.deepEqual(advanceSpeechArticulation(state, 1 / 120, .02), rest);
  const run = (speech, samples) => Array.from({ length: samples }, () => advanceSpeechArticulation(state, 1 / 120, speech));
  const attack = run(.85, 40), tail = run(.17, 60);
  assert.ok(attack.some(frame => frame.form > .17 && frame.widthScale > 1.06));
  assert.ok(tail.some(frame => frame.form < -.17 && frame.widthScale < .94));
  const phase = state.phase;
  const release = run(.01, 6);
  assert.equal(state.phase, phase);
  const frames = [rest, ...attack, ...tail, ...release, ...run(0, 240)];
  for (let i = 1; i < frames.length; i++) {
    const { form, widthScale } = frames[i];
    assert.ok(Math.abs(form) <= .35 && widthScale >= .88 && widthScale <= 1.12);
    assert.ok(Math.abs(widthScale - frames[i - 1].widthScale) < .025);
  }
  assert.deepEqual(frames.at(-1), rest);
  assert.deepEqual(state, createSpeechArticulation());
});

test('speech articulation agrees at 30, 60 and 120 fps and resumes from a cloned envelope', () => {
  function phrase(fps) {
    const state = createSpeechArticulation(), frames = [];
    for (const speech of [.2, .9, .16, .75, 0]) {
      for (let i = 1; i <= fps / 3; i++) {
        const frame = advanceSpeechArticulation(state, 1 / fps, speech);
        if (i % (fps / 30) === 0) frames.push(frame);
      }
    }
    return frames;
  }
  const reference = phrase(30);
  for (const fps of [60, 120]) phrase(fps).forEach((frame, i) => {
    for (const key of ['form', 'widthScale']) assert.ok(Math.abs(frame[key] - reference[i][key]) < 1e-12);
  });
  const state = createSpeechArticulation();
  advanceSpeechArticulation(state, .14, .6);
  const restored = structuredClone(state);
  for (const speech of [.2, .65, 0, 0]) {
    assert.deepEqual(advanceSpeechArticulation(restored, .19, speech), advanceSpeechArticulation(state, .19, speech));
  }
});

test('phrase starts lift and glance once, energy peaks lift the brow, and the end hints one blink', () => {
  const state = createConversationState();
  const silent = step(state, 0, 48).at(-1);
  for (const value of Object.values(silent)) assert.ok(!value);
  step(state, .14, 3);
  const starts = step(state, .26, 68);
  assert.ok(starts.some(frame => frame.lift > 2.4 && frame.gazeX > .18));
  assert.ok(starts.some(frame => frame.nod > .55));
  assert.equal(starts.at(-1).brow, 0);
  const accent = step(state, .64, 14);
  assert.ok(accent.some(frame => frame.brow > .04 && frame.nod > .1));
  assert.ok(accent.every(frame => frame.lift === 0));
  step(state, .27, 6);
  step(state, .7, 10);
  assert.ok(state.accentSeconds > .20); // The next energy spike is rate-limited.
  const rest = step(state, 0, 150);
  assert.equal(rest.filter(frame => frame.endBlink).length, 1);
  assert.ok(Math.abs(rest.at(-1).tilt) < .001);
  assert.ok(step(state, .26, 18).some(frame => frame.gazeX < -.12));
});

test('speech envelopes are consistent across frame rates and breathing varies slowly', () => {
  function phrase(fps) {
    const state = createConversationState();
    advanceConversation(state, 0, 0, .3);
    return step(state, .3, fps, fps).filter((_, i) => (i + 1) % (fps / 30) === 0);
  }
  const reference = phrase(30);
  for (const fps of [60, 120]) for (const [i, frame] of phrase(fps).entries()) {
    for (const key of ['nod', 'lift', 'tilt', 'gazeX', 'gazeY']) assert.ok(Math.abs(frame[key] - reference[i][key]) < 1e-10);
  }
  const peaks = Array.from({ length: 340 }, (_, i) => i / 10)
    .map(time => breathingWave(time, 1));
  assert.ok(Math.max(...peaks) > 1.10 && Math.max(...peaks) < 1.24);
  assert.equal(breathingWave(3.4 / 4, 0), 1);
  assert.ok(Math.min(...peaks) >= 0);
});
