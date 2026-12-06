import test from 'node:test';
import assert from 'node:assert/strict';
import { measureBody, projectJoint, solveBodyPose, turnAllowance } from '../webui/src/rig/bodyGeometry.mjs';

import { advanceShoulders, shoulderWeights } from '../webui/src/rig/shoulderTurn.mjs';

function layer(bn, x, y, w, h, ink = () => true) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    if (ink(x + i, y + j)) data[4 * (j * w + i) + 3] = 255;
  }
  return { bn, x, y, w, h, img: { width: w, height: h, data } };
}
const anchors = { face: { x0: 10, x1: 90, y0: 10, y1: 110, cy: 60 },
  eyeL: { icx: 35, icy: 50 }, eyeR: { icx: 65, icy: 50 },
  mouth: { cy: 78 }, neckPivot: { cx: 50, cy: 115 } };
const face = layer('face', 10, 10, 80, 100, x => x < 80);
const neck = layer('neck', 42, 96, 16, 30);
const coat = layer('topwear', 25, 115, 60, 40);
const lips = layer('mouth_open', 45, 75, 10, 5);
const geometry = measureBody([face, neck, coat, lips], anchors);

test('diagonal turns preserve the angle between painted facial axes after roll', () => {
  for (const yaw of [-1, .5, 1]) for (const pitch of [-1, .6, 1]) {
    const pose = solveBodyPose(geometry, yaw, pitch, .7);
    const points = [[50, 50], [75, 50], [50, 80]].map(([x, y]) => {
      const result = new Float32Array(2);
      projectJoint(result, pose, x, y, 1, 0, 1);
      return result;
    });
    const [origin, right, lower] = points;
    const dot = (right[0] - origin[0]) * (lower[0] - origin[0]) +
      (right[1] - origin[1]) * (lower[1] - origin[1]);
    assert.ok(Math.abs(dot) < .001);
    assert.ok(Math.hypot(right[0] - origin[0], right[1] - origin[1]) >= .969 * 25);
  }
});

test('head travel fits the measured neck span in both directions', () => {
  const short = { ...geometry, jaw: { ...geometry.jaw, y: geometry.collar.y - 4 } };
  for (const sign of [-1, 1]) {
    const pose = solveBodyPose(short, sign, -sign, 0);
    const longer = solveBodyPose(geometry, sign, -sign, 0);
    assert.ok(sign * pose.advanceX > 0 && sign * pose.advanceY > 0);
    assert.ok(Math.abs(pose.advanceX) < 1 && Math.abs(pose.advanceY) < 1);
    assert.ok(Math.abs(pose.advanceX) < Math.abs(longer.advanceX));
    assert.ok(Math.abs(pose.advanceY) < Math.abs(longer.advanceY));
  }
});

test('measures painted cheek coverage and independent jaw and collar contacts', () => {
  assert.ok(geometry.jaw.y < geometry.collar.y);
  assert.equal(geometry.pivotY, geometry.collar.y);
  assert.ok(geometry.leftRange > geometry.rightRange);
  const hidden = measureBody([face], { ...anchors, eyeR: undefined });
  assert.equal(hidden.collar, null);
  assert.equal(hidden.jaw, null);
  assert.equal(hidden.pivotY, anchors.neckPivot.cy);
  assert.ok(hidden.leftRange < geometry.leftRange);
  assert.equal(measureBody([layer('face', 10, 10, 80, 100, () => false)], anchors), null);
});

test('neutral is exact and joint projection stays continuous and upright through diagonal reversals', () => {
  const project = (pose, x, y) => {
    const out = new Float32Array(2);
    projectJoint(out, pose, x, y, 1, 0, 1);
    return [...out];
  };
  assert.deepEqual(project(solveBodyPose(geometry, 0, 0, 0), 36, 55), [36, 55]);
  let previous;
  for (let i = -100; i <= 100; i++) {
    const angle = i / 100, pose = solveBodyPose(geometry, angle, -angle, angle);
    const l = project(pose, 35, 50), r = project(pose, 65, 50), mouth = project(pose, 50, 78);
    const det = (r[0] - l[0]) * (mouth[1] - l[1]) - (r[1] - l[1]) * (mouth[0] - l[0]);
    assert.ok(det > .9 * 30 * 28);
    if (previous) assert.ok(Math.hypot(mouth[0] - previous[0], mouth[1] - previous[1]) < .25);
    previous = mouth;
  }
});

