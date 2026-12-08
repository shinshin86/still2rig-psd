const smooth = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

const legName = /^(?:legs?|legwear)$/;
const shoeName = /^(?:foot|feet|footwear|shoes?|boots?)$/;
const supportsFeet = name => legName.test(name) || shoeName.test(name) || name === 'bottomwear';

// Read the two painted runs at ankle height, including a pair drawn on one
// layer. Bounds alone cannot distinguish two legs from a long solid garment.
function anklePair(layers, y, faceWidth, canvasWidth) {
  const step = Math.max(1, Math.ceil(canvasWidth / 1024));
  const runs = [];
  let start = -1;
  for (let x = 0; x < canvasWidth + step; x += step) {
    const opaque = layers.some(layer => {
      const { img } = layer;
      if (!img || x < layer.x || x >= layer.x + layer.w || y < layer.y || y >= layer.y + layer.h) return false;
      const col = Math.floor((x - layer.x) * img.width / layer.w);
      const row = Math.floor((y - layer.y) * img.height / layer.h);
      return img.data[4 * (row * img.width + col) + 3] >= 64;
    });
    if (opaque && start < 0) start = x;
    if (!opaque && start >= 0) {
      if (x - start >= Math.max(2 * step, faceWidth * .06)) runs.push([start, x]);
      start = -1;
    }
  }
  if (runs.length !== 2 || runs[1][0] - runs[0][1] < faceWidth * .06) return null;
  const [left, right] = runs.map(([lo, hi]) => (lo + hi) * .5);
  return right - left > faceWidth * .22 && right - left < faceWidth * 2.2 ? { left, right } : null;
}

function findStance(layers, floor, faceWidth, faceHeight, canvasWidth, canvasHeight) {
  if (floor >= canvasHeight - 1) return null;
  const shoes = layers.filter(layer => shoeName.test(layer.bn));
  const lower = layers.filter(layer => supportsFeet(layer.bn));
  const feet = shoes.length ? shoes : lower;
  const pair = anklePair(feet, floor - .065 * faceHeight, faceWidth, canvasWidth);
  if (!pair) return null;
  // With no separate footwear drawing, require both shins to continue up
  // from the feet. A low slit at the end of a single skirt is insufficient.
  const above = anklePair(feet, floor - (shoes.length ? .12 : .46) * faceHeight, faceWidth, canvasWidth);
  const aligned = other => other && Math.max(Math.abs(other.left - pair.left), Math.abs(other.right - pair.right)) <= faceWidth * .25;
  if (!aligned(above)) return null;
  // "bottomwear" can contain the legs themselves or a freely hanging skirt.
  // Only ground clothing that actually reaches both painted shins.
  const shinY = floor - .46 * faceHeight;
  const trouserLayers = lower.filter(layer => layer.bn === 'bottomwear' && layer.y + layer.h >= shinY);
  const trousers = trouserLayers.length ? anklePair(trouserLayers, shinY, faceWidth, canvasWidth) : null;
  return { ...pair, groundedClothingY: aligned(trousers) ? shinY : null };
}

