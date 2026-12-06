import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const [bundle] = await build({ configFile: false, logLevel: 'silent', build: { write: false,
  lib: { entry: fileURLToPath(new URL('../webui/src/rig/idleFluid.ts', import.meta.url)), formats: ['es'] } } });
const { createIdleFluid, advanceIdleFluid } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

const still = { angleX: 0, angleY: 0, angleZ: 0, body: 0, eyeX: 0, eyeY: 0 };
const frame = (state, dt, idle = 1, expressive = 1, tempo = 1, sway = 1, head = 1, body = 1) =>
  advanceIdleFluid(state, dt, idle, expressive, tempo, sway, head, body);

test('fluid idle stays exact when disabled and keeps moving between pose changes', () => {
  const state = createIdleFluid();
  assert.deepEqual(frame(state, .1, 0), still);
  assert.deepEqual(frame(state, .1, 1, 0), still);
  assert.equal(state.phase, 0);
  const hold = Array.from({ length: 60 }, () => frame(state, 1 / 60));
  for (const key of Object.keys(still)) {
    assert.ok(Math.abs(hold[0][key] - hold.at(-1)[key]) > .002, key);
    assert.ok(hold.every((pose, i) => i === 0 || Math.abs(pose[key] - hold[i - 1][key]) < .004), key);
  }
});

test('tempo only changes phase speed, and sway and head/body settings scale separately', () => {
  const state = createIdleFluid();
  const first = frame(state, 2);
  assert.deepEqual(frame(state, 0, 1, 1, .72), first);
  frame(state, .5, 1, 1, .72);
  assert.equal(state.phase, 2.36);
  const full = frame(state, 0);
  const half = frame(state, 0, 1, 1, 1, .5);
  for (const key of Object.keys(full)) assert.equal(half[key], full[key] * .5);
  const torso = frame(state, 0, 1, 1, 1, 1, 0, 1);
  assert.equal(torso.body, full.body);
  for (const key of Object.keys(still).filter(key => key !== 'body')) assert.equal(Math.abs(torso[key]), 0);
});

test('fluid idle agrees at 30, 60 and 120 fps and resumes from a clone', () => {
  function run(fps) {
    const state = createIdleFluid();
    let last;
    for (let i = 0; i < fps * 3; i++) last = frame(state, 1 / fps, 1, 1, i < fps ? 1.14 : .72, .9);
    assert.deepEqual(frame(structuredClone(state), .01), frame(state, .01));
    return last;
  }
  const reference = run(30);
  for (const rate of [60, 120]) {
    const pose = run(rate);
    for (const key of Object.keys(pose)) assert.ok(Math.abs(pose[key] - reference[key]) < 1e-10, key);
  }
});

test('lively travel expands smoothly and mood adds a slow lean with a counter-gaze', () => {
  const state = { phase: 1.2 }; // A quarter of the 4.8 second mood cycle.
  const sample = (lively, mood = 0) => advanceIdleFluid(state, 0, 1, 1, 1, 1, 1, 1, lively, mood);
  const standard = sample(0), middle = sample(.5), lively = sample(1);
  for (const key of ['angleX', 'angleY', 'angleZ', 'body']) {
    assert.ok(Math.abs(middle[key] - 1.45 * standard[key]) < 1e-10);
    assert.ok(Math.abs(lively[key] - 1.9 * standard[key]) < 1e-10);
  }
  assert.equal(lively.eyeX, standard.eyeX);
  assert.equal(lively.eyeY, standard.eyeY);
  const shaded = sample(1, .9);
  assert.ok(Math.abs(shaded.angleZ - lively.angleZ - .28 * .9 * 1.45) < 1e-10);
  assert.ok(shaded.angleX < lively.angleX && shaded.eyeX > lively.eyeX);
  assert.ok(shaded.angleY < lively.angleY && shaded.eyeY < lively.eyeY);
  assert.ok(shaded.body < lively.body);
  state.phase += 2.4;
  assert.ok(sample(1, .9).angleZ < sample(1).angleZ);
  const time = state.phase;
  assert.deepEqual(advanceIdleFluid(state, 1, 0, 1, 1, 1, 1, 1, 1, .9), still);
  assert.deepEqual(advanceIdleFluid(state, 1, 1, 0, 1, 1, 1, 1, 1, .9), still);
  assert.equal(state.phase, time);
});

test('both lively and mood motion agree at 30, 60 and 120 fps and resume from a clone', () => {
  function run(fps) {
    const state = createIdleFluid();
    const tick = dt => advanceIdleFluid(state, dt, 1.35, .9, .95, .9, 1.45, 1.45, 1, .85);
    const frames = [];
    for (let i = 1; i <= fps * 5; i++) {
      const pose = tick(1 / fps);
      if (i % (fps / 30) === 0) frames.push(pose);
    }
    const restored = advanceIdleFluid(structuredClone(state), .07, 1.35, .9, .95, .9, 1.45, 1.45, 1, .85);
    assert.deepEqual(restored, tick(.07));
    return frames;
  }
  const standard = run(30);
  for (const rate of [60, 120]) {
    for (const [i, pose] of run(rate).entries()) {
      for (const key of Object.keys(pose)) assert.ok(Math.abs(standard[i][key] - pose[key]) < 1e-10, key);
    }
  }
});
