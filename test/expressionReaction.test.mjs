import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const entry = fileURLToPath(new URL('../webui/src/rig/expressionReaction.ts', import.meta.url));
const [bundle] = await build({ configFile: false, logLevel: 'silent', build: {
  lib: { entry, formats: ['es'] }, write: false,
} });
const { createExpressionReaction, startExpressionReaction, advanceExpressionReaction,
  createExpressionStance, setExpressionStance, advanceExpressionStance } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

const neutral = { bodyLift: 0, angleX: 0, angleY: 0, angleZ: 0, body: 0, eyeX: 0, eyeY: 0, armLift: 0, blinkCue: 'none' };
function advance(state, time, fps = 120) {
  return Array.from({ length: Math.round(time * fps) }, () => advanceExpressionReaction(state, 1 / fps));
}

test('joy and wink anticipate down and lift once with a tilt and arm gesture', () => {
  for (const id of ['joy', 'wink']) {
    const state = createExpressionReaction();
    assert.deepEqual(advanceExpressionReaction(state, 1 / 60), neutral);
    startExpressionReaction(state, id);
    const reaction = advance(state, 1);
    assert.ok(reaction.some(pose => pose.bodyLift < -1));
    assert.ok(reaction.some(pose => pose.bodyLift > 4 && pose.angleZ > .16 && pose.angleY < -.1 && pose.armLift > 3));
    const signs = reaction.map(pose => Math.sign(pose.bodyLift)).filter(Boolean);
    assert.equal(signs[0], -1);
    assert.equal(signs.at(-1), 1);
    assert.equal(signs.filter((value, i) => i > 0 && value !== signs[i - 1]).length, 1);
    assert.deepEqual(reaction.at(-1), neutral);
  }
});

test('startle, firm and shy reactions use their own pose and blink cue', () => {
  for (const [ids, cue, predicate] of [
    [['surprised', 'flustered'], 'double', pose => pose.bodyLift > 4.5 && pose.angleY > .15 && pose.angleX < 0],
    [['angry', 'unamused'], 'hold', pose => pose.bodyLift < -3 && pose.angleY < -.15],
    [['sad', 'shy'], 'none', pose => pose.bodyLift < -2 && pose.angleZ > .08 && pose.eyeX > .17 && pose.eyeY > .15],
  ]) {
    for (const id of ids) {
      const state = createExpressionReaction();
      startExpressionReaction(state, id);
      const reaction = advance(state, 1);
      assert.ok(reaction.some(predicate), id);
      assert.deepEqual(reaction.filter(pose => pose.blinkCue !== 'none').map(pose => pose.blinkCue), cue === 'none' ? [] : [cue], id);
      if (cue === 'double') assert.equal(reaction.findIndex(pose => pose.blinkCue === cue), 47);
      assert.deepEqual(reaction.at(-1), neutral);
    }
  }
});

test('redundant calls preserve progress, non-neutral gestures alternate, and neutral releases continuously', () => {
  const state = createExpressionReaction();
  startExpressionReaction(state, 'neutral');
  assert.deepEqual(advanceExpressionReaction(state, 0), neutral);
  startExpressionReaction(state, 'joy');
  const peak = advance(state, .23).at(-1);
  startExpressionReaction(state, 'joy');
  assert.deepEqual(advanceExpressionReaction(state, 0), peak);
  startExpressionReaction(state, 'neutral');
  assert.deepEqual(advanceExpressionReaction(state, 0), peak);
  assert.ok(advance(state, .14).at(-1).bodyLift < peak.bodyLift * .55);
  assert.deepEqual(advance(state, .20).at(-1), neutral);
  startExpressionReaction(state, 'wink');
  assert.ok(advance(state, .23).at(-1).angleZ < -.16);
});

test('expression envelopes agree at 30, 60 and 120 fps and restore through structuredClone', () => {
  function run(fps) {
    const state = createExpressionReaction();
    startExpressionReaction(state, 'surprised');
    const result = advance(state, 1, fps);
    return result.filter((_, i) => (i + 1) % (fps / 30) === 0);
  }
  const at30 = run(30);
  for (const fps of [60, 120]) {
    for (const [i, pose] of run(fps).entries()) {
      for (const [key, value] of Object.entries(pose)) {
        if (key === 'blinkCue') assert.equal(value, at30[i][key]);
        else assert.ok(Math.abs(value - at30[i][key]) < 1e-10, key);
      }
    }
  }
  const state = createExpressionReaction();
  startExpressionReaction(state, 'sad');
  advance(state, .19);
  startExpressionReaction(state, 'neutral');
  advance(state, .04);
  assert.deepEqual(advance(structuredClone(state), .5), advance(state, .5));
});

test('expression stances share the reaction side, hold, and return to exact neutral', () => {
  const reaction = createExpressionReaction(), stance = createExpressionStance();
  const rest = advanceExpressionStance(stance, 0);
  startExpressionReaction(reaction, 'joy');
  setExpressionStance(stance, reaction.id, reaction.side);
  assert.deepEqual(advanceExpressionStance(stance, 0), rest);
  const half = advanceExpressionStance(stance, .175);
  assert.ok(half.angleZ > 0 && half.angleZ < .075 && half.tempo > 1 && half.tempo < 1.14);
  const joy = advanceExpressionStance(stance, 1.20);
  assert.equal(joy.bodyLift, .7);
  assert.equal(joy.angleZ, .075);
  assert.equal(Math.sign(joy.angleZ), Math.sign(advanceExpressionReaction(reaction, .23).angleZ));
  startExpressionReaction(reaction, 'shy');
  setExpressionStance(stance, reaction.id, reaction.side);
  assert.deepEqual(advanceExpressionStance(stance, 0), joy);
  const shy = advanceExpressionStance(stance, .35);
  assert.equal(shy.eyeX, -.10);
  assert.equal(shy.angleZ, -.105);
  setExpressionStance(stance, 'neutral', reaction.side);
  assert.ok(advanceExpressionStance(stance, .15).bodyLift < 0);
  assert.deepEqual(advanceExpressionStance(stance, .15), rest);
});

test('stance pose and rhythm agree at 30, 60 and 120 fps and restore mid-transition', () => {
  function run(id, fps) {
    const state = createExpressionStance();
    setExpressionStance(state, id, 1);
    const samples = [];
    for (let i = 1; i <= fps; i++) {
      const pose = advanceExpressionStance(state, 1 / fps);
      if (i % (fps / 30) === 0) samples.push(pose);
    }
    return samples;
  }
  for (const [id, tempo] of [['angry', .85], ['unamused', .76], ['sad', .72], ['surprised', 1.08], ['wink', 1.14], ['flustered', 1.04]]) {
    const reference = run(id, 30);
    assert.equal(reference.at(-1).tempo, tempo);
    for (const rate of [60, 120]) for (const [i, pose] of run(id, rate).entries()) {
      for (const key of Object.keys(pose)) assert.ok(Math.abs(pose[key] - reference[i][key]) < 1e-10, key);
    }
  }
  const state = createExpressionStance();
  setExpressionStance(state, 'sad', -1);
  advanceExpressionStance(state, .12);
  assert.deepEqual(advanceExpressionStance(structuredClone(state), .1), advanceExpressionStance(state, .1));
});
