import test from 'node:test';
import assert from 'node:assert/strict';
import { measureBody, projectJoint, solveBodyPose } from '../webui/src/rig/bodyGeometry.mjs';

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