test('directional travel reflects gained and lost coverage on painted crown contacts', () => {
  // A thin lock has backing to its left and immediately below it.
  const front = layer('front hair', 48, 20, 5, 6);
  const backing = layer('back hair', 35, 20, 18, 15);
  const { limits } = measureBody([face, front, backing], anchors);
  assert.equal(limits[4], 1);
  assert.equal(limits[2], 1);
  assert.ok(limits[0] < .75 && limits[6] < .85);
  assert.ok(limits[7] < 1);
  assert.deepEqual(measureBody([face, { ...front, synthetic: true }, backing], anchors).limits, Array(8).fill(1));
});

test('travel stays monotone through the soft limit and continuous across directional sectors', () => {
  const body = { ...geometry, limits: [.35, .65, 1, .8, .9, .6, .4, .25] };
  assert.equal(turnAllowance(body, .05, -.05), 1);
  assert.equal(turnAllowance(body, 0, -1), 1);
  for (let direction = 0; direction < 360; direction += 15) {
    const angle = direction * Math.PI / 180;
    let previous = 0;
    for (let n = 0; n <= 100; n++) {
      const x = Math.cos(angle) * n / 100, y = Math.sin(angle) * n / 100;
      const actual = Math.hypot(x, y) * turnAllowance(body, x, y);
      assert.ok(actual >= previous - 1e-12);
      previous = actual;
    }
  }
  for (let sector = 0; sector < 8; sector++) {
    const at = angle => turnAllowance(body, Math.cos(angle), Math.sin(angle));
    assert.ok(Math.abs(at(sector * Math.PI / 4 - 1e-6) - at(sector * Math.PI / 4 + 1e-6)) < 1e-5);
  }
});

test('painted shoulders require support on both sides and protect the outer sleeve and waist', () => {
  const leftOnly = layer('topwear', 0, 115, 57, 80);
  assert.equal(measureBody([face, neck, leftOnly], anchors).shoulders, null);
  const shirt = layer('topwear', -10, 115, 120, 100);
  const support = measureBody([face, neck, shirt], anchors).shoulders;
  assert.ok(support);
  const { x, y, left, right, length } = support;
  const center = shoulderWeights(support, x, y, false);
  assert.ok(center[0] > 0 && center[1] === 0);
  assert.deepEqual(shoulderWeights(support, x - left, y + 3, false), [0, -0]);
  assert.deepEqual(shoulderWeights(support, x + right, y + 3, false), [0, 0]);
  assert.deepEqual(shoulderWeights(support, x, y + length, false), [0, 0]);
  assert.deepEqual(shoulderWeights(support, x - left, y - 100, true), center);
});

test('shoulders settle across reversals, explicit body commands and different frame rates', () => {
  const simulate = (fps, yaw, body, authority) => {
    const state = { turn: 0, velocity: 0 };
    for (let i = 0; i < fps; i++) advanceShoulders(state, yaw, body, authority, 1 / fps);
    return state;
  };
  const turn = simulate(30, .9, 0, 0);
  assert.ok(turn.turn > .8 && simulate(30, .2, 0, 0).turn < .1);
  assert.ok(Math.abs(simulate(60, .9, 0, 0).turn - turn.turn) < 1e-8);
  assert.equal(simulate(30, .9, 0, 1).turn, 0);
  assert.ok(simulate(30, .9, -.5, 1).turn < -.49);
  advanceShoulders(turn, -.9, 0, 0, 1 / 60);
  assert.ok(turn.turn > .7 && turn.velocity < 0);
  for (let n = 0; n < 120; n++) advanceShoulders(turn, 0, 0, 0, 1 / 60);
  assert.ok(Math.abs(turn.turn) < 1e-8 && Math.abs(turn.velocity) < 1e-7);
});

