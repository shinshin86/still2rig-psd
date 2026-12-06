import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const entry = fileURLToPath(new URL('../webui/src/rig/hairFollowThrough.ts', import.meta.url));
const [bundle] = await build({ configFile: false, logLevel: 'silent', build: { write: false, lib: { entry, formats: ['es'] } } });
const { createHairFollower, advanceHairFollower, advanceTrailingHairFollower, hairGravityPull, sampleHairSCurve, saturateHairTip } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

test('hair reach expands the free-end saturation without an offset at rest', () => {
  function sample(length, reach, wind) {
    const follower = createHairFollower();
    for (let frame = 0; frame < 120; frame++) {
      advanceHairFollower(follower, 25, wind, length, 100, .58, .25, .5, 1 / 60, reach);
    }
    return follower;
  }
  for (const length of [20, 60, 200]) {
    const standard = sample(length, undefined, 1200), explicit = sample(length, 1, 1200);
    assert.deepEqual(standard, explicit);
    const wide = sample(length, 2, 1200);
    const bound = Math.min(length * .18, 10);
    assert.equal(standard.offset, bound);
    assert.equal(wide.offset, 2 * bound);
    assert.equal(wide.position, standard.position);
    assert.equal(sample(length, 2, 0).offset, 0);
  }
});

test('pendulum equilibrium moves the free end toward vertical at both signs of tilt', () => {
  const length = 80, freeLength = length * .68;
  for (const tilt of [-.29, .29]) {
    const root = 25;
    const follower = createHairFollower();
    const gravity = hairGravityPull(tilt, length, .54);
    assert.equal(Math.sign(gravity), Math.sign(tilt));
    advanceHairFollower(follower, root, gravity, length, 120, .58, .25, .5, 1 / 60, 1.55);
    assert.ok(Math.abs(follower.offset) < Math.abs(gravity) / 20);
    for (let frame = 0; frame < 180; frame++) {
      advanceHairFollower(follower, root, gravity, length, 120, .58, .25, .5, 1 / 60, 1.55);
    }
    assert.ok(Math.abs(follower.position - root - gravity) < 1e-8);
    const tip = saturateHairTip(1.25 * follower.offset, freeLength);
    const slope = 2 * tip / freeLength;
    const heightRatio = .5 * (Math.sqrt(1 - slope * slope) + Math.asin(slope) / slope);
    const rigidX = -length * Math.sin(tilt);
    const hangingX = -(.32 * length + freeLength * heightRatio) * Math.sin(tilt) + tip * Math.cos(tilt);
    assert.ok(Math.abs(hangingX) < Math.abs(rigidX) * .6);
  }
});

test('lively tip saturation keeps gaining travel smoothly at the old clipping point', () => {
  const length = 100;
  const before = saturateHairTip(47.99, length);
  const at = saturateHairTip(48, length);
  const after = saturateHairTip(48.01, length);
  assert.ok(before < at && at < after);
  assert.ok(Math.abs(after - 2 * at + before) < .00001);
  assert.equal(saturateHairTip(-48, length), -at);
  assert.ok(saturateHairTip(200, length) < .45 * length);
});

test('hair waves pin the root, preserve the resting arc and change curvature on reversal', () => {
  const length = 100, mid = 17, tip = -9;
  assert.deepEqual(sampleHairSCurve(0, mid, tip, length), { travel: 0, heightDrop: 0 });
  assert.ok(Math.abs(sampleHairSCurve(1e-7, mid, tip, length).travel / 1e-7) < 1e-5);
  assert.equal(sampleHairSCurve(1, mid, tip, length).travel, tip);
  assert.equal(sampleHairSCurve(1, .2, -.1, length).travel, -.1);
  for (const free of [.25, .5, .7, 1]) {
    const slope = 2 * free * mid / length;
    const ratio = .5 * (Math.sqrt(1 - slope * slope) + Math.asin(slope) / slope);
    assert.deepEqual(sampleHairSCurve(free, mid, mid, length), { travel: mid * free * free, heightDrop: length * free * (1 - ratio) });
  }
  const travel = free => sampleHairSCurve(free, mid, tip, length).travel;
  const curvature = free => travel(free - .01) - 2 * travel(free) + travel(free + .01);
  assert.ok(travel(.4) > 0 && travel(.9) < 0);
  assert.ok(curvature(.1) > 0 && curvature(.6) < 0);
});

test('the tip trails its midsection on reversal and settles to the same offset', () => {
  const mid = createHairFollower(), tip = createHairFollower();
  const step = drive => {
    advanceHairFollower(mid, 8, drive, 80, 120, .58, .25, .5, 1 / 120, 1.55);
    advanceTrailingHairFollower(tip, mid.offset, 80, 120, .58, .25, .5, 1 / 120);
  };
  for (let i = 0; i < 900; i++) step(12);
  assert.equal(tip.offset, mid.offset);
  let opposing = 0;
  for (let i = 0; i < 120; i++) {
    step(-12);
    if (mid.offset < -1 && tip.offset > 1) opposing++;
  }
  assert.ok(opposing > 4);
  for (let i = 0; i < 900; i++) step(-12);
  assert.equal(tip.offset, mid.offset);
});
