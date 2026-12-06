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