test('wide roll rotates the painted head around the jaw while keeping the collar and body on their original path', () => {
  const wide = { ...geometry, width: 80, height: 100,
    jaw: { x: 49, y: 94, width: 28 }, collar: { x: 51, y: 115, width: 26 } };
  const point = (pose, x, y, weight, surface) => {
    const out = [0, 0];
    projectJoint(out, pose, x, y, weight, 0, surface);
    return out;
  };
  for (const sign of [-1, 1]) {
    const full = solveBodyPose(wide, 0, 0, sign);
    const base = { ...full, rollCosDelta: 0, rollSinDelta: 0 };
    assert.deepEqual(point(full, 49, 94, 1, 1), point(base, 49, 94, 1, 1));
    assert.deepEqual(point(full, 51, 115, .16, 1), point(base, 51, 115, .16, 1));
    assert.deepEqual(point(full, 30, 120, .16, 0), point(base, 30, 120, .16, 0));
    const [ax, ay] = point(full, 30, 55, 1, 1), [bx, by] = point(full, 70, 55, 1, 1);
    assert.ok(Math.abs(Math.hypot(bx - ax, by - ay) - 40) < 1e-8);
    assert.ok(Math.abs(Math.atan2(by - ay, bx - ax) - sign * .20) < 1e-8);
    assert.equal(solveBodyPose(wide, 0, 0, sign * .3).rollSinDelta, 0);
    assert.equal(solveBodyPose({ ...wide, collar: null }, 0, 0, sign).rollSinDelta, 0);
    assert.ok(Math.abs(solveBodyPose({ ...wide, jaw: { ...wide.jaw, width: 2 } }, 0, 0, sign).rollSinDelta) < .02);
  }
});

test('lively roll increases smoothly while retaining orthogonal axes and a shared jaw contact', () => {
  const body = { ...geometry, width: 80, height: 100,
    jaw: { x: 49, y: 94, width: 28 }, collar: { x: 51, y: 115, width: 26 } };
  const project = (pose, x, y) => {
    const result = [0, 0];
    projectJoint(result, pose, x, y, 1, 0, 1);
    return result;
  };
  const vector = (a, b) => [b[0] - a[0], b[1] - a[1]];
  for (const side of [-1, 1]) {
    for (const angle of [0, .3, .7, 1]) {
      assert.deepEqual(solveBodyPose(body, .5, -.6, side * angle, 0), solveBodyPose(body, .5, -.6, side * angle));
    }
    let previous = .20;
    for (const lively of [.25, .5, .75, 1]) {
      const pose = solveBodyPose(body, .5, -.6, side, lively);
      const a = project(pose, 40, 50);
      const x = vector(a, project(pose, 65, 50)), y = vector(a, project(pose, 40, 80));
      assert.ok(Math.abs(x[0] * y[0] + x[1] * y[1]) < 1e-8);
      const projectedTilt = Math.atan2(x[1], x[0]);
      assert.ok(Math.abs(pose.tilt - projectedTilt) < 1e-10);
      assert.equal(Math.sign(pose.tilt), side);
      assert.equal(Math.sign(y[0]), -side);
      const roll = Math.abs(pose.tilt);
      assert.ok(roll > previous && roll - previous < .04);
      previous = roll;
    }
    assert.ok(Math.abs(previous - .325) < 1e-10);
    const pose = solveBodyPose(body, 0, 0, side, 1);
    assert.deepEqual(project(pose, body.jaw.x, body.jaw.y),
      project({ ...pose, rollCosDelta: 0, rollSinDelta: 0 }, body.jaw.x, body.jaw.y));
    assert.notEqual(solveBodyPose(body, 0, 0, side * .3, 1).rollSinDelta, 0);
  }
});
