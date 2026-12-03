import type { BowPiece, CanvasPoint, MotionRegion, RegionGeometry } from '../../../src/motionRegions.mjs';
import { createDetailState, sampleDetailMotion } from './detailMotion';

function smooth(n: number) {
  const u = Math.max(0, Math.min(1, n));
  return u * u * (3 - 2 * u);
}

function edgeWeight([x, y]: CanvasPoint, region: RegionGeometry) {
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

type Panel = Omit<MotionRegion, 'folds' | 'bows'> & {
  lip?: CanvasPoint; stiffness?: number;
  bow?: { kind: BowPiece['kind']; radius: number };
};

function bindRegions(regions: Panel[], base: Float32Array, nx: number, ny: number, canvasHeight: number) {
  const depths: number[] = [];
  const bindings = regions.map(region => {
    const depth = region.parent === undefined ? 0 : depths[region.parent] + 1;
    depths.push(depth);
    const [x, y] = region.pivot;
    const dx = region.tip[0] - x, dy = region.tip[1] - y;
    const length = Math.hypot(dx, dy);
    const width = region.lip ? ((region.lip[0] - x) * dy - (region.lip[1] - y) * dx) / length : 0;
    const stiffness = region.stiffness ?? 1;
    // Express gravity on the canvas scale so the same crease behaves alike
    // on a cropped skirt layer and on a full-length garment.
    let rate = width ? Math.max(.45, Math.min(1.8, Math.sqrt(.075 * canvasHeight * stiffness / length)))
      : region.material === 'chain' ? .81 : region.material === 'hem' ? .63 : .72;
    if (region.bow) {
      const returnRate = region.bow.kind === 'loop' ? .12 : .038;
      rate = Math.max(.45, Math.min(1.8, Math.sqrt(returnRate * canvasHeight / length)));
    }
    const xs = region.outline.map(p => p[0]), ys = region.outline.map(p => p[1]);
    const bounds = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    return { region, depth, length, width, rate, dx, dy, bounds, pivot: triangle(base, nx, ny, x, y), tip: triangle(base, nx, ny, ...region.tip),
      vertices: [] as { index: number; weight: number; along: number }[],
      state: { spring: createDetailState(), lastDrive: 0 } };
  });
  // Blend adjacent panels at a shared fold. A child receives its own pass
  // after the supporting ribbon has moved its attachment.
  const cloth = bindings.filter(b => !b.region.bow);
  const levels = Array.from({ length: Math.max(...cloth.map(b => b.depth)) + 1 }, (_, depth) =>
    cloth.filter(binding => binding.depth === depth));
  const bows = bindings.filter(b => b.region.bow);
  if (bows.length) levels.push(bows);
  for (const level of levels) {
    for (let i = 0; i < base.length; i += 2) {
      const x = base[i], y = base[i + 1];
      let total = 0;
      for (const b of level) {
        const { left, right, top, bottom } = b.bounds;
        if (x < left || x > right || y < top || y > bottom) continue;
        const along = ((x - b.region.pivot[0]) * b.dx + (y - b.region.pivot[1]) * b.dy) / (b.length * b.length);
        if (along <= 0) continue;
        let weight = edgeWeight([x, y], b.region) * smooth(along * 7);
        if (b.region.bow) {
          const free = (along * b.length - b.region.bow.radius) / (b.length - b.region.bow.radius);
          weight *= smooth(free);
        }
        if (b.width) {
          const across = ((x - b.region.pivot[0]) * b.dy - (y - b.region.pivot[1]) * b.dx) / b.length;
          weight *= smooth(across / b.width) * smooth(along);
        }
        if (weight <= 0) continue;
        b.vertices.push({ index: i, weight, along: Math.min(1, along) });
        total += weight;
      }
      if (total > 1) {
        for (const b of level) {
          const last = b.vertices.at(-1);
          if (last?.index === i) last.weight /= total;
        }
      }
    }
  }
  return { bindings, levels };
}
export type RegionBindings = ReturnType<typeof bindRegions>['bindings'];

// Subdivide each existing triangle along its own edges. The painted surface
// outside the outlined regions then follows exactly the original coarse mesh.
export function createRegionSurface(regions: MotionRegion[], coarse: Float32Array, nx: number, ny: number,
  image?: { width: number; height: number; data: Uint8ClampedArray },
  canvasHeight = coarse[coarse.length - 1] - coarse[1]) {
  const width = coarse[coarse.length - 2] - coarse[0];
  const height = coarse[coarse.length - 1] - coarse[1];
  // Append the drawn folds so existing parent indices still refer to the
  // named regions. Each crease then travels on its already posed support.
  const panels: Panel[] = [...regions];
  regions.forEach(({ layer, material, folds }, parent) => {
    for (const fold of folds ?? []) panels.push({ ...fold, layer, material, parent });
  });
  // A bow is sewn on top of the garment. It samples the finished cloth and
  // its folds, and cannot take vertex weight away from the supporting panel.
  regions.forEach(({ layer, material, bows }, parent) => {
    for (const { knot, radius, pieces } of bows ?? []) {
      for (const { kind, ...shape } of pieces) {
        panels.push({ ...shape, pivot: knot, layer, material, parent, bow: { kind, radius } });
      }
    }
  });
  const spacing = Math.min(...panels.map(region => region.feather / 2));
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
  const { bindings, levels } = bindRegions(panels, base, cols, rows, canvasHeight);
  const painted = new Uint8Array(rows * cols).fill(image ? 0 : 1);
  if (image) {
    for (let y = 0; y < image.height; y++) {
      const row = Math.floor(y * rows / image.height);
      for (let x = 0; x < image.width; x++) {
        if (image.data[(y * image.width + x) * 4 + 3] >= 16) {
          painted[row * cols + Math.floor(x * cols / image.width)] = 1;
        }
      }
    }
  }
  const stages = levels.map(panels => {
    const moving = new Uint8Array(count);
    for (const panel of panels) for (const vertex of panel.vertices) moving[vertex.index / 2] = 1;
    const triangles: number[] = [];
    for (let n = 0; n < indices.length; n += 3) {
      const a = indices[n], b = indices[n + 1], c = indices[n + 2];
      if (painted[Math.floor(n / 6)] && (moving[a] || moving[b] || moving[c])) triangles.push(2 * a, 2 * b, 2 * c);
    }
    return { panels, triangles: new Uint32Array(triangles) };
  });
  return { regions: bindings, stages, reference: new Float32Array(base.length), parent, weight, uv, indices, cur: base.slice(),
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

// Bound local strain on painted triangles. The symmetric part of the displacement
// gradient bounds compression in every direction. Uniformly scaling a stage's
// displacement keeps shared edges closed and lets rigid translation pass through.
function limitStrain(triangles: Uint32Array, rest: Float32Array, moved: Float32Array) {
  let gain = 1;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
    const bx = rest[b] - rest[a], by = rest[b + 1] - rest[a + 1];
    const cx = rest[c] - rest[a], cy = rest[c + 1] - rest[a + 1];
    const det = bx * cy - by * cx;
    if (Math.abs(det) < .00001) continue;
    const ux = moved[b] - moved[a] - bx, uy = moved[b + 1] - moved[a + 1] - by;
    const vx = moved[c] - moved[a] - cx, vy = moved[c + 1] - moved[a + 1] - cy;
    if (ux === 0 && uy === 0 && vx === 0 && vy === 0) continue;
    const xx = (ux * cy - vx * by) / det, xy = (vx * bx - ux * cx) / det;
    const yx = (uy * cy - vy * by) / det, yy = (vy * bx - uy * cx) / det;
    const compression = (Math.sqrt((xx - yy) ** 2 + (xy + yx) ** 2) - xx - yy) / 2;
    if (compression * gain > .56) gain = .56 / compression;
    // Also bound shear at a painted seam stretched sideways.
    const normSquared = xx * xx + xy * xy + yx * yx + yy * yy;
    if (normSquared * gain * gain > 1.1 ** 2) gain = 1.1 / Math.sqrt(normSquared);
  }
  if (gain < 1) {
    for (let i = 0; i < moved.length; i++) moved[i] = rest[i] + gain * (moved[i] - rest[i]);
  }
}

export function moveRegions(surface: ReturnType<typeof createRegionSurface>, elapsed: number,
  physics: number, accessory: number, skirt: number, lag: number, settling: number, ornamentRoot: number, bodyTurn: number) {
  const { stages, reference, cur } = surface;
  for (const { panels, triangles } of stages) {
    reference.set(cur);
    for (const b of panels) {
      movePanel(b, reference, cur, elapsed, physics, accessory, skirt, lag, settling, ornamentRoot, bodyTurn);
    }
    limitStrain(triangles, reference, cur);
  }
}

function movePanel(b: RegionBindings[number], reference: Float32Array, points: Float32Array, elapsed: number,
  physics: number, accessory: number, skirt: number, lag: number, settling: number, ornamentRoot: number, bodyTurn: number) {
  const { region, state } = b;
  const rootX = sample(reference, b.pivot, 0), rootY = sample(reference, b.pivot, 1);
  const axisX = sample(reference, b.tip, 0) - rootX, axisY = sample(reference, b.tip, 1) - rootY;
  const tilt = Math.atan2(b.dx * axisY - b.dy * axisX, b.dx * axisX + b.dy * axisY);
  const chain = region.material === 'chain', hem = region.material === 'hem';
  const strength = physics * (hem && !region.bow ? skirt : accessory);
  // A skirt turns with the hips even when its central pin barely translates.
  // Feed that turn to the follower so a held pose can still settle.
  const drive = (rootX - region.pivot[0]) / b.length - tilt + (hem ? .31 * bodyTurn : 0);
  const from = state.spring.ready ? state.lastDrive : drive;
  const steps = Math.max(1, Math.ceil(elapsed * 120 - 1e-7));
  let response = { ornament: 0, hem: 0, cloth: 0 };
  for (let step = 1; step <= steps; step++) {
    const target = from + (drive - from) * step / steps;
    response = sampleDetailMotion(state.spring, b.rate * elapsed / steps, target, target, 0, strength > 0 ? 1 : 0, 0, lag, settling);
  }
  state.lastDrive = drive;
  if (!strength) return;
  if (region.bow?.kind === 'loop') {
    // The outer lobe can rock and foreshorten while both ends stay tied.
    // A side-on view narrows one loop and opens the other around the knot.
    const load = Math.tanh((response.cloth + .45 * bodyTurn - .4 * tilt) * strength);
    const rock = -.32 * load;
    const shorten = -.22 * axisX * Math.sign(b.dx) * load;
    const x = -axisY * rock + shorten, y = axisX * rock;
    for (const { index, weight } of b.vertices) {
      points[index] += x * weight;
      points[index + 1] += y * weight;
    }
    return;
  }
  if (b.width) {
    // Project an opening fold around its drawn crease. Mirrored lips open
    // and close on opposite turns. Only vertices on the free side are bound.
    const axisLength = Math.hypot(axisX, axisY);
    if (axisLength < .0001) return;
    const load = response.hem + .3 * response.cloth - .45 * Math.sin(tilt);
    const opening = .78 * Math.tanh(load * strength / (region.stiffness ?? 1)) * Math.sign(b.width);
    const sin = Math.sin(opening), cos = Math.cos(opening);
    // The resting fold is angled into the picture plane. Its projected width
    // changes with rotation, and the free hem lifts as the fold closes.
    const spread = b.width * (cos - 1 - 1.25 * sin);
    const lift = -.50 * Math.abs(b.width) * (sin + 1.25 * (cos - 1));
    const x = (axisY * spread + axisX * lift) / axisLength;
    const y = (-axisX * spread + axisY * lift) / axisLength;
    for (const { index, weight } of b.vertices) {
      points[index] += x * weight;
      points[index + 1] += y * weight;
    }
    return;
  }
  // Counter the parent's roll at rest. A chain rotates around its pin; cloth
  // carries the bend from its middle towards a later, more mobile free edge.
  const looseRibbon = region.material === 'ribbon' || region.bow?.kind === 'tail';
  const limit = chain ? .64 : looseRibbon ? .43 : .25;
  const gravity = -tilt * (chain ? 1 : looseRibbon ? .55 : .25);
  const angle = (lagged: number) => limit * Math.tanh((gravity - lagged) / limit) * strength;
  const middle = angle(chain ? response.ornament : response.cloth);
  const end = chain ? middle : angle(response.hem);
  const fixed = hem ? 0 : ornamentRoot;
  const pivotX = rootX + fixed * axisX, pivotY = rootY + fixed * axisY;
  for (const { index, weight, along } of b.vertices) {
    if (along <= fixed) continue;
    const freedom = fixed ? weight * smooth((along - fixed) * 7) : weight;
    const bend = along * (2 - along);
    const rotation = chain ? middle : (middle + (end - middle) * along) * bend;
    const sin = Math.sin(rotation), cosDelta = Math.cos(rotation) - 1;
    const x = reference[index] - pivotX, y = reference[index + 1] - pivotY;
    points[index] += (cosDelta * x - sin * y) * freedom;
    points[index + 1] += (sin * x + cosDelta * y) * freedom;
  }
}
