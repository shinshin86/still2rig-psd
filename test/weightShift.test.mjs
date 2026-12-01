import test from 'node:test';
import assert from 'node:assert/strict';
import { applyWeightShift, locateWeightShift } from '../webui/src/rig/weightShift.mjs';

const anchors = { face: { x0: 140, y0: 50, x1: 240, y1: 155, cy: 102 }, neckBottom: 170, neckPivot: { cx: 190 } };
const bounds = (bn, x, y, w, h) => ({ bn, x, y, w, h });
const shirt = bounds('topwear', 130, 153, 120, 152);
const skirt = bounds('skirt', 97, 285, 185, 148);
const legs = bounds('legs', 136, 354, 106, 225);
const shoes = bounds('footwear', 123, 554, 138, 30);
const locate = layers => locateWeightShift(layers, anchors, 380, 600);
const full = locate([shirt, skirt, legs, shoes]);
const moved = (support, weight, x, y) => {
  const v = Float32Array.of(x, y);
  applyWeightShift(v, support, weight);
  return Array.from(v);
};
const close = (a, b) => assert.ok(Math.abs(a - b) < .0001, `${a} != ${b}`);

test('both feet remain planted while the hips travel farther than the head', () => {
  assert(full.standing);
  for (const sign of [-1, 1]) {
    for (const x of [151, 226]) assert.deepEqual(moved(full, sign, x, 580), [x, 580]);
    const knee = moved(full, sign, 190, 465);
    const hip = moved(full, sign, 190, full.hipY);
    const head = moved(full, sign, 190, anchors.face.cy);
    assert.ok((hip[0] - 190) * sign > (knee[0] - 190) * sign);
    assert.ok((hip[0] - 190) * sign > (head[0] - 190) * sign && (head[0] - 190) * sign > 0);
    assert.ok(hip[1] >= full.hipY && hip[1] < full.hipY + 2);
  }
});

test('two points on the face stay the same distance apart for every intermediate pose', () => {
  const left = [160, 97], right = [220, 101];
  for (const weight of [-1, -.5, 0, .25, 1]) {
    const l = moved(full, weight, ...left), r = moved(full, weight, ...right);
    close(Math.hypot(r[0] - l[0], r[1] - l[1]), Math.hypot(right[0] - left[0], right[1] - left[1]));
    const overlap = Float32Array.from([...left, ...right, ...left]);
    applyWeightShift(overlap, full, weight);
    assert.deepEqual(Array.from(overlap.slice(4)), l);
  }
});

test('cropped clothing keeps its bottom edge and travels less than a standing figure', () => {
  const bust = locate([shirt, bounds('front hair', 90, 70, 210, 500), bounds('handwear', 80, 260, 220, 250)]);
  assert.equal(bust.standing, false);
  assert.ok(bust.travel < full.travel);
  assert.deepEqual(moved(bust, 1, 147, shirt.y + shirt.h), [147, shirt.y + shirt.h]);
  const hem = locate([shirt, bounds('bottomwear', 130, 292, 122, 15)]);
  assert.equal(hem.standing, false);
  const clipped = locate([shirt, bounds('bottomwear', 100, 290, 170, 310)]);
  assert.equal(clipped.standing, false);
  const narrow = locate([bounds('topwear', 0, 153, 250, 152)]);
  assert.ok(narrow.travel < bust.travel);
});

test('face-only drawings and negligible clothing have no inferred support', () => {
  assert.equal(locate([bounds('face', 140, 50, 100, 105), bounds('back hair', 80, 20, 230, 510)]), null);
  assert.equal(locate([bounds('topwear', 150, 168, 80, 11)]), null);
  assert.equal(locate([legs, skirt]).standing, true);
});

test('neutral, missing, and non-finite controls are exact no-ops and finite input is clamped', () => {
  const point = [185.5, 104.25];
  for (const val of [0, Infinity, NaN]) assert.deepEqual(moved(full, val, ...point), point);
  assert.deepEqual(moved(null, 1, ...point), point);
  assert.deepEqual(moved(full, 3, ...point), moved(full, 1, ...point));
  close(moved(full, -1, 190, full.hipY)[0] - 190, -(moved(full, 1, 190, full.hipY)[0] - 190));
});
