import { captureModelFrame } from './motion-capture.mjs';
import { captureExpressionSet } from './expression-set-captures.mjs';
import { installFixedMotionClock, advanceMotionClock } from './fixed-motion-clock.mjs';
// Renderer adapter for configs/motion-qa-contract.json.
//
// Loads a PSD into the built-in preview renderer, records every required
// capture at 1:1 model scale on the solid QA background, and scores the frames
// with src/motionQa.mjs. Usage (normally through `still2rig-psd motion-qa`):
//
//   node scripts/run-motion-qa.mjs --psd FILE --out DIR [--reference-psd FILE]

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

import { chromium } from 'playwright';

import { armSweepMaskFromLayers, evaluateMotionQa, expressionMasksFromLayers, hairTipMaskFromLayers, loadMotionContract, motionLayerPreflight, visibleHairMaskFromLayers } from '../../src/motionQa.mjs';
import { isArmLayer, isFrontArmLayer, locateArm } from '../src/rig/armSwing.mjs';
import { decodePngRgba, inspectPsd } from '../../src/psd.mjs';

const webuiRoot = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    if (!argv[index].startsWith('--')) throw new Error(`Unexpected argument: ${argv[index]}`);
    args[argv[index].slice(2)] = argv[index + 1];
  }
  if (!args.psd || !args.out) throw new Error('Usage: run-motion-qa.mjs --psd FILE --out DIR [--reference-psd FILE]');
  return args;
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function startServer(port, jobsRoot) {
  const server = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: webuiRoot,
    env: { ...process.env, STILL2RIG_PSD_JOBS_ROOT: jobsRoot },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (chunk) => { log += chunk; });
  server.stderr.on('data', (chunk) => { log += chunk; });
  const baseUrl = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      if ((await fetch(baseUrl)).ok) return { server, baseUrl };
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 125));
  }
  server.kill();
  throw new Error(`Preview server did not start.\n${log}`);
}

