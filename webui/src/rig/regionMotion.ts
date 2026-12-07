import type { BowPiece, CanvasPoint, ExpressionId, MotionRegion, RegionGeometry, RegionIdleTwitch } from '../../../src/motionRegions.mjs';
import { advanceDampedOscillator, createDetailState, sampleDetailMotion } from './detailMotion';

export interface HostMeshSample {
  base: Float32Array;
  cur: Float32Array;
  nx: number;
  ny: number;
}

export interface MoveRegionsOptions {
  activeExpression?: string;
  idleActive?: boolean;
  impulses?: ReadonlyMap<string, number>;
  hostMeshes?: ReadonlyMap<string, HostMeshSample>;
  actingLift?: number;
  actionLift?: number;
  chainFlex?: number;
}

export function clampRegionImpulse(value: number) {
  return Math.max(-2, Math.min(2, value));
}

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

type AttachedMode = 'plate' | 'hang' | 'stand';
type LocalFrame = { x: number; y: number; xx: number; xy: number; yx: number; yy: number };

function localFrame({ base, cur, nx, ny }: HostMeshSample, [ax, ay]: CanvasPoint, mode: AttachedMode): LocalFrame {
  const right = base[base.length - 2], bottom = base[base.length - 1];
  const x = Math.max(base[0], Math.min(right, ax)), y = Math.max(base[1], Math.min(bottom, ay));
  // Use a one-sided difference at the far edge instead of sampling the same point twice.
  const h = Math.min(1, (right - base[0]) / nx / 4, (bottom - base[1]) / ny / 4);
  const dx = x + h <= right ? h : -h, dy = y + h <= bottom ? h : -h;
  const a = triangle(base, nx, ny, x, y);
  const b = triangle(base, nx, ny, x + dx, y), c = triangle(base, nx, ny, x, y + dy);
  const px = sample(cur, a, 0), py = sample(cur, a, 1);
  const xx = (sample(cur, b, 0) - px) / dx, xy = (sample(cur, c, 0) - px) / dy;
  const yx = (sample(cur, b, 1) - py) / dx, yy = (sample(cur, c, 1) - py) / dy;
  // An anchor can lie beyond a cropped layer. Extend the nearest local frame to it.
  const rootX = px + xx * (ax - x) + xy * (ay - y), rootY = py + yx * (ax - x) + yy * (ay - y);
  if (mode === 'plate') return { x: rootX, y: rootY, xx, xy, yx, yy };
  if (mode === 'hang') return { x: rootX, y: rootY, xx: 1, xy: 0, yx: 0, yy: 1 };
  const angle = Math.atan2(yx - xy, xx + yy);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return { x: rootX, y: rootY, xx: cos, xy: -sin, yx: sin, yy: cos };
}

type Panel = Omit<MotionRegion, 'folds' | 'bows'> & {
  lip?: CanvasPoint; stiffness?: number;
  bow?: { kind: BowPiece['kind']; radius: number };
};

type PanelMotion = {
  angle: { position: number; velocity: number };
  bounce: { position: number; velocity: number };
  lastY: number;
  lastVelocity: number;
  lastAcceleration?: number;
  twitch?: { seed: number; remaining: number; pulses: number };
};
type PanelState = { spring: ReturnType<typeof createDetailState>; lastDrive: number; motion?: PanelMotion };

function usesRegionPhysics(region: Panel) {
  const { layer, material } = region;
  if (region.id !== undefined || region.stiff || region.physics || region.attachment || region.expressionAngles || region.idleTwitch) return true;
  if (material === 'hem') return layer !== 'topwear' && layer !== 'bottomwear' && layer !== 'skirt';
  return layer !== 'headwear' || material === 'tuft' || material === 'rigid';
}

