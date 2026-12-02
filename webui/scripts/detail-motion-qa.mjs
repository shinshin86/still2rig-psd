import { createHash } from 'node:crypto';
import { installFixedMotionClock } from './fixed-motion-clock.mjs';

const channels = ['detailClothRoot', 'detailHairLag', 'hairPeriodSeconds', 'detailClothLag', 'detailSkirt', 'detailGaze', 'detailHair', 'detailShoulder',
  'detailChest', 'detailCloth', 'detailAccessory'];

export async function runDetailMotionQa({ browser, baseUrl, fixture, otherFixture, noHairFixture }) {
  const context = await browser.newContext();
  await context.addInitScript(installFixedMotionClock, { fps: 60, seed: 17 });
  const page = await context.newPage();
  async function load(file, targetPage = page) {
    await targetPage.goto(baseUrl + '/?autoload=0');
    await targetPage.setInputFiles('#psd-file-input', file);
    await targetPage.waitForFunction(() => {
      globalThis.__motionQaClock.flush();
      if (window.rigQa?.error) throw Error(window.rigQa.error);
      return window.rigQa?.ready;
    }, null, { polling: 20 });
  }
  async function frames(enabled, parameter, value = 0, tracking = false) {
    await load(fixture);
    const samples = await page.evaluate(({ enabled, parameter, value, tracking }) => {
      const rig = window.rigQa, clock = globalThis.__motionQaClock;
      const canvas = document.querySelector('#rig-canvas');
      rig.setMode('static');
      rig.setAutoBlink(false);
      rig.setRuntimeKind(enabled ? 'extended' : 'original');
      rig.setProfileParameter('detailGaze', 1);
      if (parameter) rig.setProfileParameter(parameter, value);
      rig.setState(1, 0);
      clock.advance(600);
      const poses = [canvas.toDataURL()];
      rig.setMode(tracking ? 'physics' : 'idle-physics');
      if (tracking) rig.setMotionTuning({ idleScale: 0, breathScale: 0, hairWindScale: 0 });
      for (const angleX of [-.8, .8, 0]) {
        const pose = { angleX, angleY: -.15, body: angleX * .5 };
        if (tracking) rig.setTrackingInput(pose, 1);
        else rig.setState(1, 0, pose);
        clock.advance(200);
        poses.push(canvas.toDataURL());
      }
      return poses;
    }, { enabled, parameter, value, tracking });
    return samples.map(sample => createHash('sha256').update(sample).digest('hex'));
  }
  async function idlePreviewFrame(body, head) {
    await load(fixture);
    const image = await page.evaluate(({ body, head }) => {
      const rig = window.rigQa;
      rig.setAutoBlink(false);
      rig.setMotionTuning({ breathScale: 0, hairWindScale: 0 });
      const setSlider = (id, value) => {
        const input = document.getElementById(id);
        input.value = String(value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setSlider('idle-head-scale', head);
      setSlider('idle-scale', body);
      document.querySelector('[data-mode="idle-physics"]').click();
      globalThis.__motionQaClock.advance(1800);
      const frame = document.querySelector('#rig-canvas').toDataURL();
      const tuning = rig.getMotionTuning();
      return tuning.idleHeadScale === head / 100 && tuning.idleScale === body / 100 ? frame : null;
    }, { body, head });
    return image && createHash('sha256').update(image).digest('hex');
  }
  try {
    const hairButton = page.locator('[data-mode="physics"]');
    const hairNote = page.locator('#hair-preview-note');
    const hairSlider = page.locator('#idle-preview #hair-amplitude-scale');
    await load(noHairFixture);
    const hairUnavailable = await hairButton.isDisabled() && await hairNote.isVisible() &&
      await hairSlider.isDisabled() && await page.locator('[data-mode="idle-physics"]').isEnabled();
    const base = await frames(false);
    const full = await frames(true);
    const checks = { hairPreviewRequiresStrands: hairUnavailable && await hairButton.isEnabled() && await hairNote.isHidden(),
      detailNeutralMatchesOriginal: base[0] === full[0],
      detailChangesMovingPose: base[1] !== full[1] };
    Object.assign(checks, await page.evaluate(() => {
      const qa = window.rigQa;
      qa.setMode('static');
      qa.setAutoBlink(false);
      const rendered = (amount) => {
        qa.setState(1, 0, { armY: amount, armPos: amount, armSpreadLeft: amount, armSpreadRight: amount });
        globalThis.__motionQaClock.advance(2000);
        return document.querySelector('#rig-canvas').toDataURL();
      };
      const shown = () => !document.querySelector('#parameter-armY').closest('label').hidden;
      const hidden = !shown() && !document.querySelector('#parameter-armSpreadRight');
      const same = rendered(0) === rendered(1);
      qa.setRuntimeKind('original');
      return { extendedKeepsDrawnArmPose: same && hidden,
        originalKeepsArmControls: shown() && rendered(0) !== rendered(1) };
    }));
    const idleFrames = [];
    for (const [body, head] of [[0, 0], [100, 0], [0, 100]]) {
      idleFrames.push(await idlePreviewFrame(body, head));
    }
    checks.independentIdleHeadAndBody = idleFrames.every(Boolean) && new Set(idleFrames).size === 3;
    await load(fixture);
    await page.evaluate(() => window.rigQa.setAutoBlink(false));
    await hairButton.click();
    checks.hairPreviewAmplitudeControl = await hairSlider.isVisible() && await hairSlider.isEnabled() &&
      await hairSlider.evaluate(slider => {
        if (slider.valueAsNumber !== 100 || slider.valueAsNumber !== (Number(slider.min) + Number(slider.max)) / 2) return false;
        const sample = (percent, ms) => {
          slider.value = String(percent);
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          if (ms === 0) globalThis.__motionQaClock.flush();
          else globalThis.__motionQaClock.advance(ms);
          return document.querySelector('#rig-canvas').toDataURL();
        };
        const still = sample(0, 800);
        if (still !== sample(0, 1600)) return false;
        const left = sample(100, 3200);
        const right = sample(100, 1600);
        const wider = sample(150, 3200);
        const maximum = sample(200, 0);
        return left !== still && left !== right && wider !== right && maximum !== wider &&
          document.querySelector('#hair-amplitude-scale-value').value === '200%' && still === sample(0, 1600);
      });
    for (const key of channels) {
      const muted = await frames(true, key);
      checks[key + 'ReachesPixels'] = full.slice(1).some((pose, i) => pose !== muted[i + 1]);
    }
    const tracked = await frames(true, undefined, 0, true);
    const longTail = await frames(true, 'hairAfterMotion', 1, true);
    checks.hairAfterMotionRespondsWithoutWind = longTail.slice(1).some((pose, i) => pose !== tracked[i + 1]);
    const trackedWithSkirtMuted = await frames(true, 'detailSkirt', 0, true);
    checks.trackedSkirtMovesWithoutIdle = tracked.slice(1).some((pose, i) => pose !== trackedWithSkirtMuted[i + 1]);
    const fixed = await frames(true, 'detailOrnamentRoot', .80);
    checks.detailOrnamentRootKeepsNeutral = full[0] === fixed[0];
    checks.detailOrnamentRootReachesPixels = full.slice(1).some((pose, i) => pose !== fixed[i + 1]);
    checks.detailOrnamentRootAvailable = await page.locator('#parameter-detailOrnamentRoot').isEnabled();
    await page.evaluate(() => {
      window.rigQa.setProfileParameter('detailClothRoot', .38);
      for (const [key, value] of [['hairPeriodSeconds', 4.8], ['hairAfterMotion', .85]]) {
        const slider = document.querySelector('#hair-timing-controls #parameter-' + key);
        slider.value = String(value);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
      for (const [key, value] of [['poseResponse', .24], ['poseStrength', 1.23], ['secondarySettling', .78]]) {
        const slider = document.getElementById('parameter-' + key);
        slider.value = String(value);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
      window.rigQa.setProfileParameter('weightShift', -.65);
      window.rigQa.setProfileParameter('weightShiftFollow', .25);
      document.querySelector('#save-detail-motion').click();
    });
    await load(otherFixture);
    const other = await page.evaluate(() => ({
      runtime: window.rigQa.getRuntimeKind(),
      detail: window.rigQa.getProfileParameters().detailMotion,
      style: window.rigQa.getProfileParameters().poseStrength,
      clothRoot: window.rigQa.getProfileParameters().detailClothRoot,
      accessoryDisabled: document.querySelector('#parameter-detailAccessory').disabled,
      rootDisabled: document.querySelector('#parameter-detailOrnamentRoot').disabled,
      root: window.rigQa.getProfileParameters().detailOrnamentRoot,
    }));
    await load(fixture);
    const saved = await page.evaluate(() => window.rigQa.getProfileParameters());
    checks.freshPsdUsesStill2Rig = other.runtime === 'extended' && other.detail === 1;
    checks.detailSavedForMatchingPsd = other.clothRoot !== .38 && saved.detailMotion === 1 && saved.detailClothRoot === .38;
    checks.motionStyleSavedForMatchingPsd = other.style === 1 && saved.poseResponse === .24 &&
      saved.poseStrength === 1.23 && saved.secondarySettling === .78;
    checks.weightShiftSavedForMatchingPsd = saved.weightShift === -.65 && saved.weightShiftFollow === .25;
    checks.hairTimingSavedForMatchingPsd = saved.hairPeriodSeconds === 4.8 && saved.hairAfterMotion === .85;
    checks.weightShiftControlAvailable = await page.locator('#parameter-weightShift').isEnabled();
    checks.detailRequiresAccessoryArtwork = other.accessoryDisabled;
    checks.detailOrnamentRootSavedForMatchingPsd = saved.detailOrnamentRoot === .80 && other.root === 0;
    checks.detailOrnamentRootRequiresPendant = other.rootDisabled;
    const conversation = await page.evaluate(() => {
      const rig = window.rigQa;
      const settle = () => globalThis.__motionQaClock.advance(650);
      document.querySelector('#conversation-motion-toggle').click();
      document.querySelector('[data-look="1"]').click();
      const look = rig.getProfileParameters().eyeX;
      rig.setVoiceMouth(.8);
      rig.setTrackingInput({ mouthForm: 1 }, 1);
      settle();
      const rounded = rig.getMouthState();
      rig.setTrackingInput({ mouthForm: -1 }, 1);
      settle();
      const smiling = rig.getMouthState();
      rig.setState(1, 0, { mouthRound: 1 });
      settle();
      const manual = rig.getMouthState().drawing;
      rig.setVoiceMouth(0);
      settle();
      const quiet = rig.getMouthState().drawing;
      return { conversationLookButton: look === 1,
        conversationRound: rounded.drawing === 'mouth_round' && rounded.visibleDrawings === 1,
        conversationSmile: smiling.drawing === 'mouth_laugh' && smiling.visibleDrawings === 1,
        conversationHonorsSelection: manual === 'mouth_round',
        conversationQuietClosesMouth: quiet === 'mouth_close' };
    });
    Object.assign(checks, conversation);
    // The OBS browser source receives settings through the real local relay.
    const live = await browser.newContext({ viewport: { width: 360, height: 360 } });
    try {
      const sender = await live.newPage();
      await sender.goto(baseUrl);
      await sender.waitForFunction(() => window.rigQa?.ready);
      const id = await sender.evaluate(() => {
        window.rigQa.setRuntimeKind('extended');
        window.rigQa.setProfileParameter('detailMotion', 0);
        window.rigQa.setMode('idle-physics');
        window.rigQa.setAutoBlink(false);
        window.rigQa.setState(1, 0, { angleX: .85, detailCloth: .76 });
        window.rigQa.setLiveEnabled(true);
        return document.querySelector('#generated-psd-select').value;
      });
      const receiver = await live.newPage();
      let psdRequests = 0;
      receiver.on('request', request => {
        if (new URL(request.url()).pathname.startsWith('/api/generated-psds/')) psdRequests++;
      });
      await receiver.goto(baseUrl + '/stream.html?psd=' + encodeURIComponent(id));
      async function streamPose(enabled) {
        await receiver.waitForFunction(value => {
          const state = window.streamQa?.state();
          return state?.ready && state.active && state.settings.parameters.detailMotion === value &&
            state.settings.parameters.detailCloth === .76;
        }, enabled);
        // Allow the receiver to render several frames after the setting arrives.
        await receiver.waitForTimeout(900);
        return receiver.locator('canvas').screenshot();
      }
      await sender.locator('#conversation-motion-toggle').click();
      await receiver.waitForFunction(() => window.streamQa.state().settings?.parameters.conversationMotion === 1);
      checks.conversationStreamSetting = true;
      const before = await streamPose(0);
      await sender.locator('#detail-motion-toggle').click();
      checks.detailStreamPoseChanges = !before.equals(await streamPose(1));
      await sender.evaluate(() => {
        window.rigQa.setProfileParameter('weightShift', -.75);
        window.rigQa.setProfileParameter('weightShiftFollow', .6);
      });
      await receiver.waitForFunction(() => {
        const p = window.streamQa.state().settings?.parameters;
        return p?.weightShift === -.75 && p.weightShiftFollow === .6;
      });
      checks.bodyPoseReachesStream = true;
      await receiver.waitForFunction(() => window.streamQa.state().runtimeKind === 'extended');
      await receiver.evaluate(() => {
        const buildRig = window.Rigger.buildRig;
        window.__streamRigBuilds = 0;
        window.Rigger.buildRig = function (...args) {
          window.__streamRigBuilds++;
          return buildRig.apply(this, args);
        };
      });
      await sender.locator('#pointer-look').check();
      const viewer = sender.locator('#rig-canvas');
      await viewer.scrollIntoViewIfNeeded();
      const bounds = await viewer.boundingBox();
      await viewer.hover({ position: { x: bounds.width * .82, y: bounds.height * .44 } });
      await receiver.waitForFunction(() => window.streamQa.state().lookTarget?.x > 0);
      await sender.locator('#pointer-look').uncheck();
      await receiver.waitForFunction(() => window.streamQa.state().active && window.streamQa.state().lookTarget === null);
      checks.pointerLookRelayedAndReleased = true;
      await sender.selectOption('#avatar-runtime', 'original');
      await receiver.waitForFunction(() => window.streamQa.state().runtimeKind === 'original');
      checks.streamSwitchesRuntime = await sender.evaluate(() => window.rigQa.getRuntimeKind() === 'original');
      checks.streamReusesLoadedRig = psdRequests === 1 && await receiver.evaluate(() => window.__streamRigBuilds === 0);
    } finally { await live.close(); }
    // Isolate the camera estimate from blinking, idle motion and fabric physics.
    await load(fixture);
    Object.assign(checks, await page.evaluate(() => {
      const qa = window.rigQa;
      qa.setRuntimeKind('extended');
      qa.setMode('static');
      qa.setAutoBlink(false);
      qa.setTrackingInput({ body: .8 }, 1);
      function rendered(shift, follow) {
        qa.setProfileParameter('weightShift', shift);
        qa.setProfileParameter('weightShiftFollow', follow);
        globalThis.__motionQaClock.advance(2200);
        return document.querySelector('#rig-canvas').toDataURL();
      }
      const manual = rendered(1, 0);
      return { fullManualShiftKeepsItsPose: manual === rendered(1, 1),
        cameraCanDriveWeightShift: rendered(0, 1) !== rendered(0, 0) };
    }));
    // The same authored step should retain its 60 Hz response on each display.
    for (const fps of [30, 60, 120]) {
      const sample = await browser.newPage();
      try {
        await sample.addInitScript(installFixedMotionClock, { fps, seed: 17 });
        await load(fixture, sample);
        const openness = await sample.evaluate(() => {
          const qa = window.rigQa;
          qa.setRuntimeKind('extended');
          qa.setMode('static');
          qa.setAutoBlink(false);
          qa.setState(1, 0);
          globalThis.__motionQaClock.advance(1000);
          qa.setState(0, 0);
          globalThis.__motionQaClock.advance(100);
          return qa.getEyeOpen().left;
        });
        checks['poseTimingAt' + fps + 'Hz'] = Math.abs(openness - (1 - 14 / 60) ** 6) < 1e-6;
      } finally { await sample.close(); }
    }
    return checks;
  } finally { await context.close(); }
}
