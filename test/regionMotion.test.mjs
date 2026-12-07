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

test('a flexible chain bends progressively while a stiff chain keeps its single rotation', () => {
  const chain = { layer: 'headwear', material: 'chain', pivot: [52, 20], tip: [52, 76],
    outline: [[4, 4], [96, 4], [96, 96], [4, 96]], feather: 4 };
  function run(stiff, chainFlex) {
    const surface = createRegionSurface([{ ...chain, stiff }], base, 1, 1);
    const index = y => surface.base.findIndex((x, i) => i % 2 === 0 && x === 52 && surface.base[i+1] === y);
    const [pin, mid, tip] = [20, 48, 76].map(index);
    assert.ok(pin >= 0 && mid >= 0 && tip >= 0);
    const tilt = .18, sin = Math.sin(tilt), cos = Math.cos(tilt);
    let bend = 0;
    for (let frame = 0; frame < 900; frame++) {
      const shift = frame > 24 ? 20 : frame * 20 / 24;
      const pose = base.map((value, i) => i % 2 ? base[i-1] * sin + value * cos : value * cos - base[i+1] * sin + shift);
      projectRegionSurface(surface, frame > 0 ? pose : base);
      const [px, py] = surface.cur.slice(pin, pin + 2);
      moveRegions(surface, 1/60, 1, 1, 1, .5, 1, 0, 0, { chainFlex });
      assert.equal(surface.cur[pin], px);
      assert.equal(surface.cur[pin + 1], py);
      const angle = i => Math.atan2(surface.cur[i] - px, surface.cur[i+1] - py);
      bend = Math.max(bend, Math.abs(angle(tip) - angle(mid)));
    }
    return { bend, rest: [...surface.cur.slice(tip, tip + 2)] };
  }
  const standard = run(false, 0), flexible = run(false, 1), stiff = run(true, 1);
  assert.ok(flexible.bend > .002);
  assert.ok(standard.bend < 1e-5 && stiff.bend < 1e-5);
  assert.deepEqual(flexible.rest, standard.rest);
  assert.deepEqual(stiff, run(true, 0));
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

const fineRegion = { layer: 'headwear', material: 'tuft', pivot: [50, 50], tip: [50, 74],
  outline: [[4, 4], [96, 4], [96, 96], [4, 96]], feather: 4 };
const createFineSurface = (...regions) => createRegionSurface(regions, base, 1, 1);
const isolatedPaint = { width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4) };
for (let y = 27; y <= 73; y++) for (let x = 27; x <= 73; x++) isolatedPaint.data[(100 * y + x) * 4 + 3] = 255;
const createIsolatedSurface = region => createRegionSurface([region], base, 1, 1, isolatedPaint);

function vertex(mesh, x, y) {
  const i = mesh.base.findIndex((v, n) => n % 2 === 0 && Math.abs(v - x) < .001 && Math.abs(mesh.base[n + 1] - y) < .001);
  assert.ok(i >= 0, `mesh vertex at ${x},${y}`);
  return i;
}

function distance(mesh, a, b) {
  return Math.hypot(mesh.cur[b] - mesh.cur[a], mesh.cur[b + 1] - mesh.cur[a + 1]);
}

function frame(mesh, dt, options, coarse = base, strength = 1) {
  projectRegionSurface(mesh, coarse);
  moveRegions(mesh, dt, strength, 1, 1, .5, 1, 0, 0, options);
}

function near(actual, expected, tolerance = .002) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} within ${tolerance} of ${expected}`);
}

function translated(x, y) {
  return base.map((value, i) => value + (i % 2 ? y : x));
}

test('a motion-driven tuft rotates a loop radially, including the side behind its pivot', () => {
  const mesh = createIsolatedSurface({ ...fineRegion, physics: { bounce: 0 } });
  const indices = [[70, 50], [50, 70], [30, 50], [50, 30]].map(p => vertex(mesh, ...p));
  frame(mesh, 1 / 60);
  frame(mesh, 1 / 60, undefined, translated(5, 0));
  assert.ok(Math.abs(mesh.cur[indices[3]] - 55) > .5);
  for (let i = 0; i < indices.length; i++) {
    near(distance(mesh, indices[i], indices[(i + 1) % 4]), Math.hypot(20, 20));
  }
});

test('vertical motion stretches a tuft along its axis, narrows it across the axis and then settles', () => {
  function bounceAt(fps, bounce) {
    const mesh = createFineSurface({ ...fineRegion, physics: { bounce } });
    const pivot = vertex(mesh, 50, 50), along = vertex(mesh, 50, 70), across = vertex(mesh, 70, 50);
    const sizes = [];
    for (let i = 0; i <= fps * 3; i++) {
      const time = i / fps;
      const y = 6 * (1 - Math.cos(Math.PI * Math.min(1, time / .5)));
      frame(mesh, 1 / fps, undefined, translated(0, y));
      if (i % (fps / 30) === 0) sizes.push([distance(mesh, pivot, along), distance(mesh, pivot, across)]);
    }
    return sizes;
  }
  const at30 = bounceAt(30, 1), at60 = bounceAt(60, 1), at120 = bounceAt(120, 1);
  assert.ok(at60.some(([a, b]) => a > 20.2 && b < 19.9));
  assert.ok(at60.some(([a, b]) => a < 19.8 && b > 20.1));
  for (const [i, [a, b]] of at60.entries()) {
    near(a - 20, 2 * (20 - b));
    near(a, at30[i][0], .19);
    near(a, at120[i][0], .14);
  }
  at60.at(-1).forEach(size => near(size, 20));
  bounceAt(60, 0).flat().forEach(size => near(size, 20));
});

test('filtered ribbon bounce follows a smooth lift under irregular frame intervals', () => {
  const ribbon = { ...fineRegion, id: 'ribbon', material: 'ribbon' };
  function bounce(intervals) {
    const mesh = createFineSurface(ribbon);
    const binding = mesh.regions[0];
    frame(mesh, 1 / 60);
    const samples = [[0, 0]];
    for (let i = 0, time = 0; time < 3; i++) {
      const dt = intervals[i % intervals.length];
      time += dt;
      const lift = 9 * (1 - Math.cos(Math.min(1, time / 1.5) * 2 * Math.PI));
      // Exercise sub-pixel fluctuations as well as the uneven browser clock.
      frame(mesh, dt, undefined, translated(0, lift + (i % 2 ? .002 : -.002)));
      samples.push([time, binding.state.motion.bounce.position]);
    }
    const cloned = createFineSurface(ribbon);
    cloned.regions[0].state = structuredClone(binding.state);
    frame(mesh, .021, undefined, translated(0, .002));
    frame(cloned, .021, undefined, translated(0, .002));
    assert.deepEqual(cloned.cur, mesh.cur);
    frame(mesh, .013, undefined, translated(0, 100));
    assert.deepEqual(binding.state.motion.bounce, { position: 0, velocity: 0 });
    assert.equal(binding.state.motion.lastAcceleration, 0);
    return samples;
  }
  const steady = bounce([1 / 60]);
  const uneven = bounce([.010, .024, .013, .021]);
  const peak = Math.max(...steady.map(([, y]) => Math.abs(y)));
  assert.ok(peak > .015);
  let index = 1;
  for (const [time, y] of uneven.slice(1).filter(([t]) => t < 3)) {
    while (steady[index][0] < time) index++;
    const [t0, y0] = steady[index - 1], [t1, y1] = steady[index];
    const expected = y0 + (y1 - y0) * (time - t0) / (t1 - t0);
    assert.ok(Math.abs(y - expected) < .06 * peak);
  }
  const tail = uneven.filter(([t]) => t > 2.7);
  assert.ok(tail.every(([, y]) => Math.abs(y) < .05 * peak));
});

test('short bow loops and ribbons settle after a single head turn across frame rates', () => {
  const ribbon = { ...fineRegion, material: 'ribbon', id: 'ribbon' };
  const loop = { kind: 'loop', tip: [64, 52], outline: [[48, 41], [73, 41], [73, 63], [48, 63]], feather: 4 };
  const panels = [{ ...ribbon, bows: [{ knot: [50, 50], radius: 4, pieces: [loop] }] }];
  function swing(fps) {
    const mesh = createRegionSurface(panels, base, 1, 1, undefined, 800);
    const bindings = mesh.regions;
    assert.equal(bindings[0].rate, .62);
    assert.equal(bindings[1].rate, 1.05);
    const samples = [];
    frame(mesh, 1 / fps);
    for (let n = 1; n <= 3 * fps; n++) {
      const t = n / fps;
      const u = Math.min(1, t / .4);
      frame(mesh, 1 / fps, undefined, translated(8 * Math.sin(Math.PI * u) ** 2, 0));
      if (n % (fps / 30) === 0) samples.push(bindings.map(b => b.state.spring.cloth.position - b.state.lastDrive));
    }
    return samples;
  }
  const at30 = swing(30), at60 = swing(60), at120 = swing(120);
  for (let part = 0; part < 2; part++) {
    const peak = Math.max(...at60.map(row => Math.abs(row[part])));
    assert.ok(peak > .10);
    const visible = at60.slice(12).map(row => row[part]).filter(value => Math.abs(value) > .05 * peak);
    assert.ok(visible.slice(1).filter((value, i) => value * visible[i] < 0).length <= 2);
    assert.ok(Math.abs(at60.at(-1)[part]) < .002);
    for (let i = 0; i < at30.length; i++) {
      near(at30[i][part], at60[i][part], .08 * peak);
      near(at60[i][part], at120[i][part], .04 * peak);
    }
  }
});

test('a rigid pin rotates and bobs without changing distances between interior points', () => {
  const mesh = createFineSurface({ ...fineRegion, material: 'rigid', id: 'pin' });
  const pivot = vertex(mesh, 50, 50), tip = vertex(mesh, 50, 70), side = vertex(mesh, 70, 50);
  frame(mesh, 1 / 60);
  let bob = 0, rotation = 0;
  for (let i = 0; i < 180; i++) {
    const lift = Math.min(i / 20, 1) * 8;
    frame(mesh, 1 / 60, i === 1 ? { impulses: new Map([['pin', 2]]) } : undefined, translated(0, lift));
    bob = Math.max(bob, Math.abs(mesh.cur[pivot + 1] - 50 - lift));
    rotation = Math.max(rotation, Math.abs(mesh.cur[tip] - 50));
    near(distance(mesh, pivot, tip), 20);
    near(distance(mesh, tip, side), Math.hypot(20, 20));
  }
  assert.ok(bob > .1 && rotation > .5);
  near(mesh.cur[pivot + 1], 58);
  near(mesh.cur[tip], 50);
});

test('a stiff chain swings around its pivot as one pendulum', () => {
  const chain = { ...fineRegion, material: 'chain', stiff: true, id: 'pendant' };
  const mesh = createFineSurface(chain);
  const center = vertex(mesh, 50, 50), above = vertex(mesh, 50, 40), below = vertex(mesh, 50, 70);
  frame(mesh, 1 / 60);
  frame(mesh, 1 / 10, { impulses: new Map([['pendant', 2]]) });
  near(mesh.cur[center], 50);
  near(mesh.cur[center + 1], 50);
  assert.ok(Math.abs(mesh.cur[below] - 50) > 1);
  near(mesh.cur[below] - 50, -2 * (mesh.cur[above] - 50));
  near(distance(mesh, above, below), 30);
});

test('plate, stand and hang attachments use the same current host anchor with different local frames', () => {
  const angle = .35, cos = Math.cos(angle), sin = Math.sin(angle);
  const hostBase = new Float32Array([20, 10, 80, 10, 20, 70, 80, 70]);
  const a = [80, 70];
  const transform = (x, y) => [cos * .55 * x - sin * 1.30 * y + 12, sin * .55 * x + cos * 1.30 * y - 7];
  const host = { base: hostBase, cur: new Float32Array(8), nx: 1, ny: 1 };
  for (let i = 0; i < hostBase.length; i += 2) host.cur.set(transform(hostBase[i], hostBase[i + 1]), i);
  const [px, py] = transform(...a);
  const hostMeshes = new Map([['front hair', host]]);
  for (const mode of ['plate', 'stand', 'hang']) {
    const mesh = createFineSurface({ ...fineRegion, material: 'rigid',
      attachment: { mode, followLayer: 'front hair', anchor: a } });
    const c = vertex(mesh, 80, 70), top = vertex(mesh, 80, 50), edge = vertex(mesh, 4, 50);
    frame(mesh, 1 / 60, { hostMeshes }, base, 0);
    near(mesh.cur[c], px);
    near(mesh.cur[c + 1], py);
    const scale = mode === 'plate' ? 1.30 : 1;
    near(mesh.cur[top], px + (mode === 'hang' ? 0 : 20 * sin * scale));
    near(mesh.cur[top + 1], py - 20 * (mode === 'hang' ? 1 : cos) * scale);
    near(mesh.cur[edge], 4);
    for (let i = 0; i < host.cur.length; i += 2) host.cur[i] += 5;
    frame(mesh, 1 / 60, { hostMeshes }, base, 0);
    near(mesh.cur[c], px + 5);
    for (let i = 0; i < host.cur.length; i += 2) host.cur[i] -= 5;
    frame(mesh, 1 / 60, undefined, translated(3, -2), 0);
    near(mesh.cur[c], 83);
    near(mesh.cur[top + 1], 48);
  }
});

test('a plate inherits affine shear from its own layer and feathers into adjoining paint', () => {
  const mesh = createFineSurface({ ...fineRegion, attachment: { mode: 'plate' } });
  const skewed = base.map((value, i) => i % 2 ? value : value + .25 * base[i + 1]);
  frame(mesh, 1 / 60, undefined, skewed, 0);
  mesh.cur.forEach((value, i) => near(value, mesh.reference[i]));
  const hostMeshes = new Map([['front hair', { base, cur: translated(8, 0), nx: 1, ny: 1 }]]);
  const attached = createFineSurface({ ...fineRegion, attachment: { mode: 'plate', followLayer: 'front hair' } });
  frame(attached, 1 / 60, { hostMeshes }, base, 0);
  near(attached.cur[vertex(attached, 4, 50)], 4);
  near(attached.cur[vertex(attached, 6, 50)], 10);
  near(attached.cur[vertex(attached, 8, 50)], 16);
});

test('a mapped expression eases to its angle and returns to rest on neutral or an unmapped expression', () => {
  for (const gain of [0, 1]) {
    const mesh = createIsolatedSurface({ ...fineRegion, id: 'tuft', expressionAngles: { joy: .36, neutral: .7 }, physics: { gain } });
    const i = vertex(mesh, 50, 70);
    frame(mesh, 1 / 60, { activeExpression: 'neutral' });
    near(mesh.cur[i], 50);
    frame(mesh, 1 / 60, { activeExpression: 'joy' });
    assert.ok(mesh.cur[i] < 50 && mesh.cur[i] > 49.5);
    for (let n = 0; n < 360; n++) frame(mesh, 1 / 60, { activeExpression: 'joy' });
    near(Math.atan2(50 - mesh.cur[i], mesh.cur[i + 1] - 50), .36, 1e-5);
    frame(mesh, 1 / 60, { activeExpression: 'sad' });
    assert.ok(mesh.cur[i] < 45);
    for (let n = 0; n < 180; n++) frame(mesh, 1 / 60, { activeExpression: 'neutral' });
    near(mesh.cur[i], 50);
    frame(mesh, 1 / 10, { impulses: new Map([['tuft', 2]]) });
    assert.ok(mesh.cur[i] < 48);
  }
});

test('a leaning tuft droops a little unless its gravity is turned off', () => {
  const angle = .38, cos = Math.cos(angle), sin = Math.sin(angle);
  const tilted = base.map((value, i) => i % 2 ? 50 + (base[i - 1] - 50) * sin + (value - 50) * cos
    : 50 + (value - 50) * cos - (base[i + 1] - 50) * sin);
  const displacements = [undefined, 0, 2].map(gravity => {
    const tuft = createIsolatedSurface({ ...fineRegion, physics: { gravity } });
    const i = vertex(tuft, 50, 70);
    for (let n = 0; n < 120; n++) frame(tuft, 1 / 60, undefined, tilted);
    return tuft.cur[i] - tuft.reference[i];
  });
  assert.ok(displacements[0] > .8 && displacements[0] < 1.3);
  near(displacements[1], 0);
  assert.ok(displacements[2] > 1.8 * displacements[0]);
});

test('seeded idle pulses preserve their timing across frame rates, pauses and cloned animation state', () => {
  const twitch = { ...fineRegion, id: 'ear', idleTwitch: { minInterval: .5, maxInterval: .8, impulse: -2, count: 2, gap: .13 } };
  function simulate(fps) {
    const mesh = createIsolatedSurface(twitch);
    const paused = createIsolatedSurface(twitch);
    const i = vertex(mesh, 50, 70);
    const angles = [];
    for (let n = 0; n < fps * 2; n++) {
      frame(mesh, 1 / fps, { idleActive: false });
      near(mesh.cur[i], 50);
    }
    for (let n = 1; n <= fps * 2; n++) {
      frame(mesh, 1 / fps, { idleActive: true });
      if (n === fps) paused.regions[0].state = structuredClone(mesh.regions[0].state);
      if (n > fps) {
        frame(paused, 1 / fps, { idleActive: true });
        assert.deepEqual(paused.cur, mesh.cur);
      }
      if (n % (fps / 30) === 0) angles.push(mesh.cur[i]);
    }
    return angles;
  }
  const at30 = simulate(30), at60 = simulate(60), at120 = simulate(120);
  assert.ok(at60.slice(0, 14).every(x => Math.abs(x - 50) < .002));
  assert.ok(at60.some(x => x > 53));
  for (const [i, x] of at30.entries()) {
    near(x, at60[i]);
    near(x, at120[i]);
  }
});

test('programmatic impulses move only the requested region and settle when the kick is consumed', () => {
  const left = { ...fineRegion, id: 'left', pivot: [25, 50], tip: [25, 74],
    outline: [[4, 4], [48, 4], [48, 96], [4, 96]] };
  const right = { ...fineRegion, id: 'right', pivot: [75, 50], tip: [75, 74],
    outline: [[52, 4], [96, 4], [96, 96], [52, 96]] };
  const mesh = createFineSurface(left, right);
  const a = vertex(mesh, 24, 70), b = vertex(mesh, 76, 70);
  frame(mesh, 1 / 60, { impulses: new Map([['missing', 1], ['right', NaN]]) });
  assert.deepEqual(mesh.cur, mesh.reference);
  frame(mesh, 1 / 10, { impulses: new Map([['left', 10]]) });
  assert.ok(mesh.cur[a] < 23.5, `target vertex moved to ${mesh.cur[a]}`);
  const clamped = createFineSurface(left, right);
  frame(clamped, 1 / 60);
  frame(clamped, 1 / 10, { impulses: new Map([['left', 2]]) });
  assert.deepEqual(mesh.cur, clamped.cur);
  near(mesh.cur[b], 76);
  for (let n = 0; n < 180; n++) frame(mesh, 1 / 60);
  near(mesh.cur[a], 24);
});
