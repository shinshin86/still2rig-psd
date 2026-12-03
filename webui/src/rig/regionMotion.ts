import type { CanvasPoint, MotionRegion } from '../../../src/motionRegions.mjs';
import { createDetailState, sampleDetailMotion } from './detailMotion';

function smooth(n: number) {
  const u = Math.max(0, Math.min(1, n));
  return u * u * (3 - 2 * u);
}

function edgeWeight([x, y]: CanvasPoint, region: MotionRegion) {
  let inside = false, nearest = Infinity;
  const points = region.outline;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[j], [bx, by] = points[i];
    const dx = bx - ax, dy = by - ay;
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * dx / dy) inside = !inside;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return inside ? smooth(nearest / region.feather) : 0;
}

// Sample attachment points from the same triangles that carry the painted surface.
function triangle(base: Float32Array, nx: number, ny: number, x: number, y: number) {
  const u = Math.min(nx, Math.max(0, nx * (x - base[0]) / (base[base.length - 2] - base[0])));
  const v = Math.min(ny, Math.max(0, ny * (y - base[1]) / (base[base.length - 1] - base[1])));
  const col = Math.min(nx - 1, Math.floor(u)), row = Math.min(ny - 1, Math.floor(v));
  const fx = u - col, fy = v - row;
  const a = row * (nx + 1) + col, b = a + 1, c = a + nx + 1;
  return fx + fy <= 1 ? [2 * a, 2 * b, 2 * c, 1 - fx - fy, fx, fy]
    : [2 * (c + 1), 2 * b, 2 * c, fx + fy - 1, 1 - fy, 1 - fx];
}
function sample(points: Float32Array, t: number[], axis: number) {
  return points[t[0] + axis] * t[3] + points[t[1] + axis] * t[4] + points[t[2] + axis] * t[5];
}

function bindRegions(regions: MotionRegion[], base: Float32Array, nx: number, ny: number) {
  const bindings = regions.map(region => {
    const [x, y] = region.pivot;
    const dx = region.tip[0] - x, dy = region.tip[1] - y;
    const length = Math.hypot(dx, dy);
    const xs = region.outline.map(p => p[0]), ys = region.outline.map(p => p[1]);
    const bounds = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    return { region, length, dx, dy, bounds, pivot: triangle(base, nx, ny, x, y), tip: triangle(base, nx, ny, ...region.tip),
      vertices: [] as { index: number; weight: number; along: number }[],
      state: { spring: createDetailState(), lastDrive: 0 }, rootX: x, rootY: y, axisX: dx, axisY: dy, tilt: 0 };
  });
  for (let i = 0; i < base.length; i += 2) {
    let chosen;
    let best = 0, along = 0;
    const x = base[i], y = base[i + 1];
    for (const b of bindings) {
      const { left, right, top, bottom } = b.bounds;
      if (x < left || x > right || y < top || y > bottom) continue;
      const u = ((x - b.region.pivot[0]) * b.dx + (y - b.region.pivot[1]) * b.dy) / (b.length * b.length);
      if (u <= 0) continue;
      const weight = edgeWeight([x, y], b.region) * smooth(u * 7);
      if (weight > best) {
        chosen = b;
        best = weight;
        along = Math.min(1, u);
      }
    }
    chosen?.vertices.push({ index: i, weight: best, along });
  }
  return bindings;
}
export type RegionBindings = ReturnType<typeof bindRegions>;