function bindRegions(regions: Panel[], base: Float32Array, nx: number, ny: number, canvasHeight: number) {
  const depths: number[] = [];
  const bindings = regions.map((region, index) => {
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
      : region.material === 'chain' ? .81 : region.material === 'hem' ? .63 : region.material === 'ribbon' ? .62 : .72;
    if (region.bow) {
      const loop = region.bow.kind === 'loop';
      const returnRate = loop ? .072 : .030;
      rate = Math.max(.45, Math.min(loop ? 1.05 : .95, Math.sqrt(returnRate * canvasHeight / length)));
    }
    const xs = region.outline.map(p => p[0]), ys = region.outline.map(p => p[1]);
    const bounds = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    const mode = region.attachment?.mode;
    const attachment = mode && mode !== 'deform' ? { mode, anchor: region.attachment?.anchor ?? region.pivot, followLayer: region.attachment?.followLayer } : undefined;
    const rigid = region.material === 'rigid' || region.stiff === true;
    const extended = usesRegionPhysics(region);
    return { region, depth, length, width, rate, dx, dy, bounds, attachment, rigid, extended, index,
      frame: undefined as LocalFrame | undefined, pivot: triangle(base, nx, ny, x, y), tip: triangle(base, nx, ny, ...region.tip),
      vertices: [] as { index: number; weight: number; attached: number; along: number }[],
      state: { spring: createDetailState(), lastDrive: 0 } as PanelState };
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
        const dx = x - b.region.pivot[0], dy = y - b.region.pivot[1];
        const tuft = b.region.material === 'tuft';
        const along = tuft ? Math.hypot(dx, dy) / b.length : (dx * b.dx + dy * b.dy) / (b.length * b.length);
        const whole = tuft || b.rigid;
        if (along <= 0 && !whole && !b.attachment) continue;
        const edge = edgeWeight([x, y], b.region);
        const attached = b.attachment ? edge : 0;
        let weight = whole ? edge : edge * smooth(along * 7);
        if (b.region.bow) {
          const free = (along * b.length - b.region.bow.radius) / (b.length - b.region.bow.radius);
          weight *= smooth(free);
        }
        if (b.width) {
          const across = ((x - b.region.pivot[0]) * b.dy - (y - b.region.pivot[1]) * b.dx) / b.length;
          weight *= smooth(across / b.width) * smooth(along);
        }
        if (weight <= 0 && attached <= 0) continue;
        b.vertices.push({ index: i, weight, attached, along: Math.min(1, along) });
        total += Math.max(weight, attached);
      }
      if (total > 1) {
        for (const b of level) {
          const last = b.vertices.at(-1);
          if (last?.index === i) {
            last.weight /= total;
            last.attached /= total;
          }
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
    const flexible = panels.filter(panel => !panel.rigid);
    const rigid = panels.filter(panel => panel.rigid);
    const attached = panels.filter(panel => panel.attachment);
    const moving = new Uint8Array(count);
    for (const panel of flexible) for (const vertex of panel.vertices) {
      if (vertex.weight) moving[vertex.index / 2] = 1;
    }
    const triangles: number[] = [];
    for (let n = 0; n < indices.length; n += 3) {
      const a = indices[n], b = indices[n + 1], c = indices[n + 2];
      if (painted[Math.floor(n / 6)] && (moving[a] || moving[b] || moving[c])) triangles.push(2 * a, 2 * b, 2 * c);
    }
    return { flexible, rigid, attached, triangles: new Uint32Array(triangles) };
  });
  const strainReference = stages.some(stage => stage.attached.length && stage.flexible.length) ? new Float32Array(base.length) : undefined;
  return { regions: bindings, stages, base, nx: cols, ny: rows, reference: new Float32Array(base.length), strainReference,
    parent, weight, uv, indices, cur: base.slice(),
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
  physics: number, accessory: number, skirt: number, lag: number, settling: number, ornamentRoot: number, bodyTurn: number,
  options?: MoveRegionsOptions) {
  const { stages, reference, cur, base, nx, ny, strainReference } = surface;
  for (const { flexible, rigid, attached, triangles } of stages) {
    reference.set(cur);
    for (const b of attached) {
      const { anchor, followLayer, mode } = b.attachment!;
      const host = followLayer === undefined ? undefined : options?.hostMeshes?.get(followLayer);
      const frame = b.frame = localFrame(host ?? { base, cur: reference, nx, ny }, anchor, mode);
      for (const { index, attached: weight } of b.vertices) {
        const x = base[index] - anchor[0], y = base[index + 1] - anchor[1];
        cur[index] += (frame.x + frame.xx * x + frame.xy * y - reference[index]) * weight;
        cur[index + 1] += (frame.y + frame.yx * x + frame.yy * y - reference[index + 1]) * weight;
      }
    }
    // Limit secondary bending while keeping the attached frame and rigid parts intact.
    const rest = attached.length && strainReference ? strainReference : reference;
    if (rest !== reference) rest.set(cur);
    for (const b of flexible) {
      movePanel(b, reference, base, cur, elapsed, physics, accessory, skirt, lag, settling, ornamentRoot, bodyTurn, options);
    }
    limitStrain(triangles, rest, cur);
    for (const b of rigid) {
      movePanel(b, reference, base, cur, elapsed, physics, accessory, skirt, lag, settling, ornamentRoot, bodyTurn, options);
    }
  }
}

function nextInterval(state: NonNullable<PanelMotion['twitch']>, twitch: RegionIdleTwitch) {
  state.seed = (Math.imul(1664525, state.seed) + 1013904223) >>> 0;
  return twitch.minInterval + (twitch.maxInterval - twitch.minInterval) * state.seed / 2 ** 32;
}

function advancePanelMotion(b: RegionBindings[number], rootY: number, elapsed: number, enabled: boolean,
  rate: number, settling: number, options?: MoveRegionsOptions) {
  const { region } = b;
  const motion = b.state.motion ??= {
    angle: { position: 0, velocity: 0 }, bounce: { position: 0, velocity: 0 }, lastY: rootY, lastVelocity: 0, lastAcceleration: 0,
  };
  if (!enabled) {
    motion.angle.position = motion.angle.velocity = motion.bounce.position = motion.bounce.velocity = motion.lastVelocity = 0;
    motion.lastAcceleration = 0;
    motion.lastY = rootY;
    return motion;
  }
  const expression = options?.activeExpression;
  const angles = region.expressionAngles;
  const target = expression && expression !== 'neutral' && angles && Object.hasOwn(angles, expression)
    ? angles[expression as ExpressionId] ?? 0 : 0;
  const impulse = region.id === undefined ? undefined : options?.impulses?.get(region.id);
  if (impulse !== undefined && Number.isFinite(impulse)) motion.angle.velocity += clampRegionImpulse(impulse);
  const damping = 4 * rate / settling, frequency = 10 * rate;
  let time = elapsed;
  const twitch = region.idleTwitch;
  if (twitch && options?.idleActive && time > 0) {
    if (!motion.twitch) {
      let seed = 2166136261;
      for (const character of region.id ?? `${region.layer}:${b.index}:${region.pivot}`) {
        seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
      }
      const timer = { seed, remaining: 0, pulses: twitch.count ?? 1 };
      timer.remaining = nextInterval(timer, twitch);
      motion.twitch = timer;
    }
    // Integrate up to each pulse so the envelope does not depend on frame boundaries.
    const timer = motion.twitch;
    while (timer.remaining <= time) {
      advanceDampedOscillator(motion.angle, target, timer.remaining, damping, frequency);
      time -= timer.remaining;
      motion.angle.velocity += twitch.impulse;
      if (--timer.pulses > 0) timer.remaining = twitch.gap ?? .13;
      else {
        timer.pulses = twitch.count ?? 1;
        timer.remaining = nextInterval(timer, twitch);
      }
    }
    timer.remaining -= time;
  }
  if (time > 0) advanceDampedOscillator(motion.angle, target, time, damping, frequency);
  if (elapsed > 0) {
    const travel = (rootY - motion.lastY) / b.length;
    if (Math.abs(travel) > 2) {
      motion.bounce.position = motion.bounce.velocity = motion.lastVelocity = 0;
      motion.lastAcceleration = 0;
    } else {
      const rawVelocity = Math.max(-8, Math.min(8, travel / elapsed));
      const velocityTime = .045, accelerationTime = .06;
      const velocityChange = rawVelocity - motion.lastVelocity;
      const previousAcceleration = motion.lastAcceleration ?? 0;
      const accelerationDecay = Math.exp(-elapsed / accelerationTime);
      // Integrate the acceleration filter against the decaying derivative of
      // the velocity filter, treating the measured velocity as constant here.
      const blend = accelerationDecay * -Math.expm1(-elapsed * (1 / velocityTime - 1 / accelerationTime));
      motion.lastVelocity += velocityChange * -Math.expm1(-elapsed / velocityTime);
      motion.lastAcceleration = previousAcceleration * accelerationDecay +
        velocityChange * blend / (accelerationTime - velocityTime);
      const acceleration = Math.max(-80, Math.min(80, (previousAcceleration + motion.lastAcceleration) * .5));
      const bounceRate = Math.min(1.15, rate);
      advanceDampedOscillator(motion.bounce, -.025 * acceleration, elapsed, 6.2 * bounceRate / settling, 8.2 * bounceRate);
    }
    motion.lastY = rootY;
  }
  return motion;
}

function movePanel(b: RegionBindings[number], reference: Float32Array, base: Float32Array, points: Float32Array, elapsed: number,
  physics: number, accessory: number, skirt: number, lag: number, settling: number, ornamentRoot: number, bodyTurn: number,
  options?: MoveRegionsOptions) {
  const { region, state, frame } = b;
  const anchor = b.attachment?.anchor ?? region.pivot;
  const pivotOffsetX = region.pivot[0] - anchor[0], pivotOffsetY = region.pivot[1] - anchor[1];
  const rootX = frame ? frame.x + frame.xx * pivotOffsetX + frame.xy * pivotOffsetY : sample(reference, b.pivot, 0);
  const rootY = frame ? frame.y + frame.yx * pivotOffsetX + frame.yy * pivotOffsetY : sample(reference, b.pivot, 1);
  const axisX = frame ? frame.xx * b.dx + frame.xy * b.dy : sample(reference, b.tip, 0) - rootX;
  const axisY = frame ? frame.yx * b.dx + frame.yy * b.dy : sample(reference, b.tip, 1) - rootY;
  const tilt = Math.atan2(b.dx * axisY - b.dy * axisX, b.dx * axisX + b.dy * axisY);
  const chain = region.material === 'chain', hem = region.material === 'hem';
  const tuft = region.material === 'tuft', rigid = region.material === 'rigid';
  const strength = physics * (hem && !region.bow ? skirt : accessory);
  const rate = b.rate * (region.physics?.stiffness ?? 1);
  settling /= region.physics?.damping ?? 1;
  const gain = region.physics?.gain ?? (rigid ? .5 : 1);
  const gravityScale = region.physics?.gravity ?? 1;
  const actingLift = options?.actingLift ?? 0;
  const actionLift = options?.actionLift ?? 0;
  const secondary = b.extended || actingLift || actionLift || state.motion
    ? advancePanelMotion(b, (b.extended ? frame?.y ?? rootY : actingLift) + actionLift,
      elapsed, strength > 0, rate, settling, options) : undefined;
  // Preserve the readable squash of tufts and bob of rigid pins after
  // damping their rebounds. Flexible ribbons and chains keep the softer travel.
  const reboundTravel = tuft || rigid ? 2.15 : 1;
  const bounce = Math.tanh((secondary?.bounce.position ?? 0) * gain * (region.physics?.bounce ?? 1) * strength * reboundTravel);
  const expressiveAngle = Math.max(-.9, Math.min(.9, secondary?.angle.position ?? 0));
  // A skirt turns with the hips even when its central pin barely translates.
  // Feed that turn to the follower so a held pose can still settle.
  const drive = (rootX - region.pivot[0]) / b.length - tilt * gravityScale + (hem ? .31 * bodyTurn : 0);
  const from = state.spring.ready ? state.lastDrive : drive;
  const steps = Math.max(1, Math.ceil(elapsed * 120 - 1e-7));
  let response = { ornament: 0, hem: 0, cloth: 0 };
  for (let step = 1; step <= steps; step++) {
    const target = from + (drive - from) * step / steps;
    response = sampleDetailMotion(state.spring, rate * elapsed / steps, target, target, 0, strength > 0 ? 1 : 0, 0, lag, settling);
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
  const limit = rigid ? .14 : chain ? .64 : looseRibbon || tuft ? .43 : .25;
  const gravity = -tilt * gravityScale * (chain ? 1 : looseRibbon ? .55 : tuft ? .15 : rigid ? 0 : .25);
  const angle = (lagged: number) => {
    const passive = gravity - lagged;
    return (limit * Math.tanh(passive * gain / limit) + expressiveAngle) * strength;
  };
  const middle = angle(chain ? response.ornament : response.cloth) * (region.stiff ? 1 - .18 * bounce : 1);
  const chainFlex = chain && !region.stiff ? options?.chainFlex ?? 0 : 0;
  const end = !chain || chainFlex ? angle(response.hem) : middle;
  const fixed = hem || tuft || b.rigid ? 0 : ornamentRoot;
  const pivotX = rootX + fixed * axisX, pivotY = rootY + fixed * axisY;
  const length = Math.hypot(axisX, axisY);
  const ux = length ? axisX / length : b.dx / b.length, uy = length ? axisY / length : b.dy / b.length;
  const squash = .07 * bounce;
  const bob = .06 * b.length * bounce;
  for (const { index, weight, along } of b.vertices) {
    if (!weight || (!tuft && !b.rigid && along <= fixed)) continue;
    const freedom = fixed ? weight * smooth((along - fixed) * 7) : weight;
    const bend = along * (2 - along);
    const rotation = chainFlex ? middle + (end - middle) * smooth(along) * .65 * chainFlex
      : chain || rigid ? middle : tuft ? middle + (end - middle) * smooth(along) : (middle + (end - middle) * along) * bend;
    const sin = Math.sin(rotation), cosDelta = Math.cos(rotation) - 1;
    const lx = base[index] - anchor[0], ly = base[index + 1] - anchor[1];
    const x = (frame ? frame.x + frame.xx * lx + frame.xy * ly : reference[index]) - pivotX;
    const y = (frame ? frame.y + frame.yx * lx + frame.yy * ly : reference[index + 1]) - pivotY;
    const projection = tuft ? 1.5 * squash * (x * ux + y * uy) : 0;
    const stretchX = tuft ? projection * ux - .5 * squash * x : 0;
    const stretchY = tuft ? projection * uy - .5 * squash * y : 0;
    const lift = rigid ? bob : hem || looseRibbon || (chain && !region.stiff) ? bob * bend : 0;
    points[index] += (cosDelta * x - sin * y + (cosDelta + 1) * stretchX - sin * stretchY) * freedom;
    points[index + 1] += (sin * x + cosDelta * y + sin * stretchX + (cosDelta + 1) * stretchY + lift) * freedom;
  }
}
