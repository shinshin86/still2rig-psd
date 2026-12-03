// Coordinates are canvas pixels, including for layers whose textures were cropped.
function painted(layer, x, y) {
  const { img } = layer;
  const col = Math.floor((x - layer.x) * img.width / layer.w);
  const row = Math.floor((y - layer.y) * img.height / layer.h);
  return col >= 0 && row >= 0 && col < img.width && row < img.height &&
    img.data[4 * (row * img.width + col) + 3] >= 64;
}

// Measure how much paint still overlaps after moving the upper drawing.
// Include newly covered pixels as the contact slides across the lower drawing.
function overlap(a, b, limits, travelX, travelY, untilY = Infinity) {
  if (!a || !b) return null;
  const left = Math.max(a.x - travelX, b.x), right = Math.min(a.x + a.w + travelX, b.x + b.w);
  const top = Math.max(a.y - travelY, b.y), bottom = Math.min(a.y + a.h + travelY, b.y + b.h, untilY);
  const step = Math.max(1, Math.ceil(Math.max(right - left, bottom - top) / 80));
  const points = [];
  let count = 0, sumX = 0, sumY = 0, first = Infinity, last = -Infinity;
  for (let y = top; y < bottom; y += step) {
    for (let x = left; x < right; x += step) {
      if (!painted(b, x, y)) continue;
      points.push(x, y);
      if (!painted(a, x, y)) continue;
      count++;
      sumX += x;
      sumY += y;
      first = Math.min(first, x);
      last = Math.max(last, x);
    }
  }
  if (count < 4) return null;
  // Few isolated pixels do not establish a reliable directional margin.
  if (count >= 16) {
    for (let dir = 0; dir < limits.length; dir++) {
      const angle = dir * Math.PI / 4;
      // Yaw and pitch each span the full interval, even at a diagonal corner.
      const xAxis = Math.cos(angle), yAxis = Math.sin(angle);
      const extent = Math.max(Math.abs(xAxis), Math.abs(yAxis));
      const dx = xAxis * travelX / extent, dy = yAxis * travelY / extent;
      let previousLoss = 0;
      for (let sample = 1; sample <= 4; sample++) {
        const distance = sample / 4;
        let covered = 0;
        for (let i = 0; i < points.length; i += 2) {
          const x = points[i], y = points[i + 1];
          if (painted(a, x - dx * distance, y - dy * distance)) covered++;
        }
        const loss = Math.max(0, 1 - covered / count);
        if (loss > .2) {
          const reach = (sample - 1 + (.2 - previousLoss) / (loss - previousLoss)) / 4;
          limits[dir] = Math.min(limits[dir], reach);
          break;
        }
        previousLoss = loss;
      }
    }
  }
  return { x: sumX / count, y: sumY / count, width: last - first };
}

const limit = (value, low, high) => Math.min(high, Math.max(low, value));

