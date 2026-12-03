import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

test('a suspended chain follows gravity while its pin and neighbouring paint stay on the parent', async () => {
  const entry = fileURLToPath(new URL('../webui/src/rig/regionMotion.ts', import.meta.url));
  const [bundle] = await build({ configFile: false, publicDir: false, logLevel: 'silent',
    build: { lib: { entry, formats: ['es'] }, write: false, minify: false } });
  const chunk = bundle.output.find(file => file.type === 'chunk');
  const { createRegionSurface, projectRegionSurface, moveRegions } =
    await import('data:text/javascript,' + encodeURIComponent(chunk.code));
  const base = new Float32Array([0, 0, 100, 0, 0, 100, 100, 100]);
  const region = { layer: 'headwear', material: 'chain', pivot: [50, 20], tip: [50, 75],
    outline: [[30, 10], [70, 10], [70, 90], [30, 90]], feather: 8 };
  const angle = .18, c = Math.cos(angle), s = Math.sin(angle);
  const rotated = base.map((value, i) => i % 2 ? base[i-1]*s + value*c : value*c - base[i+1]*s);
  function displacement(fps, fixed, uv) {
    const mesh = createRegionSurface([region], base, 1, 1);
    const vertex = mesh.uv.findIndex((value, i) => i % 2 === 0 && Math.abs(value - uv[0]) < 1e-5 &&
      Math.abs(mesh.uv[i+1] - uv[1]) < 1e-5);
    assert.ok(vertex >= 0);
    let before;
    for (let step = 0; step < fps; step++) {
      projectRegionSurface(mesh, step ? rotated : base);
      before = mesh.cur[vertex];
      moveRegions(mesh.regions, mesh.cur, 1/fps, 1, 1, 1, .5, 1, fixed);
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
