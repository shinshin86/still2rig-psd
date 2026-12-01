import assert from 'node:assert/strict';
import test from 'node:test';
import { armPose, findArmJoints } from '../webui/src/rig/armSpread.mjs';

const canvas = { w: 240, h: 240 };
const anchors = { face: { x0: 95, x1: 145, y0: 32, y1: 100 }, neckPivot: { cx: 120 }, neckBottom: 112 };
function layer(name, boxes) {
  const data = new Uint8ClampedArray(canvas.w * canvas.h * 4);
  for (const [left, top, right, bottom] of boxes) {
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) data[(canvas.w * y + x) * 4 + 3] = 255;
  }
  return { name, x: 0, y: 0, w: canvas.w, h: canvas.h, img: { width: canvas.w, height: canvas.h, data } };
}
const shirt = layer('topwear', [[76, 112, 164, 239]]);
const sleeves = layer('sleeve', [[66, 114, 80, 176], [160, 114, 174, 176]]);
const hands = layer('handwear', [[66, 173, 80, 220], [160, 173, 174, 220]]);
function moved(pose, x, y) {
  const output = new Float32Array(2);
  pose(x, y, output, 0);
  return [...output];
}

test('facing the viewer, each separated arm opens outward and keeps the shoulder seam fixed', () => {
  const joints = findArmJoints([shirt, sleeves, hands], anchors, canvas);
  const left = armPose(joints.left, 1), right = armPose(joints.right, 1);
  assert.deepEqual(moved(left, 163, 122), [163, 122]);
  assert.deepEqual(moved(right, 77, 122), [77, 122]);
  assert(moved(left, 168, 215)[0] > 173);
  assert(moved(right, 72, 215)[0] < 67);
  assert.equal(armPose(joints.right, 0), null);
  const cuff = moved(left, 166, 174), hand = moved(left, 170, 215);
  assert(Math.abs(Math.hypot(cuff[0] - hand[0], cuff[1] - hand[1]) - Math.hypot(4, 41)) < .001);
});

test('a painted-in shirt, an isolated glove, a disconnected hand or a sliver across the chest cannot drive an arm', () => {
  const rightOnly = layer('arm_r', [[65, 114, 80, 220], [161, 114, 163, 220]]);
  const joints = findArmJoints([shirt, rightOnly], anchors, canvas);
  assert(joints.right);
  assert.equal(joints.left, null);
  for (const parts of [
    [shirt],
    [shirt, hands],
    [shirt, sleeves, layer('handwear', [[65, 191, 79, 220], [160, 191, 174, 220]])],
    [shirt, layer('handwear', [[68, 114, 172, 220]])],
    [layer('topwear', [[60, 112, 180, 239]]), sleeves, hands],
    [shirt, layer('sleeve', [[24, 114, 40, 220]])],
  ]) assert.deepEqual(findArmJoints(parts, anchors, canvas), { left: null, right: null });
});

test('the cut end of a cropped sleeve stays on the image edge', () => {
  const full = layer('handwear', [[160, 114, 174, 240]]);
  const { left } = findArmJoints([shirt, full], anchors, canvas);
  const pose = armPose(left, 1);
  assert(moved(pose, 168, 240)[0] > 172);
  assert.equal(moved(pose, 168, 240)[1], 240);
});

test('a narrow underpainted seam stays closed until the sleeve separates naturally', () => {
  const cuff = layer('sleeve', [[160, 114, 175, 238]]);
  const withSeam = bottom => layer('topwear', [[76, 112, 156, 239], [156, 114, 162, bottom]]);
  const partial = findArmJoints([withSeam(185), cuff], anchors, canvas);
  const pose = armPose(partial.left, 1);
  assert.deepEqual(moved(pose, 161, 183), [161, 183]);
  assert(moved(pose, 168, 234)[0] > 172);
  assert.equal(findArmJoints([withSeam(238), cuff], anchors, canvas).left, null);
});
