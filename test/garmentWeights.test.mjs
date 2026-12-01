import assert from 'node:assert/strict';
import test from 'node:test';
import { createGarmentWeightField } from '../webui/src/rig/garmentWeights.mjs';

const anchors = { face: { x0: 30, x1: 70, y0: 0, y1: 50 }, neckPivot: { cx: 50 }, neckBottom: 43 };
function garment(kind, painted, colorAt) {
  const width = 100, height = 100;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!painted(x, y)) continue;
      const i = (y * width + x) * 4;
      if (colorAt) data.set(colorAt(x, y), i);
      data[i + 3] = 255;
    }
  }
  return createGarmentWeightField(kind, { x: 0, y: 0, w: width, h: height, img: { width, height, data } },
    anchors, width, height);
}

test('a cropped torso holds the collar and bottom edge while visible short sleeve ends remain free', () => {
  const shirt = garment('shirt', (x, y) => y >= 36 && Math.abs(x - 50) < (y < 83 ? 10 + (y - 36) * .7 : 18));
  assert.equal(shirt.sample(50, 73), 0);
  assert.equal(shirt.sample(51, 37), 0);
  assert.ok(shirt.sample(24, 79) > .85);
  assert.equal(shirt.sample(20, 100), 0);
  assert.ok(shirt.sample(20, 98) < .2);
});

test('a broad cut through attached sleeves preserves the arm outline when a turn reverses', () => {
  // Both sleeve outlines run from the shoulders through the bottom of the
  // portrait. No separate arm drawing can maintain their shape.
  const shirt = garment('shirt', (x, y) => y >= 37 && Math.abs(x - 50) < Math.min(39, 12 + (y - 37) * .72));
  for (const direction of [-1, 1]) {
    const shiftedX = (x, y) => x + 12 * direction * shirt.sample(x, y);
    for (const side of [-1, 1]) {
      // Follow the outer contour through the middle of the visible arm, then
      // measure its width against the inner sleeve seam on the same row.
      for (const y of [56, 65, 73, 81, 91]) {
        const outer = 50 + side * (Math.min(39, 12 + (y - 37) * .72) - 2);
        const inner = outer - side * 10;
        assert.ok(Math.abs(shiftedX(outer, y) - outer) < .5);
        assert.ok(Math.abs(Math.abs(shiftedX(outer, y) - shiftedX(inner, y)) - 10) < .5);
      }
    }
  }
});

test('lettering painted toward one side of a shirt stays with the artwork', () => {
  const field = garment('shirt', (x, y) => x >= 8 && x <= 92 && y >= 33 && y <= 97,
    (x, y) => x >= 16 && x <= 31 && y >= 59 && y <= 77 && Math.floor(x / 2) % 2
      ? [198, 36, 64] : [238, 238, 238]);
  assert.ok(field.sample(23, 68) < .1);
  assert.ok(field.sample(77, 68) > .8);
});

test('each horizontal sleeve follows its own shoulder, including vertices just beyond the paint', () => {
  const field = garment('sleeve', (x, y) => ((x >= 8 && x <= 37) || (x >= 66 && x <= 93)) && y >= 50 && y <= 61);
  for (const [cuff, shoulder] of [[10, 35], [91, 68]]) {
    assert.ok(field.sample(cuff, 55) > .9);
    assert.ok(field.sample(shoulder, 55) < .01);
    assert.ok(Math.abs(field.sample(cuff, 55) - field.sample(cuff, 63)) < .01);
  }
});

test('visible broad hems can follow through, while trouser legs and a tiny cropped strip are restrained', () => {
  const full = garment('skirt', (x, y) => x > 20 && x < 80 && y > 40 && y < 89);
  const trousers = garment('skirt', (x, y) => x > 20 && x < 80 && y > 40 && y < 89 &&
    (y < 57 || x < 44 || x > 57));
  const cropped = garment('skirt', (x, y) => x > 20 && x < 80 && y > 89);
  assert.equal(full.sample(30, 45), 0);
  assert.ok(full.sample(30, 84) > .85);
  assert.ok(trousers.sample(30, 84) < full.sample(30, 84) / 3);
  assert.ok(cropped.sample(30, 97) < .1);
  assert.equal(garment('skirt', () => false).sample(50, 50), 0);
});