// The rigger supplies cropped, alpha-based bounds in PSD coordinates (including
// white artwork). Ignore hands and hair: their tips don't locate the pelvis.
export function locateWeightShift(layers, anchors, canvasWidth, canvasHeight) {
  const faceHeight = anchors.face.y1 - anchors.face.y0;
  const faceWidth = anchors.face.x1 - anchors.face.x0;
  const shoulderY = Math.max(anchors.face.y1, anchors.neckBottom);
  if (faceHeight < 1 || faceWidth < 1) return null;

  let bottom = shoulderY, legBottom = shoulderY, shoeBottom = shoulderY, footCandidate = shoulderY;
  let waist = Infinity, sideCropped = false;
  for (const layer of layers) {
    const leg = legName.test(layer.bn);
    const shoe = shoeName.test(layer.bn);
    const lower = layer.bn === 'bottomwear' || layer.bn === 'skirt';
    const torso = layer.bn === 'topwear' || layer.bn === 'body' || layer.bn === 'torso';
    if (!(torso || lower || leg || shoe)) continue;
    const edge = Math.min(canvasHeight, layer.y + layer.h);
    if (torso && (layer.x <= 1 || layer.x + layer.w >= canvasWidth - 1)) sideCropped = true;
    if (lower && layer.y > shoulderY) waist = Math.min(waist, layer.y);
    if (leg || lower) legBottom = Math.max(legBottom, edge);
    if (shoe) shoeBottom = Math.max(shoeBottom, edge);
    if (leg || layer.bn === 'bottomwear') footCandidate = Math.max(footCandidate, edge);
    bottom = Math.max(bottom, edge);
  }
  if (bottom - shoulderY < faceHeight * .25) return null;

  // A cropped skirt or trouser top is not a foot anchor. A long, fully
  // visible lower silhouette can provide one even when shoes share its layer.
  const standing = shoeBottom - shoulderY > faceHeight ||
    (legBottom - shoulderY > faceHeight * 2.65 && legBottom < canvasHeight - 2);
  const floor = shoeBottom > shoulderY ? shoeBottom : footCandidate;
  const stance = standing && floor - shoulderY > faceHeight
    ? findStance(layers, floor, faceWidth, faceHeight, canvasWidth, canvasHeight) : null;
  const visible = (stance ? floor : bottom) - shoulderY;
  // Include the interpolation cell above the feet. A painted sole otherwise
  // inherits a fraction of the neighboring shin vertex despite fixed anchors.
  const cell = 42 * Math.max(.6, canvasWidth / 768);
  const supportBand = standing ? Math.min(faceHeight * .24 + cell, visible * .17)
    : Math.min(faceHeight * .025, visible * .07);
  const supportY = (stance ? floor : bottom) - supportBand;
  const hipFrac = standing ? .40 : .65;
  const nominalHip = shoulderY + visible * hipFrac;
  const hipY = standing && waist > shoulderY + visible * .23 && waist < shoulderY + visible * .57
    ? waist : nominalHip;
  const travel = Math.min(faceWidth * (standing ? .14 : .055), visible * (standing ? .09 : .055)) * (sideCropped ? .65 : 1);
  return { supportY, hipY, shoulderY, hipX: anchors.neckPivot.cx, standing, stance, travel, floorY: stance ? floor : bottom,
    lean: Math.min(.045, .48 * travel / Math.max(1, hipY - anchors.face.cy)) };
}

// Camera tilt, body rotation and breathing are solved before the standing
// pose. Taper their displacement down the shin so they cannot slide the feet
// even when the weight control is at rest. Separate cloth and hair stay free.
export function groundStandingLegs(points, base, support, layer, strength = 1) {
  if (!strength || !support?.stance || !supportsFeet(layer.bn)) return;
  const clothingY = support.stance.groundedClothingY;
  if (layer.bn === 'bottomwear' && (clothingY === null || layer.y + layer.h < clothingY)) return;
  const legSpan = support.supportY - support.hipY;
  for (let i = 0; i < points.length; i += 2) {
    const y = base[i + 1];
    if (y <= support.hipY) continue;
    const grounded = smooth((support.supportY - y) / legSpan);
    const follow = strength === 1 ? grounded : 1 - strength * (1 - grounded);
    points[i] = base[i] + (points[i] - base[i]) * follow;
    points[i + 1] = y + (points[i + 1] - y) * follow;
  }
}

// One map for every layer. Above the shoulders it is a rigid transform, so the
// face, eyelids, hair roots and neck stay registered regardless of layer size.
export function applyWeightShift(points, support, amount) {
  if (!support || !Number.isFinite(amount) || Math.abs(amount) < 1e-5) return;
  const weight = Math.max(-1, Math.min(1, amount));
  const shift = weight * support.travel, sink = weight * weight * support.travel * .10;
  const angle = -weight * support.lean, sin = Math.sin(angle), cosDelta = Math.cos(angle) - 1;
  const legSpan = support.supportY - support.hipY, torsoSpan = support.hipY - support.shoulderY;
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i], y = points[i + 1];
    if (y >= support.supportY) continue;
    const lift = smooth((support.supportY - y) / legSpan);
    const upper = smooth((support.hipY - y) / torsoSpan);
    const dx = x - support.hipX, dy = y - support.hipY;
    points[i] = x + shift * lift + upper * (cosDelta * dx - sin * dy);
    points[i + 1] = y + sink * lift + upper * (sin * dx + cosDelta * dy);
    if (support.stance && y > support.shoulderY) {
      const { left, right } = support.stance;
      const side = 2 * smooth((x - left) / (right - left)) - 1;
      // The loaded knee stays closer to its ankle while the free knee comes
      // inward. The pelvis rises slightly on the loaded side. Both fields are
      // shared by all drawings and fade continuously at hips, feet and neck.
      const knee = 4 * lift * (1 - lift);
      const load = side * weight;
      points[i] += shift * knee * (.20 - .42 * load);
      points[i + 1] -= support.travel * .22 * load * lift * (1 - upper);
    }
  }
}
