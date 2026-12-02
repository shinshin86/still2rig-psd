// Coordinates are canvas pixels, including for layers whose textures were cropped.
function painted(layer, x, y) {
  const { img } = layer;
  const col = Math.floor((x - layer.x) * img.width / layer.w);
  const row = Math.floor((y - layer.y) * img.height / layer.h);
  return col >= 0 && row >= 0 && col < img.width && row < img.height &&
    img.data[4 * (row * img.width + col) + 3] >= 64;
}

function overlap(a, b) {
  if (!a || !b) return null;
  const left = Math.max(a.x, b.x), right = Math.min(a.x + a.w, b.x + b.w);
  const top = Math.max(a.y, b.y), bottom = Math.min(a.y + a.h, b.y + b.h);
  const step = Math.max(1, Math.ceil(Math.max(right - left, bottom - top) / 80));
  let count = 0, sumX = 0, sumY = 0, first = Infinity, last = -Infinity;
  for (let y = top; y < bottom; y += step) {
    for (let x = left; x < right; x += step) {
      if (!painted(a, x, y) || !painted(b, x, y)) continue;
      count++;
      sumX += x;
      sumY += y;
      first = Math.min(first, x);
      last = Math.max(last, x);
    }
  }
  return count >= 4 ? { x: sumX / count, y: sumY / count, width: last - first } : null;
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
  const jaw = overlap(face, layer('neck'));
  const collar = overlap(layer('neck'), layer('topwear'));
  // A partial eye pair, narrow overlap or a cropped cheek leaves less room to turn.
  const support = (.68 + .16 * eyes.length) * (mouth ? 1 : .85) *
    (jaw ? .8 + .2 * limit(jaw.width / (.35 * width), 0, 1) : .65);
  return { width, height, middleX, middleY, jaw, collar,
    leftRange: support * limit(2 * (middleX - left) / width, .45, 1),
    rightRange: support * limit(2 * (right - middleX) / width, .45, 1),
    pivotX: collar?.x ?? anchors.neckPivot.cx, pivotY: collar?.y ?? anchors.neckPivot.cy };
}

// Project the painted head as one shallow plane around its neck. The shared
// affine map keeps eye, mouth and silhouette registered between the axes.
export function solveBodyPose(body, yaw, pitch, roll) {
  const range = (body.rightRange + body.leftRange + yaw * (body.rightRange - body.leftRange)) / 2;
  const turn = yaw * range * .35, nod = pitch * range * .21;
  const z = roll * .07, cos = Math.cos(z), sin = Math.sin(z);
  // The strip of paint between the jaw and collar has to absorb the
  // displacement. A large face on a short neck needs a shorter lever.
  const neckSpan = body.jaw && body.collar ? Math.max(0, body.collar.y - body.jaw.y) : null;
  const reachX = neckSpan === null ? body.width * .15 : Math.min(body.width * .30, neckSpan * .55);
  const reachY = neckSpan === null ? body.height * .10 : Math.min(body.height * .19, neckSpan * .32);
  return {
    body, cos, sin,
    // A frontal drawing already contains both cheeks. Apply only half the
    // plane's foreshortening so a turn doesn't squeeze the painted eye span.
    narrowX: (Math.cos(turn) - 1) * .5, narrowY: (Math.cos(nod) - 1) * .5,
    advanceX: Math.sin(turn) * reachX,
    advanceY: -Math.sin(nod) * reachY,
    depthX: yaw * body.width * .105, depthY: -pitch * body.width * .075,
  };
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
