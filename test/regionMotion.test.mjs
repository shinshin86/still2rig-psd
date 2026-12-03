import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

async function loadSolver() {
  const entry = fileURLToPath(new URL('../webui/src/rig/regionMotion.ts', import.meta.url));
  const [bundle] = await build({ configFile: false, publicDir: false, logLevel: 'silent',
    build: { lib: { entry, formats: ['es'] }, write: false, minify: false } });
  const chunk = bundle.output.find(file => file.type === 'chunk');
  return import('data:text/javascript,' + encodeURIComponent(chunk.code));
}
const { createRegionSurface, projectRegionSurface, moveRegions } = await loadSolver();
const base = new Float32Array([0, 0, 100, 0, 0, 100, 100, 100]);

test('a suspended chain follows gravity while its pin and neighbouring paint stay on the parent', () => {
  const region = { layer: 'headwear', material: 'chain', pivot: [50, 20], tip: [50, 75],
    outline: [[30, 10], [70, 10], [70, 90], [30, 90]], feather: 8 };
  const image = { width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4) };
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
    if ((x >= 48 && x < 55 && y >= 14 && y < 80) || x >= 84) image.data[(100 * y + x) * 4 + 3] = 255;
  }
  const angle = .18, c = Math.cos(angle), s = Math.sin(angle);
  const rotated = base.map((value, i) => i % 2 ? base[i-1]*s + value*c : value*c - base[i+1]*s);
  function displacement(fps, fixed, uv) {
    const mesh = createRegionSurface([region], base, 1, 1, image);
    const vertex = mesh.uv.findIndex((value, i) => i % 2 === 0 && Math.abs(value - uv[0]) < 1e-5 &&
      Math.abs(mesh.uv[i+1] - uv[1]) < 1e-5);
    assert.ok(vertex >= 0);
    let before;
    for (let step = 0; step < fps; step++) {
      projectRegionSurface(mesh, step ? rotated : base);
      before = mesh.cur[vertex];
      moveRegions(mesh, 1/fps, 1, 1, 1, .5, 1, fixed, 0);
    }
    return mesh.cur[vertex] - before;
  }
  const tip = [.52, .76];
  assert.ok(displacement(60, 0, tip) > 6);
  assert.ok(Math.abs(displacement(30, 0, tip) - displacement(60, 0, tip)) < .3);
  assert.equal(displacement(60, 0, [.52, .20]), 0);
  assert.equal(displacement(60, .6, [.52, .48]), 0);
  assert.equal(displacement(60, 0, [.88, .76]), 0);
});

test('a turn moves the hem on a stationary waist, then settles without folding the painted surface', () => {
  const region = { layer: 'skirt', material: 'hem', pivot: [50, 20], tip: [50, 76],
    outline: [[30, 10], [70, 10], [70, 90], [30, 90]], feather: 8 };
  const mesh = createRegionSurface([region], base, 1, 1);
  const rest = mesh.cur.slice();
  const tip = rest.findIndex((x, i) => i % 2 === 0 && x === 52 && rest[i + 1] === 76);
  assert.ok(tip >= 0);
  let peak = 0;
  for (let frame = 0; frame <= 300; frame++) {
    projectRegionSurface(mesh, base);
    moveRegions(mesh, 1/60, 1, 1, 2, .5, 1, 0, frame === 0 ? 0 : 1);
    peak = Math.max(peak, Math.abs(mesh.cur[tip] - rest[tip]));
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = 2*mesh.indices[i], b = 2*mesh.indices[i+1], c = 2*mesh.indices[i+2], p = mesh.cur;
      assert.ok((p[b]-p[a])*(p[c+1]-p[a+1]) - (p[b+1]-p[a+1])*(p[c]-p[a]) > 0);
    }
  }
  assert.ok(peak > 2);
  assert.ok(Math.abs(mesh.cur[tip] - rest[tip]) < .1);
});

test('a charm stays attached to the bending ribbon and has its own motion below the pin', () => {
  const ribbon = { layer: 'headwear', material: 'ribbon', pivot: [50, 16], tip: [50, 76],
    outline: [[5, 5], [95, 5], [95, 98], [5, 98]], feather: 8 };
  const charm = { ...ribbon, material: 'chain', pivot: [52, 60], tip: [52, 80], parent: 0 };
  const support = createRegionSurface([ribbon], base, 1, 1);
  const both = createRegionSurface([ribbon, charm], base, 1, 1);
  const pin = both.cur.findIndex((x, i) => i % 2 === 0 && Math.abs(x - 52) < .001 && Math.abs(both.cur[i+1] - 60) < .001);
  const tip = both.cur.findIndex((x, i) => i % 2 === 0 && Math.abs(x - 52) < .001 && Math.abs(both.cur[i+1] - 80) < .001);
  assert.ok(pin >= 0 && tip >= 0);
  let pinTravel = 0, swing = 0;
  for (let frame = 0; frame < 90; frame++) {
    const shift = Math.min(20, frame);
    const coarse = base.map((x, i) => i % 2 ? x : x + shift);
    for (const mesh of [support, both]) {
      projectRegionSurface(mesh, coarse);
      moveRegions(mesh, 1/60, 1, 1, 1, .5, 1, 0, 0);
    }
    assert.ok(Math.abs(support.cur[pin] - both.cur[pin]) < .001);
    pinTravel = Math.max(pinTravel, Math.abs(both.cur[pin] - 52 - shift));
    swing = Math.max(swing, Math.abs(both.cur[tip] - support.cur[tip]));
  }
  assert.ok(pinTravel > 1 && swing > .5);
});
