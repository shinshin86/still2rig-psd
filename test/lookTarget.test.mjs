import assert from 'node:assert/strict';
import test from 'node:test';
import { createLookTargetController } from '../webui/src/rig/lookTarget.mjs';

const neutral = { eyeX: 0, eyeY: 0, angleX: 0, angleY: 0 };
function render(control, frames, fps = 60, base = neutral, manual = neutral, camera = null, weight = 0) {
  let frame;
  for (let i = 0; i < frames; i++) {
    frame = { ...base };
    control.apply(frame, manual, camera, weight, 1 / fps);
  }
  return frame;
}

const near = (actual, expected, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} should be within ${epsilon} of ${expected}`);

test('look input leaves an untouched pose and all unrelated joints and expressions intact', () => {
  const control = createLookTargetController();
  const pose = { ...neutral, eyeX: -.25, eyeY: .19, angleX: .25, angleZ: .72,
    mouthOpen: .8, armPos: .6, armY: .3, body: -.25, eyeOpenL: .4, eyeSmile: .7 };
  assert.deepEqual(render(control, 10, 60, pose), pose);
  assert.equal(control.snapshot(), undefined);
  control.setTarget({ x: 1, y: 1 });
  const fixed = render(control, 60, 60, pose);
  for (const key in pose) if (!(key in neutral)) assert.equal(fixed[key], pose[key], key);
  control.setTarget(null);
  assert.deepEqual(render(control, 240, 60, pose), pose);
  assert.equal(control.snapshot(), undefined);
});

test('eyes lead the face, with opposite sign for downward face pitch and limited head travel', () => {
  const ctrl = createLookTargetController();
  ctrl.setTarget({ x: 5, y: 2 });
  const early = render(ctrl, 6);
  assert.ok(early.eyeX > .55 && early.eyeY > .47);
  assert.ok(early.angleX > 0 && early.angleX < .09);
  assert.ok(early.angleY < 0 && early.angleY > -.08);
  const end = render(ctrl, 180);
  assert.deepEqual(end, { eyeX: .86, eyeY: .74, angleX: .36, angleY: -.30 });
});

test('30 and 60 fps agree at each sample while acquiring, reversing and releasing', () => {
  function sequence(fps) {
    const ctrl = createLookTargetController(), output = [];
    for (const point of [{ x: .9, y: -.55 }, { x: -.7, y: .75 }, null]) {
      ctrl.setTarget(point);
      for (let i = 0; i < 7; i++) output.push(render(ctrl, fps / 10, fps));
    }
    return output;
  }
  const slow = sequence(30), fast = sequence(60);
  slow.forEach((pose, i) => {
    for (const key in neutral) near(pose[key], fast[i][key]);
  });
  assert.ok(fast[7].eyeX < 0 && fast[7].angleX > 0);
  assert.ok(fast[14].eyeX < 0 && Math.abs(fast[14].eyeX) < Math.abs(fast[13].eyeX));
});

test('a centered target looks straight ahead, then releases smoothly to the current idle pose', () => {
  const ctrl = createLookTargetController(), idle = { eyeX: .5, eyeY: -.4, angleX: .3, angleY: -.1 };
  ctrl.setTarget({ x: 0, y: 0 });
  const centered = render(ctrl, 180, 60, idle);
  for (const key in neutral) near(centered[key], 0);
  ctrl.setTarget(null);
  const start = render(ctrl, 1, 60, idle);
  assert.ok(start.eyeX > 0 && start.eyeX < .08);
  assert.ok(start.angleX > 0 && start.angleX < .01);
  const halfway = render(ctrl, 5, 60, idle);
  assert.ok(halfway.eyeX > start.eyeX && halfway.eyeX < idle.eyeX);
  assert.deepEqual(render(ctrl, 180, 60, idle), idle);
});

test('manual and tracked axes take priority and independent axes keep following', () => {
  const ctrl = createLookTargetController(), camera = { angleX: -.63, eyeY: 0 };
  ctrl.setTarget({ x: 1, y: 1 });
  render(ctrl, 60);
  const base = { eyeX: -.3, eyeY: 0, angleX: -.52, angleY: 0 };
  const manual = { ...neutral, eyeX: -.3 };
  const during = render(ctrl, 10, 60, base, manual, camera, .15);
  assert.equal(during.eyeX, base.eyeX); assert.equal(during.eyeY, base.eyeY);
  assert.equal(during.angleX, base.angleX); assert.ok(during.angleY < -.29);
  const resumed = render(ctrl, 1, 60, base, manual, camera, 0);
  assert.ok(resumed.angleX > base.angleX && resumed.angleX - base.angleX < .015);
  assert.ok(resumed.eyeY > 0 && resumed.eyeY < .1);
});

test('invalid coordinates release the target, and saved follower state resumes at the same pose', () => {
  const ctrl = createLookTargetController();
  ctrl.setTarget({ x: .8, y: -.5 }); render(ctrl, 11);
  const copy = createLookTargetController();
  copy.restore(ctrl.snapshot());
  copy.setTarget({ x: .8, y: -.5 });
  assert.deepEqual(render(copy, 12), render(ctrl, 12));
  ctrl.setTarget({ x: Infinity, y: 0 }); copy.setTarget(null);
  assert.deepEqual(render(ctrl, 10), render(copy, 10));
  assert.deepEqual(render(ctrl, 180), neutral);
});

test('repeated stream samples preserve progress and pose restoration cannot revive a stale target', () => {
  const continuous = createLookTargetController(), repeating = createLookTargetController();
  continuous.setTarget({ x: .8, y: .5 });
  for (let i = 0; i < 60; i++) {
    repeating.setTarget({ x: .8, y: .5 });
    assert.deepEqual(render(repeating, 1), render(continuous, 1));
    if (i === 29) {
      const old = repeating.snapshot();
      const restored = createLookTargetController();
      restored.setTarget(null);
      restored.restore(old);
      assert.deepEqual(render(restored, 240), neutral);
    }
  }
  continuous.setTarget(null);
  for (let i = 0; i < 150; i++) {
    repeating.setTarget(null);
    assert.deepEqual(render(repeating, 1), render(continuous, 1));
  }
});

test('posture response changes head timing while retaining the same eye target', () => {
  const sample = rate => {
    const control = createLookTargetController();
    control.setTarget({ x: .9, y: -.65 });
    const pose = { ...neutral };
    control.apply(pose, neutral, null, 0, .1, rate);
    return pose;
  };
  const slow = sample(.5), fast = sample(2);
  assert.equal(slow.eyeX, fast.eyeX);
  assert.equal(slow.eyeY, fast.eyeY);
  assert.ok(fast.angleX > slow.angleX && fast.angleY > slow.angleY);
});
