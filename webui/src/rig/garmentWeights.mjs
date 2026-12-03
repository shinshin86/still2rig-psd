const smooth = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

// Four neighbors, including neither the previous nor the next image row
// across its left/right edge.
function neighbors(index, columns, rows, visit) {
  const x = index % columns;
  if (x > 0) visit(index - 1);
  if (x + 1 < columns) visit(index + 1);
  if (index >= columns) visit(index - columns);
  if (index + columns < columns * rows) visit(index + columns);
}

// Use the sleeve's long axis even when the arm is raised or horizontal.
// The end nearest its shoulder is the attachment. Each separate sleeve
// gets its own axis; its counterpart may have a different length and pose.
function sleeveWeights(points, neckX, shoulderY, faceWidth) {
  let cx = 0, cy = 0;
  for (const p of points) { cx += p.x; cy += p.y; }
  cx /= points.length;
  cy /= points.length;
  let xx = 0, xy = 0, yy = 0;
  for (const p of points) {
    const dx = p.x - cx, dy = p.y - cy;
    xx += dx * dx; xy += dx * dy; yy += dy * dy;
  }
  const angle = .5 * Math.atan2(2 * xy, xx - yy);
  const ax = Math.cos(angle), ay = Math.sin(angle);
  const project = (x, y) => (x - cx) * ax + (y - cy) * ay;
  let lo = Infinity, hi = -Infinity;
  for (const p of points) {
    const t = project(p.x, p.y);
    lo = Math.min(lo, t); hi = Math.max(hi, t);
  }
  const shoulderX = neckX + Math.sign(cx - neckX) * faceWidth * .47;
  const rootAtLow = project(shoulderX, shoulderY) <= (lo + hi) / 2;
  return p => {
    const progress = (project(p.x, p.y) - lo) / Math.max(1, hi - lo);
    return smooth(((rootAtLow ? progress : 1 - progress) - .18) / .82);
  };
}

function skirtMobility(points, columns, top, height, faceHeight, atCrop, stepX) {
  const rows = new Map();
  let left = Infinity, right = -Infinity;
  for (const p of points) {
    left = Math.min(left, p.x); right = Math.max(right, p.x);
    if (p.y < top + .55 * height) continue;
    const row = Math.floor(p.i / columns);
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row).push(p.x);
  }
  let split = 0;
  for (const xs of rows.values()) {
    xs.sort((a, b) => a - b);
    const span = xs.at(-1) - xs[0];
    // A gap must separate two substantial strips on the same row. Tiny
    // notches in a pleated hem should not rigidify the whole garment.
    if (xs.some((x, i) => i > 0 && x - xs[i - 1] > Math.max(2 * stepX, .13 * span) &&
      xs[i - 1] - xs[0] > .15 * span && xs.at(-1) - x > .15 * span)) split++;
  }
  const legLike = split > rows.size * .6 || (right - left) < height * .38;
  const visible = smooth(height / (faceHeight * (atCrop ? .9 : .45)));
  return visible * (legLike ? .28 : 1);
}

// An upper-body portrait can end halfway down both arms. If most of a
// shirt's painted width continues into the crop, its sides are supported
// by the body below the frame. Driving their middle as a free hem while
// pinning both ends would bend the entire arm. A cuff ending well inside
// the frame still has its own free edge.
function croppedShirtGain(points, columns, stepY, faceHeight, canvasHeight) {
  const ends = new Float32Array(columns).fill(-Infinity);
  for (const p of points) {
    const col = p.i % columns;
    ends[col] = Math.max(ends[col], p.y);
  }
  let cutColumns = 0, paintedColumns = 0;
  for (const end of ends) {
    if (!Number.isFinite(end)) continue;
    paintedColumns++;
    if (canvasHeight - end <= 1.5 * stepY) cutColumns++;
  }
  const support = smooth((cutColumns / paintedColumns - .75) / .21);
  return ends.map(end => {
    const gap = Math.max(0, canvasHeight - end - 1.5 * stepY);
    return 1 - .96 * support * (1 - smooth(gap / (.2 * faceHeight)));
  });
}

