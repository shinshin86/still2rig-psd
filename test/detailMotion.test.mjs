import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const entry = fileURLToPath(new URL('../webui/src/rig/detailMotion.ts', import.meta.url));
const [bundle] = await build({ configFile: false, logLevel: 'silent', build: { write: false, lib: { entry, formats: ['es'] } } });
const { createDetailState, sampleDetailMotion } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

test('an ornament has one readable overshoot after a head turn, then settles the same at each frame rate', () => {
  function swing(fps) {
    const state = createDetailState(), dt = 1 / fps;
    const step = head => sampleDetailMotion(state, dt, head, 0, 0, 1, 0, .5, 1).ornament;
    step(0);
    const frames = [];
    for (let i = 1; i <= 3 * fps; i++) {
      const value = step(.6);
      if (i % (fps / 30) === 0) frames.push(value);
    }
    return frames;
  }
  const reference = swing(30);
  assert.ok(reference[0] < -.7 && reference.some(value => value > .05));
  const visible = reference.filter(value => Math.abs(value) > .05);
  assert.equal(visible.slice(1).filter((value, i) => value * visible[i] < 0).length, 1);
  assert.ok(Math.abs(reference.at(-1)) < 1e-6);
  for (const fps of [60, 120]) swing(fps).forEach((value, i) => assert.ok(Math.abs(value - reference[i]) < 1e-12));
});
