import test from 'node:test';
import assert from 'node:assert/strict';
import { readFace, mapFace, neutralInput, smoothInput, AdaptivePosture, TrackingPose } from '../webui/src/tracking/pose.mjs';
const options = { mirror: false, sensitivity: 1, smoothing: 0.5 };
const face = (shapes = {}, angles = {}) => ({ yaw: 0, pitch: 0, roll: 0, shapes, ...angles });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);

test('face rotation removes column scale and rejects invalid matrices', () => {
  const a = Math.PI / 6;
  const raw = readFace([2 * Math.cos(a), 0, -2 * Math.sin(a), 0, 0, 3, 0, 0, 4 * Math.sin(a), 0, 4 * Math.cos(a), 0, 0, 0, 0, 1], []);
  near(raw.yaw, 30); near(raw.pitch, 0); near(raw.roll, 0);
  assert.equal(readFace(Array(16).fill(0), []), null);
  assert.equal(readFace(Array(16).fill(NaN), []), null);
});
test('neutral calibration, angular wrap, angle bounds and mirror', () => {
  const current = face({}, { yaw: -179, pitch: 90, roll: 90 });
  const neutral = face({}, { yaw: 179 });
  const mapped = mapFace(current, neutral, options);
  near(mapped.angleX, 2 / 20);
  assert.equal(mapped.angleY, -1); assert.equal(mapped.angleZ, -1);
  near(mapFace(current, neutral, { ...options, mirror: true }).angleX, -mapped.angleX);
  const self = mapFace(current, current, options);
  near(self.angleX, 0); near(self.angleY, 0); near(self.angleZ, 0);
});
test('blink closes immediately, normalizes neutral eyelids and swaps sides', () => {
  const current = face({ eyeBlinkLeft: 0.85, eyeBlinkRight: 0.25 });
  const neutral = face({ eyeBlinkRight: 0.25 });
  const normal = mapFace(current, neutral, options);
  assert.equal(normal.eyeOpenL, 0); assert.equal(normal.eyeOpenR, 1);
  const mirrored = mapFace(current, neutral, { ...options, mirror: true });
  assert.equal(mirrored.eyeOpenR, 0); assert.equal(mirrored.eyeOpenL, 1);
});
test('mouth, gaze and brows stay bounded and respond independently', () => {
  const value = mapFace(face({ jawOpen: 0.8, mouthClose: 0.3, mouthPucker: 0.6, browInnerUp: 0.7, eyeLookUpLeft: 1, eyeLookUpRight: 1, eyeLookOutRight: 1 }), null, options);
  near(value.mouthOpen, 0.5); near(value.mouthForm, 0.6); near(value.brow, 0.7);
  near(value.eyeY, -1); near(value.eyeX, 1);
  assert.equal(mapFace(face({ mouthSmileLeft: 1, mouthSmileRight: 1 }), null, options).mouthForm, -1);
});
test('smoothing is independent of sample rate and never delays blinks', () => {
  const target = { ...neutralInput, angleX: 0.7, eyeOpenL: 0 };
  const one = smoothInput(neutralInput, target, 0.1, 0.5);
  const half = smoothInput(neutralInput, target, 0.05, 0.5);
  near(smoothInput(half, target, 0.05, 0.5).angleX, one.angleX);
  assert.equal(half.eyeOpenL, 0);
});
test('face loss fades after grace interval and calibration needs a recent face', () => {
  const pose = new TrackingPose();
  assert.equal(pose.calibrate(0), false);
  pose.update(face(), 100);
  assert.equal(pose.calibrate(100), true);
  const tracking = pose.sample(400, 0.3, options);
  assert.equal(tracking.visible, true);
  pose.update(null, 550);
  assert.equal(pose.calibrate(601), false);
  const missing = pose.sample(650, 0.25, options);
  assert.equal(missing.visible, false);
  assert.ok(missing.weight < tracking.weight);
  assert.equal(pose.sample(2000, 2, options).weight, 0);
});

test('a corroborated side view holds posture alone and eventually releases it', () => {
  for (const fps of [15, 60]) {
    const pose = new TrackingPose();
    for (let i = 0; i <= fps; i++) {
      pose.update(face({ eyeBlinkLeft: 1, jawOpen: 1 }, { yaw: -38 }), 1000 * i / fps);
      pose.sample(1000 * i / fps, 1 / fps, options);
    }
    for (let i = 1; i <= 9 * fps; i++) {
      const state = pose.sample(1000 + 1000 * i / fps, 1 / fps, options);
      if (i === fps) {
        assert.equal(state.visible, false);
        assert.deepEqual(Object.keys(state.input).sort(), ['angleX', 'angleY', 'angleZ', 'body']);
        assert.ok(state.input.angleX * state.weight < -.8);
      }
      if (i === 5 * fps) assert.ok(state.weight > .3 && state.weight < .6);
      if (i === 9 * fps) assert.equal(state.weight, 0);
    }
  }
});

