import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const entry = fileURLToPath(new URL('../webui/src/rig/actionLoop.ts', import.meta.url));
const [bundle] = await build({ configFile: false, logLevel: 'silent', build: { write: false, lib: { entry, formats: ['es'] } } });
const { createActionLoopState, setActionLoop, advanceActionLoop } =
  await import('data:text/javascript,' + encodeURIComponent(bundle.output.find(file => file.type === 'chunk').code));

test('rest is exact and each builtin loop is bounded and periodic', () => {
  const state = createActionLoopState(), rest = advanceActionLoop(state, 1, true);
  assert.deepEqual(rest, {
    envelope: 0, phase: 0, jumpY: 0, shiftX: 0, scaleX: 1, scaleY: 1, angleX: 0, angleY: 0, angleZ: 0,
    body: 0, weightShift: 0, armLiftL: 0, armLiftR: 0, liftFeed: 0, airborne: 0, activeId: 'none',
  });
  for (const [id, period] of [['hop', 1.64], ['groove', 2 / 1.55], ['wave', 1 / 1.35]]) {
    const steady = { ...state, id, activeId: id, envelope: 1 };
    const samples = Array.from({ length: 121 }, (_, i) => {
      const phase = i * period / 120;
      const { phase: ignored, ...pose } = advanceActionLoop({ ...steady, phase }, 0, true);
      return pose;
    });
    for (const key of Object.keys(samples[0])) {
      if (key !== 'activeId') assert.ok(Math.abs(samples[0][key] - samples.at(-1)[key]) < 1e-12, key);
    }
    assert.ok(samples.every(f => f.scaleX > .97 && f.scaleX < 1.03 && f.scaleY >= .96 && f.scaleY < 1.04));
    if (id === 'hop') {
      assert.equal(samples[0].jumpY, 0);
      assert.equal(samples[0].airborne, 0);
      assert.ok(samples.some(f => f.jumpY > .04 && f.airborne === 1));
      assert.ok(samples.some(f => f.scaleY < .967 && !f.airborne));
      assert.ok(samples.some(f => f.scaleY > 1.025 && f.airborne > 0));
    } else {
      assert.ok(samples.every(f => f.jumpY >= -.002 && f.jumpY <= 0 && f.airborne === 0));
      if (id === 'wave') assert.ok(samples.every(f => f.armLiftR >= 18 && f.armLiftR <= 32 && f.armLiftL <= 5));
      if (id === 'groove') assert.ok(samples.some(f => Math.abs(f.weightShift) > .17));
    }
  }
});

test('start, switch and stop ramp across frame rates and resume from a cloned phase', () => {
  function timeline(fps) {
    const s = createActionLoopState(), samples = [];
    assert.equal(setActionLoop(s, 'hop', NaN), false);
    assert.equal(s.id, 'none');
    for (let n = 0; n < 3 * fps; n++) {
      if (n === 0) setActionLoop(s, 'hop', 1.25);
      if (n === fps) setActionLoop(s, 'wave');
      if (n === 2 * fps) setActionLoop(s, null);
      const f = advanceActionLoop(s, 1 / fps, true, id => id === 'wave');
      if ((n + 1) % (fps / 30) === 0) samples.push(f);
      if (n === fps * 1.5) {
        const cloned = structuredClone(s);
        assert.deepEqual(advanceActionLoop(cloned, 0, false), advanceActionLoop(s, 0, false));
        assert.equal(cloned.customAction, false);
      }
    }
    return samples;
  }
  const a = timeline(30);
  for (const fps of [60, 120]) timeline(fps).forEach((f, i) => {
    assert.equal(f.activeId, a[i].activeId);
    for (const key of ['phase', 'envelope', 'jumpY', 'scaleY', 'armLiftR']) {
      assert.ok(Math.abs(f[key] - a[i][key]) < 1e-11, key);
    }
  });
  assert.ok(a[0].envelope < .05 && a[14].envelope === 1);
  assert.ok(a[34].activeId === 'hop' && a[34].envelope < .5);
  assert.ok(a.some(f => f.activeId === 'wave' && f.envelope > .9));
  assert.equal(a.at(-1).activeId, 'none');
  const state = createActionLoopState();
  setActionLoop(state, 'hop', 3);
  assert.equal(state.speed, 2);
  advanceActionLoop(state, .3, true);
  const frozen = structuredClone(state);
  assert.deepEqual(advanceActionLoop(state, 3, false), advanceActionLoop(frozen, 0, false));
  assert.deepEqual(advanceActionLoop(state, .05, true), advanceActionLoop(frozen, .05, true));
});
