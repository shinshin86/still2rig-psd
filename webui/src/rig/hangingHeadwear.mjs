// Find suspended artwork on an isolated headwear layer. Work on a bounded
// occupancy grid so a full-canvas transparent layer costs little extra memory.
export function findHangingHeadwear(image, faceHeight) {
  const { width, height, data } = image;
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 256));
  const cols = Math.ceil(width / step), rows = Math.ceil(height / step);
  const occupied = new Uint8Array(cols * rows);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / step) * cols;
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] >= 48) occupied[row + Math.floor(x / step)] = 1;
    }
  }
  const queue = new Int32Array(occupied.length);
  const pendants = [];
  for (let seed = 0; seed < occupied.length; seed++) {
    if (!occupied[seed]) continue;
    let count = 1, left = cols, right = 0, top = rows, bottom = 0;
    occupied[seed] = 0;
    queue[0] = seed;
    for (let i = 0; i < count; i++) {
      const x = queue[i] % cols, y = Math.floor(queue[i] / cols);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let yy = Math.max(0, y - 1); yy <= Math.min(rows - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(cols - 1, x + 1); xx++) {
          const next = yy * cols + xx;
          if (occupied[next]) { occupied[next] = 0; queue[count++] = next; }
        }
      }
    }
    const h = bottom - top + 1, w = right - left + 1;
    if (h < 12 || h < 1.9 * w || h * step < faceHeight * .14 || count < h * 2) continue;
    const lo = new Int32Array(h).fill(cols), hi = new Int32Array(h).fill(-1);
    for (let i = 0; i < count; i++) {
      const x = queue[i] % cols, y = Math.floor(queue[i] / cols) - top;
      lo[y] = Math.min(lo[y], x); hi[y] = Math.max(hi[y], x);
    }
    const widths = Array.from(lo, (x, y) => hi[y] - x + 1);
    const bandMean = (row) => (widths[row - 1] + widths[row] + widths[row + 1]) / 3;
    let neck = Math.floor(h * .25);
    for (let y = neck + 1; y < h * .60; y++) {
      if (bandMean(y) < bandMean(neck)) neck = y;
    }
    const upper = Math.max(...widths.slice(0, neck));
    const tail = widths.slice(Math.floor(h * .65), Math.ceil(h * .90)).sort((a, b) => a - b);
    // A narrow link between a broad mount and a free end excludes rigid pins.
    if (Math.min(upper, tail[tail.length >> 1]) < bandMean(neck) * 1.35) continue;
    pendants.push({ left: left * step, right: Math.min(width, (right + 1) * step),
      top: top * step, bottom: Math.min(height, (bottom + 1) * step),
      pivotX: (lo[neck] + hi[neck] + 1) * step / 2, root: (neck + .5) / h });
  }
  return pendants;
}
