import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const [bundle] = await build({ configFile: false, logLevel: 'silent', build: { write: false,
  lib: { entry: fileURLToPath(new URL('../webui/src/rig/facePerspective.ts', import.meta.url)), formats: ['es'] } } });
const { warpFacialSphere } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

const bounds = { x0: 40, y0: 20, x1: 160, y1: 180 };
const sample = (x, y, yaw, pitch, strength = 1) => {
  const out = [];
  warpFacialSphere(out, x, y, bounds, yaw, pitch, strength);
  return out;
};

test('a neutral pose or disabled spherical warp preserves the exact input coordinates', () => {
  for (const [x, y] of [[-1000, 240.125], [125.5789, 101.125], [0, -0]]) {
    assert.deepEqual(sample(x, y, 1, -1, 0), [x, y]);
    assert.deepEqual(sample(x, y, 0, 0), [x, y]);
  }
});

test('the face grid remains ordered with positive area across both turn axes and outside the face', () => {
  const orientedArea = (a, b, c) => (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);
  for (const yaw of [-1, 0, 1]) for (const pitch of [-1, 0, 1]) {
    for (let y = -120; y <= 300; y += 3) for (let x = -105; x <= 304; x += 3) {
      const a = sample(x, y, yaw, pitch), b = sample(x+3, y, yaw, pitch);
      const c = sample(x, y+3, yaw, pitch), d = sample(x+3, y+3, yaw, pitch);
      assert.ok(a[0] < b[0] && a[1] < c[1]);
      assert.ok(orientedArea(a,b,c) > 0 && orientedArea(b,d,c) > 0);
    }
  }
});

test('the near eye widens, the far eye narrows, and the center follows both signs of rotation', () => {
  for (const yaw of [-.8, .8]) {
    const left = sample(78, 77, yaw, 0)[0] - sample(57, 77, yaw, 0)[0];
    const right = sample(143, 77, yaw, 0)[0] - sample(122, 77, yaw, 0)[0];
    assert.ok(yaw > 0 ? left > 21 && right < 21 : left < 21 && right > 21);
    for (const x of [67.5, 132.5]) assert.equal(Math.sign(sample(x, 77, yaw, 0)[0] - x), Math.sign(yaw));
  }
  for (const pitch of [-.7, .7]) {
    const center = sample(100, 100, 0, pitch)[1];
    const edges = [sample(40, 100, 0, pitch)[1], sample(160, 100, 0, pitch)[1]];
    assert.equal(edges[0], edges[1]);
    assert.equal(Math.sign(center - edges[0]), -Math.sign(pitch));
    assert.equal(Math.sign(center - 100), -Math.sign(pitch));
  }
});
