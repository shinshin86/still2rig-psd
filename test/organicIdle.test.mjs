import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const [bundle] = await build({ configFile: false, logLevel: 'silent', build: { write: false,
  lib: { entry: fileURLToPath(new URL('../webui/src/rig/organicIdle.ts', import.meta.url)), formats: ['es'] } } });
const { createOrganicIdle, advanceOrganicIdle } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

const seeded = () => .35;
const advance = (state, dt, tempo = 1) => advanceOrganicIdle(state, dt, tempo, seeded);

test('eyes lead the head, body and arms without static holds between glides', () => {
  const state = createOrganicIdle();
  const frames = Array.from({ length: 600 }, () => advance(state, 1 / 60));
  const start = key => frames.findIndex(pose => pose[key] !== 0);
  assert.equal(start('ey'), 0);
  assert.ok(start('ey') < start('ax') && start('ax') < start('az'));
  assert.ok(start('az') < start('bd') && start('bd') < start('arm'));
  for (let i = 1; i < frames.length; i++) {
    assert.notDeepEqual(frames[i - 1], frames[i]);
    assert.ok(Math.abs(frames[i].ax - frames[i - 1].ax) < .016);
  }
});

test('organic pose time and phrases are deterministic at 30, 60 and 120 fps', () => {
  function sample(fps) {
    const state = createOrganicIdle(), poses = [];
    for (let i = 1; i <= 12 * fps; i++) {
      const pose = advance(state, 1 / fps, 1.15);
      if (i % (fps / 30) === 0) poses.push(pose);
    }
    return poses;
  }
  assert.deepEqual(sample(30), sample(60));
  assert.deepEqual(sample(30), sample(120));
});

test('organic idle restores mid-glide even when the next random source changes', () => {
  const state = createOrganicIdle();
  advance(state, 1.31);
  const restored = structuredClone(state);
  const unused = () => { throw Error('Restoration must retain the generator state'); };
  assert.deepEqual(advance(state, 0), advanceOrganicIdle(restored, 0, 1, unused));
  for (let i = 0; i < 500; i++) assert.deepEqual(advance(state, 1 / 60), advanceOrganicIdle(restored, 1 / 60, 1, unused));
});
