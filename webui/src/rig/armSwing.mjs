const smooth = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

// Fraction of the shoulder-to-hand length over which the arm bends away from
// the body. Vertices before it stay with the shoulder, so the root never
// separates from the bodice.
export const ARM_BEND_SPAN = .32;
// Lift above the drawn pose at the top of the arm parameter. Lifting exposes
// painted body, so it stays small.
export const ARM_MAX_DEGREES = 10;
// The resting pose brings an arm drawn held away from the body (an A-pose)
// part of the way in towards the thigh, by at most this much. An arm already drawn hanging
// beside the body rests as drawn.
export const ARM_REST_MAX_DEGREES = 14;
// Below the resting pose the hands may come only a little further in.
export const ARM_INWARD_DEGREES = 5;
// The front pose enters and leaves opened out by this much.
export const ARM_FRONT_HANDOFF_DEGREES = 8;
// Share of the drawn spread taken in at rest. Closing the arms all the way
// looks wrong for art drawn with open arms.
export const ARM_REST_SHARE = .5;

// Degrees of lift for the arm parameter: 0 is the resting pose, 1 lifts the
// arm 10 degrees above the drawing and -1 brings it a little further in.
export const armParameterDegrees = (value, rest = 0) => {
  const v = Math.max(-1, Math.min(1, value));
  return v >= 0 ? -rest + v * (rest + ARM_MAX_DEGREES) : -rest + v * ARM_INWARD_DEGREES;
};

export const isArmLayer = name => name === 'arm_left' || name === 'arm_right';
export const isFrontArmLayer = name => name === 'arm_left_front' || name === 'arm_right_front';

// Find the shoulder pivot and the direction towards the hand from the painted
// pixels of an arm layer. The pivot sits a little below the top of the paint,
// at the centre of the shoulder band; the hand is the centre of the lowest
// band. `outward` is +1 when the arm lies to the right of the body centre.
export function locateArm(layer, bodyCenterX) {
  const { img } = layer;
  if (!img) return null;
  const sx = layer.w / img.width, sy = layer.h / img.height;
  let top = Infinity, bottom = -Infinity;
  for (let row = 0; row < img.height; row += 1) {
    for (let col = 0; col < img.width; col += 1) {
      if (img.data[4 * (row * img.width + col) + 3] < 128) continue;
      top = Math.min(top, row); bottom = Math.max(bottom, row);
      break;
    }
  }
  if (!Number.isFinite(top) || bottom - top < 8) return null;
  const band = (from, to) => {
    let sum = 0, count = 0;
    for (let row = Math.floor(from); row <= Math.ceil(to); row += 1) {
      for (let col = 0; col < img.width; col += 1) {
        if (img.data[4 * (row * img.width + col) + 3] < 128) continue;
        sum += col; count += 1;
      }
    }
    return count ? sum / count : null;
  };
  const span = bottom - top;
  const shoulderX = band(top, top + span * .12), handX = band(bottom - span * .12, bottom);
  if (shoulderX === null || handX === null) return null;
  const pivotX = layer.x + shoulderX * sx, pivotY = layer.y + (top + span * .06) * sy;
  const handPointX = layer.x + handX * sx, handPointY = layer.y + (bottom - span * .06) * sy;
  const length = Math.hypot(handPointX - pivotX, handPointY - pivotY);
  if (length < 1) return null;
  const outward = pivotX >= bodyCenterX ? 1 : -1;
  // Rest with the hand a little outside the shoulder line, as a relaxed arm
  // hangs beside the thigh.
  const spread = Math.atan2(outward * (handPointX - pivotX), handPointY - pivotY);
  const beside = Math.asin(Math.min(1, .1 * Math.abs(pivotX - bodyCenterX) / length));
  const rest = Math.max(0, Math.min(ARM_REST_MAX_DEGREES, ARM_REST_SHARE * (spread - beside) * 180 / Math.PI));
  return { pivotX, pivotY, axisX: (handPointX - pivotX) / length, axisY: (handPointY - pivotY) / length, length,
    outward, rest };
}

// 0 at and above the shoulder, 1 from ARM_BEND_SPAN of the arm onwards.
export function armBend(arm, x, y) {
  const along = ((x - arm.pivotX) * arm.axisX + (y - arm.pivotY) * arm.axisY) / arm.length;
  return smooth(along / ARM_BEND_SPAN);
}

// Screen rotation in degrees (clockwise positive) that lifts this hand away
// from the body by `raise` degrees.
export const raiseAngle = (arm, raise) => -arm.outward * raise;

// `angle` is a clockwise screen rotation in degrees. The bend weight scales
// the angle, not the displacement, so the arm keeps its length while the
// root eases into the shoulder.
export function swingArm(arm, bend, x, y, degrees, out) {
  const angle = degrees * bend * Math.PI / 180;
  const rx = x - arm.pivotX, ry = y - arm.pivotY;
  const c = Math.cos(angle), s = Math.sin(angle);
  out[0] = arm.pivotX + rx * c - ry * s;
  out[1] = arm.pivotY + rx * s + ry * c;
  return out;
}
