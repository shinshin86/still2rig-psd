import assert from 'node:assert/strict';
import test from 'node:test';
import { findHangingHeadwear } from '../webui/src/rig/hangingHeadwear.mjs';

test('isolated tassels keep their own pivots at different drawing resolutions', () => {
  for (const scale of [1, 4]) {
    const width = 128 * scale, height = 100 * scale;
    const image = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    function fill(x, y, w, h, alpha = 255) {
      for (let yy = y * scale; yy < (y + h) * scale; yy++) {
        for (let xx = x * scale; xx < (x + w) * scale; xx++) {
          image.data[(yy * width + xx) * 4 + 3] = alpha;
        }
      }
    }
    for (const [x, top] of [[14, 8], [90, 20]]) {
      fill(x, top, 14, 22);
      fill(x + 6, top + 22, 2, 5);
      fill(x + 3, top + 27, 9, 30);
    }
    fill(45, 25, 16, 12); // short hairpin
    fill(64, 10, 4, 64);  // straight pin without a flexible attachment
    fill(28, 25, 62, 2, 20); // translucent fringe must not join the pieces
    const shapes = findHangingHeadwear(image, 100 * scale).sort((a, b) => a.pivotX - b.pivotX);
    assert.equal(shapes.length, 2);
    for (const [i, shape] of shapes.entries()) {
      assert.ok(Math.abs(shape.pivotX / scale - [21, 97][i]) <= 1);
      assert.ok(shape.root > .36 && shape.root < .48);
    }
    assert.deepEqual(findHangingHeadwear(image, 800 * scale), []);
  }
});
