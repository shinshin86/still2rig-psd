import test from 'node:test';
import assert from 'node:assert/strict';
import { ARM_BEND_SPAN, ARM_INWARD_DEGREES, ARM_MAX_DEGREES, ARM_REST_MAX_DEGREES, armBend, armParameterDegrees, isArmLayer, locateArm, raiseAngle, swingArm } from '../webui/src/rig/armSwing.mjs';

// A 20x100 arm painted as a vertical bar on a 40x120 layer at (200, 100).
function paintedArm(x = 200) {
  const width = 40, height = 120, data = new Uint8ClampedArray(width * height * 4);
  for (let row = 10; row < 110; row += 1) for (let col = 10; col < 30; col += 1) data[4 * (row * width + col) + 3] = 255;
  return { x, y: 100, w: width, h: height, img: { width, height, data } };
}
const close = (a, b, tolerance = .0001) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);

test('only the two arm layers are swung', () => {
  assert.ok(isArmLayer('arm_left') && isArmLayer('arm_right'));
  assert.ok(!isArmLayer('handwear') && !isArmLayer('topwear') && !isArmLayer('arm'));
});

test('the shoulder pivot sits at the top of the paint and the axis points to the hand', () => {
  const arm = locateArm(paintedArm(), 150);
  close(arm.pivotX, 219.5, .01);
  close(arm.pivotY, 100 + 10 + 99 * .06, .01);
  close(arm.axisX, 0, .001);
  close(arm.axisY, 1, .001);
  assert.equal(arm.outward, 1);
  assert.equal(locateArm(paintedArm(100), 150).outward, -1);
  assert.equal(locateArm({ ...paintedArm(), img: { width: 40, height: 120, data: new Uint8ClampedArray(40 * 120 * 4) } }, 150), null);
});

test('the shoulder stays put while the hand turns outward on both sides', () => {
  for (const [x, outward] of [[200, 1], [60, -1]]) {
    const arm = locateArm(paintedArm(x), 150);
    const out = [0, 0];
    assert.equal(armBend(arm, arm.pivotX, arm.pivotY - 5), 0);
    swingArm(arm, armBend(arm, arm.pivotX, arm.pivotY), arm.pivotX, arm.pivotY, raiseAngle(arm, 10), out);
    close(out[0], arm.pivotX); close(out[1], arm.pivotY);
    const handX = arm.pivotX, handY = arm.pivotY + arm.length;
    assert.equal(armBend(arm, handX, handY), 1);
    swingArm(arm, 1, handX, handY, raiseAngle(arm, 10), out);
    assert.ok((out[0] - handX) * outward > 0, 'raising moves the hand away from the body');
    assert.ok(out[1] < handY, 'raising lifts the hand');
    close(Math.hypot(out[0] - arm.pivotX, out[1] - arm.pivotY), arm.length, .001);
  }
});

test('the bend eases in over the upper arm without a kink', () => {
  const arm = locateArm(paintedArm(), 150);
  let previous = 0;
  for (let step = 1; step <= 20; step += 1) {
    const along = ARM_BEND_SPAN * step / 20;
    const bend = armBend(arm, arm.pivotX, arm.pivotY + along * arm.length);
    assert.ok(bend >= previous && bend - previous < .12);
    previous = bend;
  }
  close(previous, 1);
});

// A diagonal arm held away from the body, as in an A-pose.
function spreadArm(degrees) {
  const width = 300, height = 300, data = new Uint8ClampedArray(width * height * 4);
  const slope = Math.tan(degrees * Math.PI / 180);
  for (let row = 10; row < 290; row += 1) {
    const centre = 20 + (row - 10) * slope;
    for (let col = Math.floor(centre - 8); col <= centre + 8; col += 1) if (col >= 0 && col < width) data[4 * (row * width + col) + 3] = 255;
  }
  return { x: 400, y: 0, w: width, h: height, img: { width, height, data } };
}

test('an arm drawn hanging beside the body rests as drawn', () => {
  assert.equal(locateArm(paintedArm(), 150).rest, 0);
  assert.equal(armParameterDegrees(0, 0), 0);
});

test('an arm held away from the body rests in towards the thigh, within the limit', () => {
  const small = locateArm(spreadArm(15), 300), wide = locateArm(spreadArm(40), 300);
  assert.ok(small.rest > 4 && small.rest < 8, `rest ${small.rest}`);
  assert.equal(wide.rest, ARM_REST_MAX_DEGREES);
  // The parameter is measured from the resting pose.
  close(armParameterDegrees(0, small.rest), -small.rest);
  close(armParameterDegrees(1, small.rest), ARM_MAX_DEGREES);
  close(armParameterDegrees(-1, small.rest), -small.rest - ARM_INWARD_DEGREES);
  // Resting brings the hand in towards the body.
  const out = [0, 0], handX = small.pivotX + small.axisX * small.length, handY = small.pivotY + small.axisY * small.length;
  swingArm(small, 1, handX, handY, raiseAngle(small, -small.rest), out);
  assert.ok(out[0] < handX);
});
