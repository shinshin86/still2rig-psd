import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceArmSpring, advanceIdleChoreography, CHANNEL_TIMING, createIdleChoreography } from '../webui/src/rig/idleChoreography.mjs';

function seeded(seed = 7) {
  let state = seed >>> 0;
  return () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
}
function run(seconds, fps = 60, random = seeded()) {
  const state = createIdleChoreography(), out = {}, frames = [];
  for (let frame = 0; frame <= seconds * fps; frame += 1) frames.push({ ...advanceIdleChoreography(state, frame / fps, 1, random, out) });
  return frames;
}

test('idle acting holds poses between quick eased moves', () => {
  const frames = run(30);
  const speed = frames.slice(1).map((f, i) => Math.abs(f.ax - frames[i].ax) * 60);
  const still = speed.filter(v => v < 1e-6).length / speed.length;
  assert.ok(still > .55, `the head holds still most of the time (${still})`);
  const peak = Math.max(...speed);
  assert.ok(peak > 2, `moves are quick, not a drift (${peak} per second)`);
  // Every move starts and ends at rest (ease in and out), so there is no jump.
  for (let i = 1; i < speed.length; i += 1) {
    if (speed[i - 1] < 1e-6) assert.ok(speed[i] < .2, `start ${speed[i]}`);
    if (speed[i] < 1e-6) assert.ok(speed[i - 1] < .2, `stop ${speed[i - 1]}`);
  }
});

test('the eyes lead, the head follows, the torso and arms trail', () => {
  const order = ['ex', 'ax', 'bd', 'arm'].map(key => CHANNEL_TIMING[key][0]);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  const frames = run(8);
  const firstMove = key => frames.findIndex((f, i) => i && Math.abs(f[key] - frames[i - 1][key]) > 1e-6);
  assert.ok(firstMove('ex') < firstMove('ax') && firstMove('ax') < firstMove('bd') && firstMove('bd') < firstMove('arm'));
});

test('the arm spring overshoots once and settles on the target', () => {
  const spring = { angle: 0, velocity: 0 };
  let peak = 0, last = 0;
  for (let frame = 0; frame < 240; frame += 1) {
    last = advanceArmSpring(spring, 6, 1 / 60);
    peak = Math.max(peak, last);
  }
  assert.ok(peak > 6.3 && peak < 9, `overshoot ${peak}`);
  assert.ok(Math.abs(last - 6) < .05);
});
