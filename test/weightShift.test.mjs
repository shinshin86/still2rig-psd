import test from 'node:test';
import assert from 'node:assert/strict';
import { applyWeightShift, groundStandingLegs, locateWeightShift } from '../webui/src/rig/weightShift.mjs';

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

function paintedLower(name, spans, gapRows = Infinity) {
  const w = 136, h = 194;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y < h - gapRows || spans.some(([lo, hi]) => x >= lo && x < hi)) data[4 * (y * w + x) + 3] = 255;
    }
  }
  return { ...bounds(name, 122, 391, w, h), img: { width: w, height: h, data } };
}

const paired = paintedLower('bottomwear', [[18, 54], [82, 118]]);
const supported = locate([shirt, skirt, paired]);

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

test('stance needs two visible feet with continuing shins or a separate footwear layer', () => {
  assert.deepEqual(supported.stance, { left: 158, right: 222, groundedClothingY: 536.7 });
  assert.deepEqual(locate([shirt, paintedLower('shoes', [[18, 54]]), paintedLower('shoes', [[82, 118]])]).stance,
    { left: 158, right: 222, groundedClothingY: null });
  assert.equal(locate([shirt, { ...paired, y: 406 }]).stance, null); // touches the crop
  assert.equal(locate([shirt, paintedLower('legs', [[18, 54]])]).stance, null); // one foot
  assert.equal(locate([shirt, paintedLower('bottomwear', [[18, 54], [82, 118]], 19)]).stance, null);
  assert.equal(locate([shirt, { ...paired, bn: 'skirt' }]).stance, null);
  assert.equal(full.stance, null); // only bounding boxes
});

test('a weight transfer straightens the loaded leg and lets the other knee come inward', () => {
  const { left, right } = supported.stance;
  const kneeY = (supported.hipY + supported.supportY) * .5;
  for (const weight of [.25, .5, 1]) {
    const freeKnee = moved(supported, weight, left, kneeY)[0] - left;
    const bearingKnee = moved(supported, weight, right, kneeY)[0] - right;
    assert.ok(freeKnee > bearingKnee && bearingKnee > 0 && freeKnee < supported.travel * 1.2);
    close(moved(supported, -weight, right, kneeY)[0] - right, -freeKnee);
    assert.ok(moved(supported, weight, left, supported.hipY)[1] > moved(supported, weight, right, supported.hipY)[1]);
    close(moved(supported, -weight, right, supported.hipY)[1], moved(supported, weight, left, supported.hipY)[1]);
  }
  assert.deepEqual(moved(supported, 0, left, kneeY), [left, Math.fround(kneeY)]);
});

test('camera rotation and breath taper down each shin and leave both soles pinned', () => {
  const base = Float32Array.from([130, 284, 158, 445, 158, 570, 222, 580]);
  const cameraPose = base.map((v, i) => v + (i % 2 ? -4 : 9));
  const grounded = cameraPose.slice();
  groundStandingLegs(grounded, base, supported, paired);
  assert.deepEqual(grounded.slice(0, 2), cameraPose.slice(0, 2));
  assert.ok(grounded[2] > base[2] && grounded[2] < cameraPose[2]);
  assert.deepEqual(grounded.slice(4), base.slice(4));
  for (const amount of [-1, 0, 1]) {
    const shifted = grounded.slice();
    applyWeightShift(shifted, supported, amount);
    assert.deepEqual(shifted.slice(4), base.slice(4));
  }
  const dress = paintedLower('bottomwear', [[18, 118]]);
  const withDress = locate([shirt, dress, { ...paired, bn: 'shoes' }]);
  assert.equal(withDress.stance.groundedClothingY, null);
  for (const [support, layer] of [[supported, skirt], [supported, { ...skirt, bn: 'bottomwear' }],
    [withDress, dress], [locate([shirt]), paired]]) {
    const output = cameraPose.slice();
    groundStandingLegs(output, base, support, layer);
    assert.deepEqual(output, cameraPose);
  }
});