// Mark clusters of short, sharply contrasting strokes on the fabric (bows,
// lettering, embroidery). A single silhouette edge or a gently shaded fold
// should not pin a whole sleeve. Integrate over a neighborhood so a mark and
// the fabric directly around it receive a continuous weight.
function sharpColorChange(data, i, j) {
  if (data[j + 3] < 220) return false;
  const dr = data[i] - data[j], dg = data[i + 1] - data[j + 1], db = data[i + 2] - data[j + 2];
  return Math.max(dr, dg, db) - Math.min(dr, dg, db) > 47 || Math.abs(dr + dg + db) > 330;
}

function printedDetail(hits, columns, rows, radius, minimumHits) {
  const stride = columns + 1;
  const sum = new Uint32Array(stride * (rows + 1));
  for (let y = 0; y < rows; y++) {
    let total = 0;
    for (let x = 0; x < columns; x++) {
      total += Number(hits[y * columns + x] >= minimumHits);
      sum[(y + 1) * stride + x + 1] = total + sum[y * stride + x + 1];
    }
  }
  return i => {
    const x = i % columns, y = Math.floor(i / columns);
    const l = Math.max(0, x - radius), r = Math.min(columns, x + radius + 1);
    const t = Math.max(0, y - radius), b = Math.min(rows, y + radius + 1);
    const marked = sum[b * stride + r] - sum[b * stride + l] - sum[t * stride + r] + sum[t * stride + l];
    return smooth((marked / ((r - l) * (b - t)) - .15) / .36);
  };
}

/** Sample the painted silhouette once when the PSD loads. A vertex receives
 * a fraction of the garment's allowed secondary motion in model space. */