export function measureBody(layers, anchors) {
  const layer = name => layers.find(part => part.bn === name && !part.synthetic && part.img);
  const face = layer('face');
  const width = anchors.face.x1 - anchors.face.x0, height = anchors.face.y1 - anchors.face.y0;
  if (!face || width < 8 || height < 8) return null;
  const eyes = [anchors.eyeL, anchors.eyeR].filter(Boolean);
  const mouth = layer('mouth_close') || layer('mouth_open') ? anchors.mouth : null;
  const eyeY = eyes.length ? eyes.reduce((sum, eye) => sum + eye.icy, 0) / eyes.length : anchors.face.cy;
  const middleY = limit(mouth ? (eyeY + mouth.cy) / 2 : eyeY, anchors.face.y0, anchors.face.y1);
  let left = Infinity, right = -Infinity;
  const stride = Math.max(1, Math.floor(width / 160));
  for (const y of [eyeY, middleY]) {
    for (let x = face.x; x < face.x + face.w; x += stride) {
      if (painted(face, x, y)) { left = Math.min(left, x); right = Math.max(right, x); }
    }
  }
  if (right - left < width * .25) return null;
  const middleX = eyes.length === 2 ? (eyes[0].icx + eyes[1].icx) / 2 : (left + right) / 2;
  const limits = Array(8).fill(1);
  const shirt = layer('topwear'), neck = layer('neck');
  const jaw = overlap(face, neck, limits, width * .085, height * .045);
  const collar = overlap(neck, shirt, limits, width * .055, height * .025);
  const cheekSpan = Math.min(middleX - left, right - middleX);
  const pairedEyes = ['L', 'R'].every(side =>
    layers.some(part => part.bn === 'eyewhite' && part.side === side && !part.synthetic && part.img));
  const bottom = Math.min(jaw?.y ?? anchors.face.y1, anchors.face.y1);
  const top = anchors.face.y0;
  const cheeks = pairedEyes && eyes.length === 2 && cheekSpan > width * .24 &&
    eyes.every(eye => eye.icx > left && eye.icx < right && eye.icy > top && eye.icy < bottom)
    ? { left, right, top, bottom, span: cheekSpan } : null;
  overlap(layer('front hair'), layer('back hair'), limits, width * .035, height * .025, anchors.face.y0 + height * .25);
  const shoulders = shirt && collar ? measureShoulders(shirt, collar, width, height) : null;
  // A partial eye pair, narrow overlap or a cropped cheek leaves less room to turn.
  const support = (.68 + .16 * eyes.length) * (mouth ? 1 : .85) *
    (jaw ? .8 + .2 * limit(jaw.width / (.35 * width), 0, 1) : .65);
  return { width, height, middleX, middleY, jaw, collar, limits, shoulders, cheeks,
    leftRange: support * limit(2 * (middleX - left) / width, .45, 1),
    rightRange: support * limit(2 * (right - middleX) / width, .45, 1),
    pivotX: collar?.x ?? anchors.neckPivot.cx, pivotY: collar?.y ?? anchors.neckPivot.cy };
}

function measureShoulders(shirt, collar, width, height) {
  const bottom = Math.min(shirt.y + shirt.h, collar.y + height * .48);
  const step = Math.max(1, width / 72);
  // A collar or a narrow strap alone does not locate both shoulders.
  for (let y = collar.y; y < bottom; y += Math.max(1, height / 36)) {
    let left = collar.x, right = collar.x;
    for (let x = collar.x - width * 1.2; x <= collar.x + width * 1.2; x += step) {
      if (painted(shirt, x, y)) { left = Math.min(left, x); right = Math.max(right, x); }
    }
    if (Math.min(collar.x - left, right - collar.x) < width * .48) continue;
    const length = Math.min(height * 1.5, shirt.y + shirt.h - y);
    if (length < height * .24) return null;
    return { x: collar.x, y, left: collar.x - left, right: right - collar.x, length };
  }
  return null;
}

// Screen y points down, while positive head pitch looks up. Smooth both the
// angular interpolation and the onset so a small glance uses the original pose.
export function turnAllowance(body, yaw, pitch) {
  const magnitude = Math.max(Math.abs(yaw), Math.abs(pitch));
  if (!magnitude) return 1;
  const sector = (Math.atan2(-pitch, yaw) * 4 / Math.PI + 8) % 8;
  const i = Math.floor(sector), t = sector - i;
  const blend = t * t * (3 - 2 * t);
  const atEdge = body.limits[i] + (body.limits[(i + 1) % 8] - body.limits[i]) * blend;
  // Limit distance, not just the endpoint: further input must never reverse a turn.
  const onset = .55 * atEdge;
  if (atEdge >= 1 || magnitude <= onset) return 1;
  const excess = magnitude - onset, room = Math.max(1e-6, atEdge - onset);
  return (onset + excess * room / (room + (1 - atEdge) * excess / (1 - onset))) / magnitude;
}

