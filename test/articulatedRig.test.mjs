import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const entry = fileURLToPath(new URL('../webui/src/rig/articulatedRig.ts', import.meta.url));
const [bundle] = await build({ configFile: false, logLevel: 'silent', build: { write: false, lib: { entry, formats: ['es'] } } });
const { createArticulatedRig, boneWeight } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

const root = { id: 'root', pivot: [0, 0], layer: 'headwear' };
const child = { id: 'child', parent: 'root', pivot: [50, 50], layer: 'headwear',
  outline: [[30, 30], [70, 30], [70, 70], [30, 70]], feather: 8 };
const action = { id: 'bow', label: 'リボン', periodSeconds: 1, channels: [
  { bone: 'root', property: 'translateX', amp: 0, offset: 10 },
  { bone: 'root', property: 'rotate', amp: 0, offset: .5 },
  { bone: 'child', property: 'translateY', amp: 0, offset: 8 },
] };

test('child inherits rotation and translation once, with displacement added to the preposed mesh', () => {
  const solver = createArticulatedRig({ version: 1, canvas: [100, 100], bones: [root, child], actions: [action] });
  const base = new Float32Array([50, 50, 30, 50, 34, 50]);
  const moved = amount => {
    const output = base.map(v => v + 3);
    solver.setPose('bow', .1, amount);
    solver.deformLayer('headwear', base, output);
    return output;
  };
  assert.deepEqual(moved(0), base.map(v => v + 3));
  const full = moved(1), half = moved(.5);
  for (const [output, amount] of [[full, 1], [half, .5]]) {
    const c = Math.cos(.5 * amount), s = Math.sin(.5 * amount);
    for (const [i, weight] of [[0, 1], [2, 0], [4, .5]]) {
      const x = base[i], y = base[i+1] + 8 * amount * weight;
      const expected = [3 + 10 * amount + c*x - s*y, 3 + s*x + c*y];
      assert.ok(Math.hypot(output[i] - expected[0], output[i + 1] - expected[1]) < .00001);
    }
  }
  assert.equal(boneWeight(child, 30, 50), 0);
  assert.equal(boneWeight(child, 34, 50), .5);
  assert.equal(boneWeight(child, 50, 50), 1);
  assert.equal(boneWeight(child, 71, 50), 0);
});

test('matching custom channels loop with time and split facial layers share their named bone', () => {
  const solver = createArticulatedRig({ version: 1, canvas: [100, 100],
    bones: [{ ...root, layer: 'eyewhite' }], actions: [{ ...action, channels: [
      { bone: 'root', property: 'translateY', amp: -8, waveform: 'hop' },
    ] }] });
  const base = new Float32Array([15, 30]);
  for (const phase of [.25, 1.25, .75]) {
    const current = base.slice();
    solver.setPose('bow', phase, 1);
    solver.deformLayer('eyewhite_l', base, current);
    assert.equal(current[1], phase === .75 ? 30 : 22);
  }
  const same = base.slice();
  solver.setPose('unknown', .25, 1);
  solver.deformLayer('eyewhite_l', base, same);
  assert.deepEqual(same, base);
});
