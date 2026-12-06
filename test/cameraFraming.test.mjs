import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const [bundle] = await build({ configFile: false, logLevel: 'silent', build: { write: false,
  lib: { entry: fileURLToPath(new URL('../webui/src/rig/cameraFraming.ts', import.meta.url)), formats: ['es'] } } });
const { computeCameraPreset, isCameraPreset, createCameraState, startCameraTransition, advanceCamera, snapCamera } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

const geometry = { canvasWidth: 700, canvasHeight: 1000, face: { x0: 169, x1: 327, y0: 114, y1: 274 } };
const full = { offsetX: 0, offsetY: 0, scale: .9 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} differs from ${b}`);

test('framing centers the face with headroom and caps extreme magnification and offsets', () => {
  for (const valid of ['full', 'bust', 'face']) assert.equal(isCameraPreset(valid), true);
  for (const invalid of ['zoom', null, [], 1]) assert.equal(isCameraPreset(invalid), false);
  assert.deepEqual(computeCameraPreset('full', geometry), full);
  for (const [preset, scale, top] of [['bust', 1.5, 360], ['face', 2.5625, 520]]) {
    const view = computeCameraPreset(preset, geometry);
    near(view.scale, scale);
    near((248 - 350) * view.scale + 350 + view.offsetX, 350);
    near((194 - 500) * view.scale + 500 + view.offsetY, top);
  }
  for (const [preset, minimum, maximum] of [['bust', 1.15, 1.85], ['face', 1.45, 2.8]]) {
    assert.equal(computeCameraPreset(preset, { ...geometry, face: { ...geometry.face, y1: 700 } }).scale, minimum);
    const tiny = computeCameraPreset(preset, { ...geometry, face: { x0: -5000, x1: -4500, y0: -2000, y1: -1999 } });
    assert.equal(tiny.scale, maximum);
    assert.ok(Math.abs(tiny.offsetX) <= 2 * geometry.canvasWidth && Math.abs(tiny.offsetY) <= 2 * geometry.canvasHeight);
  }
  const tall = computeCameraPreset('face', { ...geometry, face: { ...geometry.face, y0: 50, y1: 180 } });
  assert.ok(tall.offsetY > geometry.canvasHeight);
  near((115 - 500) * tall.scale + 500 + tall.offsetY, 520);
});

test('eased camera transitions reach exact endpoints and snap cancels in flight', () => {
  const face = computeCameraPreset('face', geometry);
  const camera = createCameraState(full);
  startCameraTransition(camera, face);
  near(advanceCamera(camera, .21).scale, (full.scale + face.scale) / 2);
  const manual = { offsetX: 20, offsetY: -8, scale: 1.75 };
  snapCamera(camera, manual);
  assert.deepEqual(advanceCamera(camera, .42), manual);
  assert.equal(camera.transition, null);
  startCameraTransition(camera, face, 0);
  assert.deepEqual(camera.view, face);
});

test('camera framing agrees at 30, 60 and 120 fps and restores mid-transition', () => {
  function run(fps) {
    const camera = createCameraState(full);
    const target = computeCameraPreset('face', geometry);
    startCameraTransition(camera, target, .4);
    const frames = [];
    for (let i = 1; i <= fps; i++) {
      const view = advanceCamera(camera, 1 / fps);
      if (i % (fps / 30) === 0) frames.push({ ...view });
      if (i === fps / 6) {
        const copy = structuredClone(camera);
        const from = { ...copy.view };
        startCameraTransition(copy, full);
        assert.deepEqual(copy.view, from);
      }
    }
    assert.deepEqual(camera.view, target);
    return frames;
  }
  const reference = run(30);
  for (const rate of [60, 120]) for (const [i, view] of run(rate).entries()) {
    for (const key of Object.keys(view)) near(view[key], reference[i][key]);
  }
  const camera = createCameraState(full);
  startCameraTransition(camera, computeCameraPreset('bust', geometry));
  advanceCamera(camera, .18);
  assert.deepEqual(advanceCamera(structuredClone(camera), .015), advanceCamera(camera, .015));
});
