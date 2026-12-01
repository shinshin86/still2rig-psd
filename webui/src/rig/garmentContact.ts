interface PaintedLayer {
  x: number; y: number; w: number; h: number;
  img: { width: number; height: number; data: Uint8ClampedArray };
}

// Brush the neutral silhouette into a small distance field. A cloth vertex
// near a separately painted arm or waist must preserve their overlap while
// the rest of the fabric is free to lag behind.
export function distanceToPaint(layer: PaintedLayer, padding: number) {
  const cell = Math.max(1, Math.max(layer.w, layer.h, padding) / 144);
  const x0 = layer.x - padding, y0 = layer.y - padding;
  const cols = Math.ceil((layer.w + 2 * padding) / cell) + 1;
  const rows = Math.ceil((layer.h + 2 * padding) / cell) + 1;
  const dist = new Float32Array(cols * rows).fill(Infinity);
  const { width, height, data } = layer.img;
  for (let y = 0; y < height; y++) {
    const row = Math.floor((padding + (y + .5) * layer.h / height) / cell) * cols;
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] >= 32) {
        dist[row + Math.floor((padding + (x + .5) * layer.w / width) / cell)] = 0;
      }
    }
  }
  // Two passes approximate the distance in cells to the nearest painted pixel.
  for (const dir of [1, -1]) {
    const start = dir === 1 ? 0 : dist.length - 1;
    for (let i = start; i >= 0 && i < dist.length; i += dir) {
      const x = i % cols, prev = i - dir * cols;
      const along = x - dir >= 0 && x - dir < cols;
      if (along) dist[i] = Math.min(dist[i], dist[i - dir] + 1);
      if (prev < 0 || prev >= dist.length) continue;
      dist[i] = Math.min(dist[i], dist[prev] + 1);
      if (x > 0) dist[i] = Math.min(dist[i], dist[prev - 1] + Math.SQRT2);
      if (x + 1 < cols) dist[i] = Math.min(dist[i], dist[prev + 1] + Math.SQRT2);
    }
  }
  return (x: number, y: number) => {
    const col = Math.floor((x - x0) / cell), row = Math.floor((y - y0) / cell);
    return col < 0 || row < 0 || col >= cols || row >= rows ? Infinity : dist[row * cols + col] * cell;
  };
}