export function createGarmentWeightField(kind, layer, anchors, canvasWidth, canvasHeight) {
  const { img } = layer;
  const cell = Math.max(1, Math.ceil(Math.max(img.width, img.height) / 112));
  const columns = Math.ceil(img.width / cell), rows = Math.ceil(img.height / cell);
  const occupied = new Uint8Array(columns * rows);
  const hits = kind === 'shirt' ? new Uint16Array(occupied.length) : null;
  const stepX = cell * layer.w / img.width, stepY = cell * layer.h / img.height;
  // Retain narrow painted outlines as well as solid fabric.
  for (let y = 0; y < img.height; y++) {
    const row = Math.floor(y / cell) * columns;
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4, cellIndex = row + Math.floor(x / cell);
      if (img.data[i + 3] < 24) continue;
      occupied[cellIndex] = 1;
      if (hits && x > 1 && y > 1 && img.data[i + 3] > 220) {
        if (sharpColorChange(img.data, i, i - 8) || sharpColorChange(img.data, i, i - 8 * img.width)) hits[cellIndex]++;
      }
    }
  }

  const faceWidth = Math.max(1, anchors.face.x1 - anchors.face.x0);
  const faceHeight = Math.max(1, anchors.face.y1 - anchors.face.y0);
  const neckX = anchors.neckPivot.cx;
  const decoration = hits && printedDetail(hits, columns, rows,
    Math.max(2, Math.round(faceWidth * .065 / stepX)), Math.max(1, Math.ceil(cell / 6)));
  const values = new Float32Array(occupied.length);
  const visited = new Uint8Array(occupied.length);
  const queue = [];
  for (let start = 0; start < occupied.length; start++) {
    if (!occupied[start] || visited[start]) continue;
    const component = [start];
    visited[start] = 1;
    let top = Infinity, bottom = -Infinity;
    const points = [];
    for (let k = 0; k < component.length; k++) {
      const i = component[k];
      const x = layer.x + (i % columns + .5) * stepX;
      const y = layer.y + (Math.floor(i / columns) + .5) * stepY;
      points.push({ i, x, y });
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      neighbors(i, columns, rows, j => {
        if (occupied[j] && !visited[j]) { visited[j] = 1; component.push(j); }
      });
    }
    if (points.length < 3) continue;
    const height = Math.max(stepY, bottom - top);
    const root = Math.max(top + .10 * height, Math.min(top + .36 * height, anchors.neckBottom - .09 * faceHeight));
    const atCrop = bottom + stepY >= canvasHeight;
    const cropGain = kind === 'shirt' && atCrop ? croppedShirtGain(points, columns, stepY, faceHeight, canvasHeight) : null;
    const rowLeft = new Float32Array(rows).fill(Infinity), rowRight = new Float32Array(rows).fill(-Infinity);
    if (kind === 'shirt') for (const p of points) {
      const row = Math.floor(p.i / columns);
      rowLeft[row] = Math.min(rowLeft[row], p.x); rowRight[row] = Math.max(rowRight[row], p.x);
    }
    const sleeve = kind === 'sleeve' && sleeveWeights(points, neckX, anchors.neckBottom + .1 * faceHeight, faceWidth);
    const hemMobility = kind === 'skirt' ? skirtMobility(points, columns, top, height, faceHeight, atCrop, stepX) : 0;
    for (const p of points) {
      const down = (p.y - top) / height;
      if (sleeve) {
        values[p.i] = sleeve(p);
      } else if (kind === 'skirt') {
        values[p.i] = smooth((down - .20) / .80) * hemMobility;
      } else {
        // Keep the placket, collar and central decoration on the torso. At
        // the sides allow cloth below the shoulder to trail the torso.
        const row = Math.floor(p.i / columns);
        const torsoCenter = (rowLeft[row] + rowRight[row]) / 2;
        const center = neckX + (torsoCenter - neckX) * smooth(down / .5);
        const radius = Math.max(.25 * faceWidth, (rowRight[row] - rowLeft[row]) * .18);
        const side = smooth((Math.abs(p.x - center) - radius) / (.38 * faceWidth));
        const belowShoulder = smooth((p.y - root) / Math.max(.30 * height, .19 * faceHeight));
        const hem = atCrop ? 0 : .25 * smooth((down - .75) / .25);
        values[p.i] = belowShoulder * (side + (1 - side) * hem) * (1 - decoration(p.i)) *
          (cropGain ? cropGain[p.i % columns] : 1);
      }
      queue.push(p.i);
    }
  }

  // The triangles crossing an alpha contour use vertices just outside the
  // paint. Extend the nearest painted weight into that interpolation band.
  const distance = new Uint16Array(values.length);
  const halo = Math.max(faceWidth / 7, canvasWidth / 20, stepX, stepY);
  const rings = Math.ceil(halo / Math.min(stepX, stepY)) + 1;
  for (let i = 0; i < queue.length; i++) {
    const source = queue[i];
    if (distance[source] >= rings) continue;
    neighbors(source, columns, rows, j => {
      if (occupied[j] || distance[j]) return;
      values[j] = values[source];
      distance[j] = distance[source] + 1;
      queue.push(j);
    });
  }

  return {
    sample(x, y) {
      const gx = Math.min(columns - 1, Math.max(0, (x - layer.x) / stepX - .5));
      const gy = Math.min(rows - 1, Math.max(0, (y - layer.y) / stepY - .5));
      const left = Math.floor(gx), top = Math.floor(gy);
      const right = Math.min(columns - 1, left + 1), lower = Math.min(rows - 1, top + 1);
      const tx = gx - left, ty = gy - top;
      const upper = values[top * columns + left] * (1 - tx) + values[top * columns + right] * tx;
      const bottom = values[lower * columns + left] * (1 - tx) + values[lower * columns + right] * tx;
      // A portrait cut by the frame has no spare ink beyond the cut. Fade
      // both axes near the edge while leaving the mid-sleeve free to move.
      const edge = Math.min(x, canvasWidth - x, canvasHeight - y);
      return (upper * (1 - ty) + bottom * ty) * smooth(edge / Math.max(2, faceWidth * .22));
    },
  };
}
