// An arm and its cuff may share a layer or touch across several layers. Use
// their painted union to find a continuous limb reaching a supported shoulder.
export function isArmLayer(name) {
  const part = name.toLowerCase().replace(/_\d+$/, '')
    .replace(/^(?:left|right)[ _-]+|[ _-]+(?:l|r|left|right)$/, '');
  return ['arm', 'upper arm', 'forearm', 'hand', 'handwear', 'sleeve'].includes(part);
}

function paintedAt(layer, x, y) {
  const u = Math.floor((x - layer.x) * layer.img.width / layer.w);
  const v = Math.floor((y - layer.y) * layer.img.height / layer.h);
  return u >= 0 && u < layer.img.width && v >= 0 && v < layer.img.height &&
    layer.img.data[(v * layer.img.width + u) * 4 + 3] >= 72;
}

export function findArmJoints(layers, anchors, canvas) {
  const arms = layers.filter(layer => isArmLayer(layer.name));
  const torso = layers.filter(layer => /^(topwear|torso|body)(?:_\d+)?$/.test(layer.name));
  const joints = { left: null, right: null };
  if (!arms.length || !torso.length) return joints;
  const fw = anchors.face.x1 - anchors.face.x0, fh = anchors.face.y1 - anchors.face.y0;
  const cx = anchors.neckPivot.cx, shoulderY = anchors.neckBottom;
  const step = Math.max(1, fw / 48, canvas.w / 240, canvas.h / 240);
  if (fw < 1 || fh < 1) return joints;
  const top = Math.min(...arms.map(layer => layer.y));
  const bottom = Math.max(...arms.map(layer => layer.y + layer.h));
  for (const side of ['left', 'right']) {
    // Front-facing artwork: the character's left arm is on screen right.
    const sign = side === 'left' ? 1 : -1;
    const rows = [];
    let ambiguous = false;
    for (let y = top + step / 2; y < bottom; y += step) {
      let first, last, count = 0, overlap = 0;
      for (let x = cx + sign * step / 2; x >= 0 && x < canvas.w; x += sign * step) {
        if (!arms.some(layer => paintedAt(layer, x, y))) continue;
        if (first === undefined) first = x;
        if (Math.abs(x - cx) < fw * .12 || (last !== undefined && Math.abs(x - last) > 2.5 * step)) ambiguous = true;
        last = x;
        count++;
        if (torso.some(layer => paintedAt(layer, x, y))) overlap++;
      }
      if (!count) continue;
      const lo = Math.min(first, last), hi = Math.max(first, last);
      const previous = rows.at(-1);
      if (previous && (y - previous.y > 1.5 * step || previous.hi + step < lo || hi + step < previous.lo)) ambiguous = true;
      rows.push({ y, inner: first, lo, hi, width: count * step, overlap: overlap / count });
    }
    if (ambiguous || !rows.length) continue;
    const root = rows[0].y, end = rows.at(-1).y;
    const widths = rows.map(row => row.width).sort((a, b) => a - b);
    const width = widths[widths.length >> 1];
    if (root < shoulderY - .32 * fh || root > shoulderY + .28 * fh ||
        end - root < .62 * fh || width < .12 * fw || width > .74 * fw) continue;
    const distal = rows.slice(Math.floor(rows.length * .65));
    if (distal.filter(row => row.overlap > .72).length > distal.length / 2) continue;
    const mount = rows.filter(row => row.y <= root + .19 * fh);
    const touchesTorso = mount.some(row => {
      for (let inset = 0; inset <= .15 * fw; inset += step) {
        if (torso.some(layer => paintedAt(layer, row.inner - sign * inset, row.y))) return true;
      }
      return false;
    });
    if (!touchesTorso) continue;
    const x = mount.reduce((sum, row) => sum + (row.lo + row.hi) / 2, 0) / mount.length;
    if (Math.abs(x - cx) < .35 * fw || Math.abs(x - cx) > 1.35 * fw) continue;
    // Also recognize a bust cropped inside a larger transparent canvas.
    const cropped = end >= canvas.h - 2 * step || torso.some(layer =>
      Math.abs(layer.y + layer.h - end) < .09 * fh && rows.at(-1).width > .12 * fw);
    let seamY = root + .23 * fh;
    // A cut-out sleeve may have only a sliver of the seam painted underneath.
    // Keep that common outline closed until the torso and sleeve part naturally.
    const upper = rows.filter(row => row.y >= seamY && row.y < root + .60 * fh);
    if (upper.length && upper.reduce((sum, row) => sum + row.overlap, 0) / upper.length < .18) {
      let clearHeight = 0;
      for (const row of rows.filter(row => row.y >= seamY)) {
        clearHeight = row.overlap === 0 ? clearHeight + step : 0;
        if (clearHeight >= .12 * fh) break;
        if (row.overlap > 0) seamY = row.y + step;
      }
    }
    if (end - seamY < .22 * fh) continue;
    joints[side] = { x, y: root + .10 * fh, sign, faceHeight: fh, seamY, cropY: cropped ? end : null };
  }
  return joints;
}

function smooth(t) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

export function armPose(joint, amount) {
  if (!joint || !(amount > 0)) return null;
  const angle = -joint.sign * .065 * Math.min(1, amount);
  const sin = Math.sin(angle), cosDelta = Math.cos(angle) - 1;
  return (x, y, output, index) => {
    const dx = x - joint.x, dy = y - joint.y;
    // Keep the shoulder seam in place. The forearm, hand and cuff share one
    // rigid rotation below this transition, even across layer boundaries.
    const weight = smooth((y - joint.seamY) / (.46 * joint.faceHeight));
    const crop = joint.cropY === null ? 1 : smooth((joint.cropY - y) / (.16 * joint.faceHeight));
    output[index] = x + (dx * cosDelta - dy * sin) * weight;
    output[index + 1] = y + (dx * sin + dy * cosDelta) * weight * crop;
  };
}