// Subdivide each existing triangle along its own edges. The painted surface
// outside the outlined regions then follows exactly the original coarse mesh.
export function createRegionSurface(regions: MotionRegion[], coarse: Float32Array, nx: number, ny: number) {
  const width = coarse[coarse.length - 2] - coarse[0];
  const height = coarse[coarse.length - 1] - coarse[1];
  const spacing = Math.min(...regions.map(region => region.feather / 2));
  const subdivisions = Math.max(1, Math.min(Math.floor(180 / Math.max(nx, ny)),
    Math.ceil(Math.max(width / nx, height / ny) / spacing)));
  const cols = nx * subdivisions, rows = ny * subdivisions;
  const count = (cols + 1) * (rows + 1);
  const uv = new Float32Array(2 * count), base = new Float32Array(2 * count);
  const indices = new Uint16Array(6 * rows * cols);
  const parent = new Uint32Array(3 * count), weight = new Float32Array(3 * count);
  let element = 0;
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++) {
      const i = row * (cols + 1) + col;
      uv[2 * i] = col / cols;
      uv[2 * i + 1] = row / rows;
      const x = base[2 * i] = coarse[0] + width * uv[2 * i];
      const y = base[2 * i + 1] = coarse[1] + height * uv[2 * i + 1];
      const t = triangle(coarse, nx, ny, x, y);
      parent.set(t.slice(0, 3), 3 * i);
      weight.set(t.slice(3), 3 * i);
      if (row < rows && col < cols) {
        indices.set([i, i + 1, i + cols + 1, i + 1, i + cols + 2, i + cols + 1], element);
        element += 6;
      }
    }
  }
  return { regions: bindRegions(regions, base, cols, rows), parent, weight, uv, indices, cur: base.slice(),
    inkVisibility: new Float32Array(count).fill(1), lidShade: new Float32Array(count) };
}

export function projectRegionSurface(surface: ReturnType<typeof createRegionSurface>, coarse: Float32Array) {
  const { parent, weight, cur } = surface;
  for (let n = 0, i = 0; n < parent.length; n += 3, i += 2) {
    for (let axis = 0; axis < 2; axis++) {
      cur[i + axis] = weight[n] * coarse[parent[n] + axis] + weight[n + 1] * coarse[parent[n + 1] + axis] +
        weight[n + 2] * coarse[parent[n + 2] + axis];
    }
  }
}

export function moveRegions(bindings: RegionBindings, points: Float32Array, elapsed: number,
  physics: number, accessory: number, skirt: number, lag: number, settling: number, ornamentRoot: number) {
  // Measure every parent before any region deforms its neighbours.
  for (const b of bindings) {
    b.rootX = sample(points, b.pivot, 0);
    b.rootY = sample(points, b.pivot, 1);
    const dx = sample(points, b.tip, 0) - b.rootX, dy = sample(points, b.tip, 1) - b.rootY;
    b.axisX = dx;
    b.axisY = dy;
    b.tilt = Math.atan2(b.dx * dy - b.dy * dx, b.dx * dx + b.dy * dy);
  }
  for (const b of bindings) {
    const { region, state, rootX, rootY, tilt } = b;
    const chain = region.material === 'chain', hem = region.material === 'hem';
    const strength = physics * (hem ? skirt : accessory);
    const drive = (rootX - region.pivot[0]) / b.length - tilt;
    const from = state.spring.ready ? state.lastDrive : drive;
    const steps = Math.max(1, Math.ceil(elapsed * 120 - 1e-7));
    let response = { ornament: 0, hem: 0, cloth: 0 };
    for (let step = 1; step <= steps; step++) {
      const target = from + (drive - from) * step / steps;
      response = sampleDetailMotion(state.spring, elapsed / steps, target, target, 0, strength > 0 ? 1 : 0, 0, lag, settling);
    }
    state.lastDrive = drive;
    if (!strength) continue;
    // Counter the parent's roll at rest. A chain rotates around its pin; cloth
    // carries the bend from its middle towards a later, more mobile free edge.
    const limit = chain ? .50 : hem ? .16 : .32;
    const gravity = -tilt * (chain ? 1 : hem ? .25 : .55);
    const angle = (lagged: number) => limit * Math.tanh((gravity - lagged) / limit) * strength;
    const middle = angle(chain ? response.ornament : response.cloth);
    const end = chain ? middle : angle(response.hem);
    const fixed = hem ? 0 : ornamentRoot;
    const pivotX = rootX + fixed * b.axisX, pivotY = rootY + fixed * b.axisY;
    for (const { index, weight, along } of b.vertices) {
      if (along <= fixed) continue;
      const freedom = fixed ? weight * smooth((along - fixed) * 7) : weight;
      const rotation = chain ? middle : (middle + (end - middle) * along) * along;
      const sin = Math.sin(rotation), cosDelta = Math.cos(rotation) - 1;
      const x = points[index] - pivotX, y = points[index + 1] - pivotY;
      points[index] += (cosDelta * x - sin * y) * freedom;
      points[index + 1] += (sin * x + cosDelta * y) * freedom;
    }
  }
}
