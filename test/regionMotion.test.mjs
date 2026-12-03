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

test('adjacent pleats open on the drawn side of each crease, and settle at rest', () => {
  const left = { pivot: [38, 48], tip: [38, 80], lip: [22, 80],
    outline: [[8, 40], [40, 40], [40, 96], [8, 96]], feather: 4, stiffness: .65 };
  const right = { pivot: [62, 48], tip: [62, 80], lip: [78, 80],
    outline: [[60, 40], [92, 40], [92, 96], [60, 96]], feather: 4, stiffness: 1.6 };
  const support = { layer: 'skirt', material: 'hem', pivot: [50, 8], tip: [50, 80],
    outline: [[2, 2], [98, 2], [98, 98], [2, 98]], feather: 4, folds: [left, right] };
  function openings(fps) {
    const mesh = createRegionSurface([support], base, 1, 1);
    function vertex(x, y) {
      const i = mesh.cur.findIndex((v, n) => !(n % 2) && Math.abs(v - x) < .001 && Math.abs(mesh.cur[n+1] - y) < .001);
      assert.ok(i >= 0);
      return i;
    }
    const lips = [vertex(...left.lip), vertex(...right.lip)];
    const pinned = [vertex(...left.tip), vertex(...right.tip), vertex(...left.pivot), vertex(50, 84)];
    const widths = [];
    for (let frame = 0; frame <= fps * 5; frame++) {
      const t = frame / fps;
      const turn = Math.min(1, t * 3) - Math.min(1, Math.max(0, t - 1) * 3);
      projectRegionSurface(mesh, base);
      moveRegions(mesh, 1/fps, 1, 1, 1, .5, 1, 0, turn);
      for (const i of pinned) {
        assert.equal(mesh.cur[i], mesh.reference[i]);
        assert.equal(mesh.cur[i+1], mesh.reference[i+1]);
      }
      if (frame % (fps / 30) === 0) {
        widths.push(lips.map((i, side) => (side === 0 ? -1 : 1) * (mesh.cur[i] - mesh.reference[i])));
      }
    }
    return widths;
  }
  const at60 = openings(60), at30 = openings(30);
  assert.ok(at60.some(([a, b]) => a * b < -1));
  assert.ok(at60.some(([a, b]) => Math.abs(a + b) > 1));
  assert.ok(at60.at(-1).every(v => Math.abs(v) < .05));
  for (let frame = 0; frame < at30.length; frame++) {
    assert.ok(at30[frame].every((v, i) => Math.abs(v - at60[frame][i]) < .4));
  }
});

test('a waist bow keeps its knot on the garment while its loops and tail respond independently', () => {
  const panel = { layer: 'topwear', material: 'hem', pivot: [50, 10], tip: [50, 90],
    outline: [[0, 0], [100, 0], [100, 100], [0, 100]], feather: 4 };
  const knot = [50, 40];
  const piece = (kind, tip, outline) => ({ kind, tip, outline, feather: 4 });
  const bow = { knot, radius: 6, pieces: [
    piece('loop', [28, 40], [[14, 22], [51, 22], [51, 54], [14, 54]]),
    piece('loop', [72, 40], [[49, 22], [86, 22], [86, 54], [49, 54]]),
    piece('tail', [50, 84], [[32, 40], [66, 40], [66, 98], [32, 98]]),
  ] };
  const mesh = createRegionSurface([{ ...panel, bows: [bow] }], base, 1, 1);
  function vertex(x, y) {
    const i = mesh.cur.findIndex((v, n) => n % 2 === 0 && Math.abs(v - x) < .001 && Math.abs(mesh.cur[n+1] - y) < .001);
    assert.ok(i >= 0);
    return i;
  }
  const pins = [vertex(...knot), vertex(54, 40), vertex(50, 44), vertex(92, 76)];
  const [left, right, tail] = bow.pieces.map(p => vertex(...p.tip));
  const local = i => mesh.cur[i] - mesh.reference[i];
  let mirrored = false, tailTravel = 0;
  for (let frame = 0; frame <= 240; frame++) {
    projectRegionSurface(mesh, base);
    moveRegions(mesh, 1/60, 1, 1, 0, .6, 1, .9, Math.min(frame / 15, 1));
    for (const i of pins) { assert.equal(local(i), 0); assert.equal(local(i + 1), 0); }
    mirrored ||= local(left + 1) * local(right + 1) < -1;
    tailTravel = Math.max(tailTravel, Math.abs(local(tail)));
  }
  assert.ok(mirrored);
  assert.ok(tailTravel > 1);
  assert.ok(Math.abs(local(tail)) < .1 && Math.abs(local(left + 1)) > 1);
  projectRegionSurface(mesh, base);
  moveRegions(mesh, 1/60, 1, 0, 1, .6, 1, 0, -1);
  assert.deepEqual(mesh.cur, mesh.reference);
});

test('a continuous ruffle moves between sections, pins its seam and settles at either frame rate', () => {
  const sections = [[8, 40, 56], [30, 40, 64], [50, 40, 76], [70, 40, 68], [92, 40, 56]];
  const panel = { layer: 'skirt', material: 'hem', pivot: [50, 12], tip: [50, 80],
    outline: [[0, 0], [100, 0], [100, 100], [0, 100]], feather: 4, ruffles: [{ sections, feather: 6 }] };
  function trace(fps) {
    const mesh = createRegionSurface([panel], base, 1, 1);
    const rest = mesh.cur.slice();
    const index = (x, y) => {
      const i = rest.findIndex((v, n) => !(n % 2) && Math.abs(v - x) < .001 && Math.abs(rest[n + 1] - y) < .001);
      assert.ok(i >= 0);
      return i;
    };
    const edge = [[20, 60], [30, 64], [40, 70], [50, 76], [60, 72], [70, 68], [80, 62]].map(([x, y]) => index(x, y));
    const pinned = [index(8, 56), index(20, 40), index(50, 40), index(70, 40), index(80, 82)];
    const result = [];
    for (let frame = 0; frame <= fps * 4; frame++) {
      const time = frame / fps;
      projectRegionSurface(mesh, base);
      moveRegions(mesh, 1/fps, 1, 1, 1, .5, 1, 0, Math.min(1, time * 3));
      for (const i of pinned) assert.deepEqual(mesh.cur.subarray(i, i + 2), mesh.reference.subarray(i, i + 2));
      if (frame % (fps / 30) === 0) result.push(edge.map(i => mesh.cur[i] - mesh.reference[i]));
    }
    const last = result.at(-1);
    assert.ok(last.every(dx => Math.abs(dx) < .05));
    projectRegionSurface(mesh, base);
    moveRegions(mesh, 1/fps, 1, 1, 0, .5, 1, 0, -1);
    assert.deepEqual(mesh.cur, mesh.reference);
    return result;
  }
  const high = trace(60), low = trace(30);
  assert.ok(high.some(row => row.every(dx => Math.abs(dx) > .6)));
  assert.ok(high.some(row => Math.abs(row[3] - row[0]) > 1));
  assert.ok(low.every((row, t) => row.every((v, i) => Math.abs(v - high[t][i]) < .7)));
});