test('one outlying side view or motion to the opposite side cannot prolong loss', () => {
  for (const previous of [-40, 0]) {
    const pose = new TrackingPose();
    pose.update(face({}, { yaw: previous }), 0);
    pose.update(face({}, { yaw: 40 }), 100);
    pose.sample(100, .1, options);
    assert.equal(pose.sample(2500, 2.4, options).weight, 0);
  }
});

test('reacquisition blends from the displayed turn while a fresh blink responds immediately', () => {
  const pose = new TrackingPose(), settings = { ...options, smoothing: .4 };
  for (let t = 0; t <= 1000; t += 50) {
    pose.update(face({ jawOpen: 1 }, { yaw: 40 }), t);
    pose.sample(t, .05, settings);
  }
  let last;
  for (let t = 1050; t <= 5500; t += 50) last = pose.sample(t, .05, settings);
  const effective = last.weight * last.input.angleX;
  pose.update(face({ eyeBlinkLeft: 1 }, { yaw: -40 }), 5550);
  const first = pose.sample(5610, .11, settings);
  near(first.weight * first.input.angleX, effective);
  assert.equal(first.input.eyeOpenL, 0);
  assert.equal(first.input.mouthOpen, 0);
  assert.ok(pose.sample(5710, .1, settings).input.angleX < first.input.angleX);
  near(pose.sample(5810, .1, settings).input.angleX, mapFace(face({}, { yaw: -40 }), null, settings).angleX);
});

test('calibration and a changed mirror setting clear a held profile', () => {
  for (const calibrate of [true, false]) {
    const pose = new TrackingPose();
    pose.update(face({}, { yaw: 30 }), 0);
    pose.update(face({}, { yaw: 38 }), 50);
    pose.sample(50, .05, options);
    if (calibrate) assert.ok(pose.calibrate(51));
    const state = pose.sample(2500, 2.45, { ...options, mirror: !calibrate });
    assert.equal(state.weight, 0);
  }
});

function pitchFace(degrees) {
  const a = degrees * Math.PI / 180;
  return readFace([1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1], []);
}
test('looking up raises the head and pupils in renderer coordinates, with either mirror setting', () => {
  const neutral = pitchFace(5);
  for (const mirror of [false, true]) {
    const settings = { ...options, mirror };
    const up = mapFace(pitchFace(-15), neutral, settings);
    const down = mapFace(pitchFace(25), neutral, settings);
    assert.ok(up.angleY > 0, 'upward pitch maps to the renderer positive/up direction');
    assert.ok(down.angleY < 0);
    const gazeUp = mapFace(face({ eyeLookUpLeft: 0.6, eyeLookUpRight: 0.6 }), null, settings);
    const gazeDown = mapFace(face({ eyeLookDownLeft: 0.6, eyeLookDownRight: 0.6 }), null, settings);
    assert.ok(gazeUp.eyeY < 0, 'negative eyeY moves pupils upward on screen');
    assert.ok(gazeDown.eyeY > 0);
  }
});
test('sensitivity supports three while the full head limit remains unchanged', () => {
  const small = face({}, { yaw: 4, pitch: -4, roll: 4 });
  const normal = mapFace(small, null, options);
  const stronger = mapFace(small, null, { ...options, sensitivity: 1.5 });
  const maximum = mapFace(small, null, { ...options, sensitivity: 3 });
  for (const key of ['angleX', 'angleY', 'angleZ']) {
    near(stronger[key], normal[key] * 1.5);
    near(maximum[key], normal[key] * 3);
  }
  near(mapFace(small, null, { ...options, sensitivity: 100 }).angleX, maximum.angleX);
  const limited = mapFace(face({}, { yaw: 80, pitch: -80, roll: 80 }), null, { ...options, sensitivity: 3 });
  near(limited.angleX, 1); near(limited.angleY, 1); near(limited.angleZ, -1);
});
test('horizontal pose, gaze and tilt flip together when mirroring is enabled', () => {
  const sample = face({ eyeLookOutRight: 0.4, eyeLookInLeft: 0.4 }, { yaw: 10, roll: 10 });
  const direct = mapFace(sample, null, options);
  const mirrored = mapFace(sample, null, { ...options, mirror: true });
  for (const key of ['angleX', 'angleZ', 'eyeX']) {
    near(mirrored[key], -direct[key]);
  }
  assert.ok(direct.angleX > 0 && direct.eyeX > 0 && direct.angleZ < 0);
});

