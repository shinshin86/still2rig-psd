const smooth = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

// The rigger supplies cropped, alpha-based bounds in PSD coordinates (including
// white artwork). Ignore hands and hair: their tips don't locate the pelvis.
export function locateWeightShift(layers, anchors, canvasWidth, canvasHeight) {
  const faceHeight = anchors.face.y1 - anchors.face.y0;
  const faceWidth = anchors.face.x1 - anchors.face.x0;
  const shoulderY = Math.max(anchors.face.y1, anchors.neckBottom);
  if (faceHeight < 1 || faceWidth < 1) return null;

  let bottom = shoulderY, legBottom = shoulderY, shoeBottom = shoulderY;
  let waist = Infinity, sideCropped = false;
  for (const layer of layers) {
    const leg = /^(?:leg|legs|legwear)$/.test(layer.bn);
    const shoe = /^(?:foot|feet|footwear|shoes?|boots?)$/.test(layer.bn);
    const lower = layer.bn === 'bottomwear' || layer.bn === 'skirt';
    const torso = layer.bn === 'topwear' || layer.bn === 'body' || layer.bn === 'torso';
    if (!(torso || lower || leg || shoe)) continue;
    const edge = Math.min(canvasHeight, layer.y + layer.h);
    if (torso && (layer.x <= 1 || layer.x + layer.w >= canvasWidth - 1)) sideCropped = true;
    if (lower && layer.y > shoulderY) waist = Math.min(waist, layer.y);
    if (leg || lower) legBottom = Math.max(legBottom, edge);
    if (shoe) shoeBottom = Math.max(shoeBottom, edge);
    bottom = Math.max(bottom, edge);
  }
  const visible = bottom - shoulderY;
  if (visible < faceHeight * .25) return null;

  // A cropped skirt or trouser top is not a foot anchor. A long, fully
  // visible lower silhouette can provide one even when shoes share its layer.
  const standing = shoeBottom - shoulderY > faceHeight ||
    (legBottom - shoulderY > faceHeight * 2.65 && legBottom < canvasHeight - 2);
  // Include the interpolation cell above the feet. A painted sole otherwise
  // inherits a fraction of the neighboring shin vertex despite fixed anchors.
  const cell = 42 * Math.max(.6, canvasWidth / 768);
  const supportBand = standing ? Math.min(faceHeight * .24 + cell, visible * .17)
    : Math.min(faceHeight * .025, visible * .07);
  const supportY = bottom - supportBand;
  const hipFrac = standing ? .40 : .65;
  const nominalHip = shoulderY + visible * hipFrac;
  const hipY = standing && waist > shoulderY + visible * .23 && waist < shoulderY + visible * .57
    ? waist : nominalHip;
  const travel = Math.min(faceWidth * (standing ? .14 : .055), visible * (standing ? .09 : .055)) * (sideCropped ? .65 : 1);
  return { supportY, hipY, shoulderY, hipX: anchors.neckPivot.cx, standing, travel,
    lean: Math.min(.045, .48 * travel / Math.max(1, hipY - anchors.face.cy)) };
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
  }
}