// Project the painted head as one shallow plane around its neck. The shared
// affine map keeps eye, mouth and silhouette registered between the axes.
export function solveBodyPose(body, yaw, pitch, roll) {
  const allowance = turnAllowance(body, yaw, pitch);
  yaw *= allowance;
  pitch *= allowance;
  const range = (body.rightRange + body.leftRange + yaw * (body.rightRange - body.leftRange)) / 2;
  const turn = yaw * range * .35, nod = pitch * range * .21;
  const z = roll * .07, cos = Math.cos(z), sin = Math.sin(z);
  // The strip of paint between the jaw and collar has to absorb the
  // displacement. A large face on a short neck needs a shorter lever.
  const neckSpan = body.jaw && body.collar ? Math.max(0, body.collar.y - body.jaw.y) : null;
  // Add roll around the jaw only when both contacts have enough paint.
  // This keeps the chin attached even when the forehead travels much farther.
  const support = body.jaw && body.collar ? limit(Math.min(
    neckSpan / (body.height * .18), Math.min(body.jaw.width, body.collar.width) / (body.width * .30)), 0, 1) : 0;
  const t = limit((Math.abs(roll) - .35) / .65, 0, 1);
  const extraRoll = Math.sign(roll) * .13 * support * t * t * (3 - 2 * t);
  const reachX = neckSpan === null ? body.width * .15 : Math.min(body.width * .30, neckSpan * .55);
  const reachY = neckSpan === null ? body.height * .10 : Math.min(body.height * .19, neckSpan * .32);
  return {
    body, cos, sin,
    cheekTravel: body.cheeks ? yaw * Math.abs(yaw) * range * body.cheeks.span * .09 : 0,
    rollCosDelta: extraRoll ? Math.cos(z + extraRoll) - cos : 0,
    rollSinDelta: extraRoll ? Math.sin(z + extraRoll) - sin : 0,
    // A frontal drawing already contains both cheeks. Apply only half the
    // plane's foreshortening so a turn doesn't squeeze the painted eye span.
    narrowX: (Math.cos(turn) - 1) * .5, narrowY: (Math.cos(nod) - 1) * .5,
    advanceX: Math.sin(turn) * reachX,
    advanceY: -Math.sin(nod) * reachY,
    depthX: yaw * body.width * .105, depthY: -pitch * body.width * .075,
  };
}

// Both eyes, cheeks and facial drawings share this surface before head rotation.
// The displacement and its slope vanish at the sides, hairline and jaw.
export function projectFaceX(pose, x, y) {
  if (!pose.cheekTravel) return x;
  const { cheeks, middleX } = pose.body;
  if (x <= cheeks.left || x >= cheeks.right || y <= cheeks.top || y >= cheeks.bottom) return x;
  const u = (x - middleX) / (x < middleX ? middleX - cheeks.left : cheeks.right - middleX);
  const side = 1 - u * u;
  const v = Math.min(1, 4 * Math.min(y - cheeks.top, cheeks.bottom - y) / (cheeks.bottom - cheeks.top));
  return x + pose.cheekTravel * side * side * v * v * (3 - 2 * v);
}

// Write into a reusable point to avoid allocating per mesh vertex. Surface is
// zero for rigid body layers. Their head influence is a small rigid movement.
export function projectJoint(out, pose, x, y, weight, depth, surface) {
  const { body, cos, sin } = pose;
  const rx = x - body.pivotX, ry = y - body.pivotY;
  // Foreshorten each painted axis before roll. A pitch-dependent x shear
  // would tilt the chin away from the forehead on a diagonal turn.
  const px = surface * (x - body.middleX) * pose.narrowX;
  const py = surface * (y - body.middleY) * pose.narrowY;
  out[0] = x + weight * ((cos - 1) * rx - sin * ry + cos * px - sin * py + pose.advanceX + depth * pose.depthX);
  out[1] = y + weight * (sin * rx + (cos - 1) * ry + sin * px + cos * py + pose.advanceY + depth * pose.depthY);
  if (surface && pose.rollSinDelta && weight > .16) {
    // The neck shares the body's .16 influence at the collar and the skull's
    // full influence at the jaw. Only the latter receives the added rotation.
    const upper = surface * (weight - .16) / .84;
    const jx = x + px - body.jaw.x, jy = y + py - body.jaw.y;
    out[0] += upper * (pose.rollCosDelta * jx - pose.rollSinDelta * jy);
    out[1] += upper * (pose.rollSinDelta * jx + pose.rollCosDelta * jy);
  }
}

// Find a painted attachment near the anatomical support. Transparent corners
// of a sleeve or a cropped skirt must not become its pivot.
export function nearestMount(layer, targetX, targetY) {
  const step = Math.max(1, Math.floor(Math.min(layer.w, layer.h) / 48));
  let distance = Infinity, mount = null;
  for (let y = layer.y; y < layer.y + layer.h; y += step) {
    for (let x = layer.x; x < layer.x + layer.w; x += step) {
      const d = (x - targetX) ** 2 + (y - targetY) ** 2;
      if (d < distance && painted(layer, x, y)) { distance = d; mount = { x, y }; }
    }
  }
  return mount;
}