test('body motion and small gaze scores receive the stronger mapping', () => {
  const mapped = mapFace(face({ eyeLookOutRight: 0.15, eyeLookUpLeft: 0.2, eyeLookUpRight: 0.2 }, { yaw: 55, roll: -60 }), null, options);
  near(mapped.angleX, 1); near(mapped.angleZ, 1); near(mapped.body, 0.5);
  near(mapped.eyeX, 0.3); near(mapped.eyeY, -0.4);
});

test('raw camera cadence suppresses still jitter and responds faster to a deliberate turn', () => {
  for (const fps of [15, 30, 60]) {
    const pose = new TrackingPose(), settings = { ...options, smoothing: .3 };
    let fixed = { angleX: 0 }, jitter = 0, fixedJitter = 0, turn = Infinity, fixedTurn = Infinity;
    for (let n = 0; n < fps * 3; n++) {
      const time = n * 1000 / fps;
      const angleX = n >= fps * 2 ? 1 : n === 0 ? 0 : (n % 2 ? .01 : -.01);
      const yaw = n >= fps * 2 ? 55 : angleX * 20;
      const eyeBlinkLeft = n === fps * 2 ? 1 : 0;
      pose.update(face({ eyeBlinkLeft }, { yaw }), time);
      const { input } = pose.sample(time, 1 / fps, settings);
      fixed = smoothInput(fixed, { angleX }, 1 / fps, settings.smoothing);
      assert.equal(input.eyeOpenL, 1 - eyeBlinkLeft);
      assert.equal(pose.sample(time + 2, .002, settings).input.angleX, input.angleX);
      if (n >= fps && n < fps * 2) {
        jitter += input.angleX ** 2;
        fixedJitter += fixed.angleX ** 2;
      }
      if (n >= fps * 2) {
        if (input.angleX >= .9) turn = Math.min(turn, n);
        if (fixed.angleX >= .9) fixedTurn = Math.min(fixedTurn, n);
      }
    }
    assert.ok(Math.sqrt(jitter / fixedJitter) < .7);
    assert.ok(turn < fixedTurn);
  }
});

test('sparse inputs, disabled smoothing and reacquisition each reset their own posture history', () => {
  const posture = new AdaptivePosture();
  assert.deepEqual(posture.sample({ angleX: 0, eyeOpenL: 1 }, 0, .5), { angleX: 0 });
  assert.ok(posture.sample({ angleX: 1, body: .2 }, 30, .5).angleX < 1);
  assert.deepEqual(posture.sample({ body: 0 }, 40, 0), { body: 0 });
  assert.deepEqual(posture.sample({ angleX: -.5 }, 50, .5), { angleX: -.5 });
  assert.equal(posture.sample({ angleX: .5 }, 600, .5).angleX, .5);
  posture.reset();
  assert.equal(posture.sample({ angleX: -.2 }, 600, .5).angleX, -.2);

  const pose = new TrackingPose();
  pose.update(face({}, { yaw: 4 }), 300);
  pose.update(face({}, { yaw: -4 }), 290);
  assert.equal(pose.sample(310, .01, options).input.angleX, .2);
  assert.equal(pose.sample(320, .01, { ...options, mirror: true }).input.angleX, -.2);
  assert.ok(pose.calibrate(325));
  assert.equal(pose.sample(330, .01, options).input.angleX, 0);
});

test('large turns use the remaining PSD travel without changing small movements or introducing a jump', () => {
  for (const gain of [.25, 1, 1.5, 3]) {
    const settings = { ...options, sensitivity: gain };
    for (const [key, raw, end, sign] of [['angleX', 'yaw', 55, 1], ['angleY', 'pitch', 35, -1], ['angleZ', 'roll', 60, -1]]) {
      const value = degrees => sign * mapFace(face({}, { [raw]: degrees }), null, settings)[key];
      const limit = Math.max(20 / gain, end);
      near(value(4), 4 * gain / 20);
      assert.ok(Math.abs((value(4.001) - value(4)) / .001 - gain / 20) < .0001);
      for (let degree = 1; degree <= limit; degree++) {
        assert.ok(value(degree) > value(degree - 1));
        near(value(-degree), -value(degree));
      }
      near(value(limit), 1);
      near(value(90), 1);
    }
  }
});

test('the avatar tilts in the same direction as the camera eye line, including mirror and calibration', () => {
  const rotation = angle => {
    const a = Math.PI * angle / 180, c = Math.cos(a), s = Math.sin(a);
    return readFace([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1], []);
  };
  for (const turn of [-40, 40]) for (const mirror of [true, false]) {
    const mapped = mapFace(rotation(10 + turn), rotation(10), { ...options, mirror });
    const screenSlope = -Math.sin(turn * Math.PI / 180) * (mirror ? -1 : 1);
    assert.equal(Math.sign(mapped.angleZ), Math.sign(screenSlope));
  }
});
