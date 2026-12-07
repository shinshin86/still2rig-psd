import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const entry = fileURLToPath(new URL('../webui/src/rig/irisSettle.ts', import.meta.url));
const [bundle] = await build({ configFile: false, logLevel: 'silent', build: {
  lib: { entry, formats: ['es'] }, write: false,
} });
const { createIrisSettle, advanceIrisSettle, computeGazeLidBrowFollow } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

const quiet = { scaleX: 0, scaleY: 0, offsetX: 0, offsetY: 0 };
const still = { L: quiet, R: quiet };
const step = (state, dt = 1 / 120, l = 1, r = 1, x = 0, y = 0, enabled = true) =>
  advanceIrisSettle(state, dt, l, r, x, y, enabled);

test('vertical gaze follows the open neutral eye with the proper lid and brow direction', () => {
  const guards = { eyeOpen: 1, activeDrawing: false, smileProgress: 0, blinking: false,
    authoredUpperLid: 0, authoredEyeWide: 0, authoredBrow: 0, trackingHasBrow: false, trackingHasEyeOpen: false };
  const neutral = { upperLid: 0, lidLift: 0, brow: 0 };
  const gaze = (y, extra, strength = 1) => computeGazeLidBrowFollow(y, strength, { ...guards, ...extra });
  assert.deepEqual(gaze(0), neutral);
  assert.deepEqual(gaze(1), { upperLid: .14, lidLift: 0, brow: -.1 });
  assert.deepEqual(gaze(-1), { upperLid: 0, lidLift: .18, brow: .14 });
  assert.deepEqual(gaze(-1, {}, 0), neutral);
  for (const extra of [{ eyeOpen: .5 }, { blinking: true }, { activeDrawing: true }, { smileProgress: .06 }]) {
    assert.deepEqual(gaze(1, extra), neutral);
  }
  for (const extra of [{ authoredUpperLid: .2 }, { authoredEyeWide: .2 }, { trackingHasEyeOpen: true }]) {
    assert.deepEqual(gaze(1, extra), { upperLid: 0, lidLift: 0, brow: -.1 });
    assert.deepEqual(gaze(-1, extra), { upperLid: 0, lidLift: 0, brow: .14 });
  }
  for (const extra of [{ authoredBrow: -.2 }, { trackingHasBrow: true }]) {
    assert.deepEqual(gaze(1, extra), { upperLid: .14, lidLift: 0, brow: 0 });
  }
  assert.ok(gaze(1, { eyeOpen: .51 }).upperLid < .001);
  assert.ok(gaze(1, { eyeOpen: .9 }).upperLid > gaze(1, { eyeOpen: .7 }).upperLid);
});

test('static irises stay exact and a reopened eye settles separately from the other eye', () => {
  const state = createIrisSettle();
  assert.deepEqual(step(state), still);
  step(state, 1 / 120, .34, .50);
  assert.deepEqual(step(state, 1 / 120, .89, 1), still);
  step(state, 1 / 120, .90, 1);
  const output = step(state);
  assert.ok(output.L.scaleY > 0 && output.L.scaleX < 0);
  assert.deepEqual(output.R, quiet);
  for (let i = 0; i < 60; i++) step(state);
  assert.deepEqual(step(state), still);
});

test('both eyes begin from the same blink with a small stagger and a finite settle', () => {
  const state = createIrisSettle();
  step(state, 1 / 120, 0, 0);
  assert.deepEqual(step(state), still);
  const frames = Array.from({ length: 60 }, () => step(state));
  assert.ok(frames[0].L.scaleY > 0);
  assert.equal(frames[0].R.scaleY, 0);
  assert.ok(frames[2].R.scaleY > 0);
  assert.ok(frames.some(frame => frame.L.scaleY < 0));
  for (const frame of frames) for (const eye of Object.values(frame)) {
    assert.ok(Math.abs(eye.scaleX) <= .025 && Math.abs(eye.scaleY) <= .045);
  }
  assert.deepEqual(frames.at(-1), still);
});

test('rapid gaze motion leaves a bounded trailing offset and disabling clears state', () => {
  const state = createIrisSettle();
  step(state);
  const gaze = step(state, 1 / 120, 1, 1, 1, -1);
  assert.ok(gaze.L.offsetX < -.2 && gaze.L.offsetY > .2);
  assert.ok(Math.abs(gaze.L.offsetX) <= 1.8 && Math.abs(gaze.L.offsetY) <= 1.8);
  const resting = Array.from({ length: 60 }, () => step(state, 1 / 120, 1, 1, 1, -1)).at(-1);
  assert.deepEqual(resting, still);
  step(state, 1 / 120, 0, 0);
  assert.deepEqual(step(state, 1 / 120, 1, 1, -1, 1, false), still);
  assert.deepEqual(step(state, 1 / 120, 1, 1, -1, 1), still);
});

test('iris settle and gaze lag agree across rates and resume from cloned state', () => {
  function run(fps) {
    const dt = 1 / fps;
    const state = createIrisSettle();
    step(state, dt, 0, 0);
    step(state, dt);
    const frames = [];
    for (let i = 1; i <= fps; i++) {
      const sample = step(state, dt, 1, 1, Math.min(.30, i * dt * 3), 0);
      if (i % (fps / 30) === 0) frames.push(sample);
      if (i === fps / 6) assert.deepEqual(step(structuredClone(state), 0), step(state, 0));
    }
    return frames;
  }
  const reference = run(30);
  for (const rate of [60, 120]) {
    for (const [i, frame] of run(rate).entries()) for (const side of ['L', 'R']) {
      for (const key of ['scaleX', 'scaleY', 'offsetX', 'offsetY']) {
        assert.ok(Math.abs(frame[side][key] - reference[i][side][key]) < .002, key);
      }
    }
  }
  const state = createIrisSettle();
  step(state, 1 / 120, 0, 0);
  step(state, 1 / 120, 1, 1, .2, 0);
  const copy = structuredClone(state);
  assert.deepEqual(step(copy, 1 / 30, 1, 1, .2, 0), step(state, 1 / 30, 1, 1, .2, 0));
});