async function loadPsd(page, file, modes) {
  await page.evaluate(() => {
    if (window.rigQa) window.rigQa.ready = false;
    globalThis.__motionQaClock.resetRandom();
  });
  await page.setInputFiles('#psd-file-input', file);
  let ready = false;
  for (let attempt = 0; attempt < 1200; attempt++) {
    ready = await page.evaluate(() => {
      globalThis.__motionQaClock.flush();
      return window.rigQa?.ready === true || Boolean(window.rigQa?.error);
    });
    if (ready) break;
    // Readiness polling is wall time only; the renderer's clock stays frozen.
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (!ready) throw new Error(`Renderer load timed out: ${path.basename(file)}`);
  const error = await page.evaluate(() => window.rigQa.error);
  if (error) throw new Error(`Renderer could not load ${path.basename(file)}: ${error}`);
  await page.evaluate(({ detailMotion, conversationMotion }) => {
    window.rigQa.setRuntimeKind(detailMotion || conversationMotion ? 'extended' : 'original');
    window.rigQa.setProfileParameter('detailMotion', Number(detailMotion));
    window.rigQa.setProfileParameter('conversationMotion', Number(conversationMotion));
    window.rigQa.setAutoBlink(false);
    window.rigQa.setMode('static');
    window.rigQa.setBackground('solid');
    window.rigQa.setViewTransform(0, 0, 1);
    window.rigQa.setState(1, 0);
    window.rigQa.setFaceInspectionCapture(true);
  }, modes);
  await advanceMotionClock(page, 800);
  return page.evaluate(() => ({
    anchors: window.rigQa.anchors,
    summary: window.rigQa.summary,
    canvas: { width: document.querySelector('#rig-canvas').width, height: document.querySelector('#rig-canvas').height },
  }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const modes = { detailMotion: args['detail-motion'] === 'on', conversationMotion: args['conversation-motion'] === 'on' };
  const psdFile = path.resolve(args.psd);
  const referencePsd = path.resolve(args['reference-psd'] || args.psd);
  const outDir = path.resolve(args.out);
  const framesDir = path.join(outDir, 'frames');
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(framesDir, { recursive: true });

  const preflight = motionLayerPreflight(inspectPsd(psdFile).layers);
  const referencePreflight = motionLayerPreflight(inspectPsd(referencePsd).layers);
  if (!preflight.pass || !referencePreflight.pass) {
    const failure = !preflight.pass ? preflight : referencePreflight;
    const report = { schemaVersion: 1, adapter: 'still2rig-psd built-in preview renderer',
      ...modes, psd: path.basename(psdFile), ...failure, captures: {} };
    await fs.writeFile(path.join(outDir, 'motion-qa.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report));
    return;
  }

  const contract = loadMotionContract();
  const emptyJobsRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'still2rig-motion-qa-'));
  const { server, baseUrl } = await startServer(await freePort(), emptyJobsRoot);
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--use-angle=metal', '--enable-webgl', '--ignore-gpu-blocklist'],
    });

    // Size the page so the canvas element screenshot is exactly model scale.
    const probe = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await probe.addInitScript(installFixedMotionClock);
    await probe.goto(`${baseUrl}/?autoload=0`, { waitUntil: 'domcontentloaded' });
    const probeInfo = await loadPsd(probe, referencePsd, modes);
    const cssWidth = await probe.evaluate(() => document.querySelector('#rig-canvas').getBoundingClientRect().width);
    await probe.close();
    const deviceScaleFactor = probeInfo.canvas.width / cssWidth;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor });
    await page.addInitScript(installFixedMotionClock);
    const consoleErrors = [];
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    await page.goto(`${baseUrl}/?autoload=0`, { waitUntil: 'domcontentloaded' });
    const sleep = milliseconds => advanceMotionClock(page, milliseconds);

    const canvas = page.locator('#rig-canvas');
    const nativeCapture = probeInfo.canvas.width !== probeInfo.canvas.height;
    let frameCounter = 0;
    const mouthStates = [];
    const faceInspectionCaptures = {};
    const capture = async (name, label) => {
      // Clip to an integer-aligned CSS box so the capture is exactly model scale.
      const buffer = await captureModelFrame(page, canvas, cssWidth, nativeCapture);
      const frame = decodePngRgba(buffer, `${name}-${label}.png`);
      if (frame.width !== probeInfo.canvas.width || frame.height !== probeInfo.canvas.height) {
        throw new Error(`Capture is ${frame.width}x${frame.height}, expected ${probeInfo.canvas.width}x${probeInfo.canvas.height}.`);
      }
      const mouthState = await page.evaluate(() => window.rigQa.getMouthState());
      mouthStates?.push({name,label,...mouthState});
      frameCounter += 1;
      const file = path.join(framesDir, `${String(frameCounter).padStart(3, '0')}-${name}-${label}.png`);
      await fs.writeFile(file, buffer);
      let faceInspection;
      if (['reference', 'neutral', 'hair-physics-only'].includes(name)) {
        const png = Buffer.from(await page.evaluate(() => {
          const coverage = window.rigQa.getFaceInspectionFrame();
          if (!coverage) throw new Error('Missing face inspection frame.');
          const canvas = document.createElement('canvas');
          canvas.width = coverage.width; canvas.height = coverage.height;
          canvas.getContext('2d').putImageData(new ImageData(coverage.data, coverage.width, coverage.height), 0, 0);
          return canvas.toDataURL('image/png').split(',')[1];
        }), 'base64');
        faceInspection = decodePngRgba(png, 'face-inspection');
        const maskFile = path.join(outDir, 'face-inspection', path.basename(file));
        await fs.mkdir(path.dirname(maskFile), { recursive: true });
        await fs.writeFile(maskFile, png);
        (faceInspectionCaptures[name] ??= []).push({ label, file: path.relative(outDir, maskFile) });
      }
      return { label, frame, file: path.relative(outDir, file), faceInspection };
    };

    const reference = await loadPsd(page, referencePsd, modes);
    const referenceFrame = (await capture('reference', 'neutral')).frame;
    const info = referencePsd === psdFile ? reference : await loadPsd(page, psdFile, modes);

    const captures = {};
    const setState = (eye, mouth, expressions = {}) => page.evaluate(([e, m, x]) => window.rigQa.setState(e, m, x), [eye, mouth, expressions]);
    const setMode = (mode) => page.evaluate((m) => window.rigQa.setMode(m), mode);

    await setMode('static');
    await setState(1, 0);
    await sleep(500);
    captures.neutral = [await capture('neutral', 'eye-1.00-mouth-0.00')];

    captures['blink-four-state'] = [];
    for (const eye of [1, 0.66, 0.33, 0]) {
      await setState(eye, 0);
      await sleep(350);
      captures['blink-four-state'].push(await capture('blink-four-state', `eye-${eye.toFixed(2)}`));
    }

    captures['mouth-four-state'] = [];
    for (const mouth of [0, 0.33, 0.66, 1]) {
      await setState(1, mouth);
      await sleep(350);
      captures['mouth-four-state'].push(await capture('mouth-four-state', `mouth-${mouth.toFixed(2)}`));
    }

    captures['lip-sync-continuous'] = [];
    for (let step = 0; step < 10; step += 1) {
      const mouth = 0.5 - 0.5 * Math.cos((2 * Math.PI * step) / 10);
      await setState(1, mouth);
      await sleep(90);
      captures['lip-sync-continuous'].push(await capture('lip-sync-continuous', `step-${step}-mouth-${mouth.toFixed(2)}`));
    }
    await setState(1, 0);

    const expressionMasks = expressionMasksFromLayers(inspectPsd(psdFile).layers,
      info.canvas.width, info.canvas.height, info.anchors);
    for (const name of Object.keys(expressionMasks).filter(name=>!['tears','sweat','anger_mark','mouth_laugh','mouth_round'].includes(name))) {
      captures[name] = [];
      const key = name === 'eye-smile' ? 'eyeSmile' : name === 'anger_mark' ? 'angerMark' : name;
      for (const strength of name === 'eye-smile' ? [...Array.from({ length: 21 }, (_, i) => i / 20), 0.48, 0.52] : ['tears','sweat','anger_mark'].includes(name) ? Array.from({length:21},(_,i)=>i/20) : [0, 0.5, 1]) {
        await setState(1, 0, { eyeSmile: 0, blush: 0, tears:0, sweat:0, angerMark:0, [key]: strength });
        await sleep(500);
        captures[name].push(await capture(name, `strength-${strength.toFixed(2)}`));
      }
      if (name === 'eye-smile') {
        // Settle the full smile with open eyes first; a change requested mid-blink waits for the blink.
        await setState(1, 0, { eyeSmile: 1, blush: 0 });
        await sleep(500);
        await setState(0.5, 0, { eyeSmile: 1, blush: 0 });
        await sleep(500);
        captures[name].push(await capture(name, 'strength-1.00-blink-half'));
        await setState(0, 0, { eyeSmile: 1, blush: 0 });
        await sleep(500);
        captures[name].push(await capture(name, 'strength-1.00-blink'));
      }
    }
    await setState(1, 0, { eyeSmile: 0, blush: 0, tears:0, sweat:0, angerMark:0 });

    captures['hair-physics-only'] = [];
    await setMode('physics');
    await sleep(400);
    for (let step = 0; step < 12; step += 1) {
      await sleep(250);
      captures['hair-physics-only'].push(await capture('hair-physics-only', `t-${step}`));
    }

    captures['full-body-idle'] = [];
    await setMode('idle-physics');
    await sleep(400);
    for (let step = 0; step < 12; step += 1) {
      await sleep(300);
      captures['full-body-idle'].push(await capture('full-body-idle', `t-${step}`));
    }

    captures['drag-inertia'] = [];
    await setMode('physics');
    await sleep(300);
    const box = await canvas.boundingBox();
    const startX = box.x + box.width * 0.5;
    const startY = box.y + box.height * 0.5;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    for (let step = 1; step <= 8; step += 1) {
      await sleep(16);
      await page.mouse.move(startX + step * 18, startY + step * 4);
    }
    await page.mouse.up();
    // Dragging also pans the view; restore 1:1 while the inertia keeps moving.
    await page.evaluate(() => window.rigQa.setViewTransform(0, 0, 1));
    // Render the restored view before the first inertia capture.
    await sleep(1000 / 60);
    const dragMotion = [];
    for (let step = 0; step < 10; step += 1) {
      dragMotion.push(await page.evaluate(() => window.rigQa.getDragMotion()));
      captures['drag-inertia'].push(await capture('drag-inertia', `after-release-${step}`));
      await sleep(120);
    }
    await setMode('static');

    // Keep the motion sequence stable: wind follows the fixed simulation time.
    // Reload to remove drag inertia before checking expression isolation.
    await loadPsd(page, psdFile, modes);
    for (const name of ['tears','sweat','anger_mark','mouth_laugh','mouth_round'].filter(name=>expressionMasks[name])) {
      const key = name === 'anger_mark' ? 'angerMark' : name === 'mouth_laugh' ? 'mouthLaugh' : name === 'mouth_round' ? 'mouthRound' : name;
      captures[name] = [];
      for (let step=0;step<=20;step++) {
        await setState(1,0,{eyeSmile:0,blush:0,tears:0,sweat:0,angerMark:0,mouthLaugh:0,mouthRound:0,expressionMouthOpen:0,[key]:step/20});
        await sleep(500);
        captures[name].push(await capture(name,`strength-${(step/20).toFixed(2)}`));
      }
      for (const eye of [.5,0]) {
        await setState(eye,0,{[key]:1});await sleep(500);
        captures[name].push(await capture(name,`strength-1.00-blink-${eye}`));
      }
    }
    captures['mouth-fine-opening'] = [];
    for (let i=0;i<=30;i++) {
      await setState(1,i/100,{mouthLaugh:0,mouthRound:0,expressionMouthOpen:0});
      await sleep(350);
      captures['mouth-fine-opening'].push(await capture('mouth-fine-opening',`open-${(i/100).toFixed(2)}`));
    }
    Object.assign(captures, await captureExpressionSet({ page, capture,
      settle: sleep,
      parts: info.summary.partsFound, partSteps: 2, settleMs: 500,
      pairs: [['neutral','joy'],['joy','neutral'],['joy','angry'],['sad','surprised'],['wink','joy'],['unamused','surprised']],
    }));

    const psd = inspectPsd(referencePsd);
    const hairTipMask = hairTipMaskFromLayers(psd.layers, info.canvas.width, info.canvas.height);
    const visibleHairMask = visibleHairMaskFromLayers(psd.layers, info.canvas.width, info.canvas.height);
    // Use the renderer's own shoulder pivots for the arm sweep.
    const armPivots = {};
    for (const layer of psd.layers) {
      if (!layer.imageData || (!isArmLayer(layer.name) && !isFrontArmLayer(layer.name))) continue;
      const { width, height, data } = layer.imageData;
      const arm = locateArm({ x: layer.left || 0, y: layer.top || 0, w: width, h: height, img: { width, height, data } }, info.canvas.width / 2);
      if (arm) armPivots[layer.name] = { x: arm.pivotX, y: arm.pivotY };
    }
    const armSweepMask = armSweepMaskFromLayers(psd.layers, info.canvas.width, info.canvas.height, armPivots);
    const evaluation = evaluateMotionQa({
      reference: { frame: referenceFrame, anchors: reference.anchors },
      captures,
      hairTipMask,
      visibleHairMask,
      armSweepMask,
      expressionMasks,
      expressionSetRequired: true,
      contract,
    });
    evaluation.checks.mouthSingleDrawing = mouthStates.every(state=>state.visibleDrawings===1);
    evaluation.checks.mouthFineOpeningCaptured = captures['mouth-fine-opening'].length===31;
    evaluation.pass = Object.values(evaluation.checks).every(Boolean);
    const dragPeak = Math.max(...dragMotion.map((value) => Math.hypot(value.x, value.y)));
    const report = {
      schemaVersion: 1,
      adapter: 'still2rig-psd built-in preview renderer (Playwright, headless Chromium)',
      captureMode: 'native canvas on solid QA background, fixed simulation clock',
      contract: 'configs/motion-qa-contract.json',
      ...modes, psd: path.basename(psdFile),
      referencePsd: path.basename(referencePsd),
      clock: await page.evaluate(() => globalThis.__motionQaClock.snapshot()),
      canvas: info.canvas,
      ...evaluation,
      drag: { peakMotion: Number(dragPeak.toFixed(4)), responded: dragPeak > 0.001, samples: dragMotion },
      captures: Object.fromEntries(Object.entries(captures).map(([name, items]) => [name, items.map((item) => item.file)])),
      faceInspectionCaptures,
      fixedFeaturePolicy: 'face/eyes/brows/mouth only; same clock, deformed meshes and resolved mouth; no hair/accessories; compare entire feature rectangles',
      featureAnchors: reference.anchors,
      consoleErrors,
      mouthStates,
    };
    await fs.writeFile(path.join(outDir, 'motion-qa.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ pass: report.pass, metrics: report.metrics, checks: report.checks, report: path.join(outDir, 'motion-qa.json') }));
  } finally {
    await browser?.close();
    server.kill();
    fsSync.rmSync(emptyJobsRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || String(error));
  process.exitCode = 1;
});
