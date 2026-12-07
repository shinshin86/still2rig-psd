import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const [bundle] = await build({ configFile: false, logLevel: 'silent', build: { write: false,
  lib: { entry: fileURLToPath(new URL('../webui/src/rig/extendedAvatarMotion.ts', import.meta.url)), formats: ['es'] } } });
const { ExtendedAvatarMotion } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

const dt = 1 / 120;
const defaults = { body: 0, weightShift: 0, weightShiftFollow: .5, expressiveMotion: 1, detailMotion: 1,
  angleX: 0, angleY: 0, angleZ: 0, eyeX: 0, eyeY: 0, brow: 0, armY: 0, armPos: 0,
  foreheadShadow: 0, eyeDim: 0, conversationMotion: 0 };

function advance(motion, authored, { lively = 0, tracking = null, confidence = 0, voice = null } = {}) {
  const params = { ...authored };
  motion.balance(params, tracking, confidence);
  motion.pose(params, authored, tracking, confidence, voice, 1, motion.advanceReaction(dt), dt, 1,
    { idleHeadScale: 1, idleScale: 1 }, lively);
  return params;
}

test('extended fluid idle leaves body and weight grounded in either preset, including shaded and silent-conversation idle', () => {
  for (const lively of [0, 1]) for (const mood of [0, .9]) for (const conversationMotion of [0, 1]) {
    const motion = new ExtendedAvatarMotion();
    const authored = { ...defaults, foreheadShadow: mood, eyeDim: mood, conversationMotion };
    let maxHead = 0;
    for (let i = 0; i < 720; i++) {
      const { body, weightShift, angleZ } = advance(motion, authored, { lively });
      assert.equal(body, 0);
      assert.equal(weightShift, 0);
      maxHead = Math.max(maxHead, Math.abs(angleZ));
    }
    assert.ok(maxHead > .01);
  }
});

test('manual torso and weight requests stay available, and camera lean still contributes to weight shift', () => {
  const motion = new ExtendedAvatarMotion();
  const authored = { ...defaults, body: -.4, weightShift: .2 };
  const manual = advance(motion, authored, { lively: 1 });
  assert.equal(manual.body, -.4);
  assert.equal(manual.weightShift, .2);
  const tracked = advance(motion, authored, { lively: 1, tracking: { body: .6 }, confidence: .5 });
  assert.ok(Math.abs(tracked.weightShift - .32) < 1e-12);
  assert.equal(advance(motion, authored, { tracking: { body: .6 } }).weightShift, .2);
});

test('speech creates a small torso accent that returns to ground during silence', () => {
  const motion = new ExtendedAvatarMotion();
  const authored = { ...defaults, eyeX: .6, conversationMotion: 1 };
  for (let i = 0; i < 120; i++) assert.equal(advance(motion, authored).body, 0);
  let peak = 0;
  for (let i = 0; i < 120; i++) peak = Math.max(peak, advance(motion, authored, { voice: .8 }).body);
  assert.ok(peak > .01 && peak < .12);
  for (let i = 0; i < 120; i++) assert.equal(advance(motion, authored).body, 0);
});
