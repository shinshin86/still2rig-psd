import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, test } from 'node:test';
import { readPsd } from 'ag-psd';
import { readMotionRegions } from '../src/motionRegions.mjs';
import { buildPsd } from '../src/psd.mjs';
import { prepareJob } from '../src/job.mjs';
import { runQa } from '../src/qa.mjs';
import { PROJECT_ROOT, STATE_ROOT } from '../src/utils.mjs';

const roots = [];

function tempRoot(name) {
  fs.mkdirSync(STATE_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(STATE_ROOT, `test-${name}-`));
  roots.push(root);
  return root;
}

function fixture(root, ...args) {
  const layerDir = path.join(root, 'layers');
  const result = spawnSync('python3', [
    path.join(PROJECT_ROOT, 'test', 'generate_fixture.py'),
    '--output', layerDir,
    ...args,
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return layerDir;
}

function buildAndQa(root, layerDir, previewPlaceholders = false) {
  const psdFile = path.join(root, 'output', 'fixture.psd');
  const buildReportFile = path.join(root, 'reports', 'build.json');
  const qaReportFile = path.join(root, 'reports', 'qa.json');
  const build = buildPsd({ layerDir, output: psdFile, reportFile: buildReportFile, previewPlaceholders });
  const qa = runQa({ psdFile, layerDir, buildReportFile, reportFile: qaReportFile });
  return { build, qa, psdFile };
}

afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop(), { recursive: true, force: true });
});

test('builds a production-structure-ready PSD with safe body/neck/face order', () => {
  const root = tempRoot('ready');
  const result = buildAndQa(root, fixture(root));
  assert.equal(result.qa.structuralPass, true);
  assert.equal(result.qa.productionReady, true);
  assert.equal(result.build.placeholders.length, 0);
  assert.ok(result.build.layerOrder.indexOf('handwear') < result.build.layerOrder.indexOf('topwear'));
  assert.ok(result.build.layerOrder.indexOf('topwear') < result.build.layerOrder.indexOf('neck'));
  assert.equal(result.qa.checks.armsBehindTopwear, true);
  assert.ok(result.build.layerOrder.indexOf('neck') < result.build.layerOrder.indexOf('face'));
  assert.ok(fs.statSync(result.psdFile).size > 1000);
});

test('rejects the 24px shifted mouth negative fixture', () => {
  const root = tempRoot('shifted');
  const result = buildAndQa(root, fixture(root, '--mouth-shift', '24'));
  assert.equal(result.qa.structuralPass, true);
  assert.equal(result.qa.registration.checks.mouthWithinTolerance, false);
  assert.equal(result.qa.productionReady, false);
});

test('exports drawn legwear and shoes behind clothing and omits absent or transparent parts', () => {
  const root = tempRoot('lower-body');
  const layers = fixture(root);
  fs.copyFileSync(path.join(layers, 'face.png'), path.join(layers, 'bottomwear.png'));
  const withoutLegs = buildAndQa(root, layers);
  fs.copyFileSync(path.join(layers, 'nose.png'), path.join(layers, 'footwear.png'));
  assert.deepEqual(buildAndQa(root, layers).build.layerOrder, withoutLegs.build.layerOrder);
  fs.copyFileSync(path.join(layers, 'topwear.png'), path.join(layers, 'legwear.png'));
  fs.copyFileSync(path.join(layers, 'irides.png'), path.join(layers, 'footwear.png'));
  const complete = buildAndQa(root, layers);
  const lowerBody = ['legwear', 'footwear', 'bottomwear', 'topwear'];
  assert.deepEqual(complete.qa.layerOrder.filter(name => lowerBody.includes(name)), lowerBody);
  assert.equal(complete.qa.checks.lowerBodyOrder, true);
  assert.equal(complete.qa.productionReady, true);
});

test('closed-eye registration follows the eye outline instead of inward-looking irises', () => {
  const root = tempRoot('outline');
  const layerDir = fixture(root, '--inward-irises', '--scale', '4');
  const result = buildAndQa(root, layerDir);
  assert.equal(result.qa.registration.eyeReference.left, 'eyelash ∪ eyewhite');
  assert.equal(result.qa.registration.errorsPx.eyeLeftX, 0);
  assert.equal(result.qa.registration.errorsPx.eyeRightX, 0);
  assert.equal(result.qa.registration.checks.eyesHorizontallyRegistered, true);
  const shifted = spawnSync('python3', ['-c',
    'from PIL import Image; import sys; p=sys.argv[1]; im=Image.open(p); out=Image.new("RGBA",im.size); out.paste(im,(24,0)); out.save(p)',
    path.join(layerDir, 'eye_close.png')]);
  assert.equal(shifted.status, 0);
  const invalid = buildAndQa(root, layerDir);
  assert.equal(invalid.qa.registration.checks.eyesHorizontallyRegistered, false);
  assert.equal(invalid.qa.productionReady, false);
});

test('mouth limits follow the face bbox with separate closed/open limits, independent of canvas padding', () => {
  const root = tempRoot('face-limits');
  const layerDir = fixture(root);
  const original = buildAndQa(root, layerDir);
  const padded = spawnSync('python3', ['-c',
    'from PIL import Image; from pathlib import Path; import sys;\nfor p in Path(sys.argv[1]).glob("*.png"):\n im=Image.open(p); out=Image.new("RGBA",(1280,1280)); out.paste(im,(0,0)); out.save(p)',
    layerDir]);
  assert.equal(padded.status, 0);
  const result = buildAndQa(root, layerDir);
  assert.deepEqual(result.qa.mouthArtwork.thresholds, original.qa.mouthArtwork.thresholds);
  assert.equal(result.qa.checks.expressionArtwork, true);
});

test('rejects a filled face-colored closed-mouth patch', () => {
  const root = tempRoot('mouth-patch');
  const result = buildAndQa(root, fixture(root, '--mouth-patch'));
  assert.equal(result.qa.structuralPass, true);
  assert.equal(result.qa.mouthArtwork.checks.compactCloseMouth, false);
  assert.equal(result.qa.mouthArtwork.checks.closedMouthIsLineArtwork, false);
  assert.equal(result.qa.mouthArtwork.checks.noBrightMouthFill, false);
  assert.equal(result.qa.productionReady, false);
});

test('labels expression placeholders as preview-only', () => {
  const root = tempRoot('preview');
  const result = buildAndQa(root, fixture(root, '--without-expressions'), true);
  assert.equal(result.qa.structuralPass, true);
  assert.equal(result.build.placeholders.length, 1);
  assert.deepEqual(result.build.missingProduction, ['eye_close']);
  assert.equal(result.qa.productionReady, false);
});

test('keeps derived preview expressions out of production readiness', () => {
  const root = tempRoot('preview-expressions');
  const layerDir = fixture(root);
  const psdFile = path.join(root, 'output', 'fixture.psd');
  const buildReportFile = path.join(root, 'reports', 'build.json');
  const build = buildPsd({
    layerDir,
    output: psdFile,
    reportFile: buildReportFile,
    previewExpressionTargets: ['mouth_open', 'eye_close'],
  });
  const qa = runQa({ psdFile, layerDir, buildReportFile, reportFile: path.join(root, 'reports', 'qa.json') });
  assert.deepEqual(build.previewExpressions.map((entry) => entry.layer), ['mouth_open', 'eye_close']);
  assert.equal(build.productionReady, false);
  assert.equal(qa.structuralPass, true);
  assert.equal(qa.checks.productionExpressions, false);
  assert.equal(qa.productionReady, false);
});

test('runs prepare, verified import, and finalize through the public CLI', () => {
  const fixtureRoot = tempRoot('e2e-fixture');
  const layerDir = fixture(fixtureRoot);
  fs.copyFileSync(path.join(layerDir, 'topwear.png'), path.join(layerDir, 'legwear.png'));
  fs.copyFileSync(path.join(layerDir, 'irides.png'), path.join(layerDir, 'footwear.png'));
  const jobId = `e2e-${process.pid}-${Date.now()}`;
  const source = path.join(layerDir, 'face.png');
  const manifest = prepareJob(source, jobId);
  const jobDir = path.join(STATE_ROOT, 'jobs', jobId);
  roots.push(jobDir);
  const archive = path.join(fixtureRoot, `${jobId}.zip`);
  const packed = spawnSync('python3', [
    path.join(PROJECT_ROOT, 'test', 'make_result_bundle.py'),
    '--layers', layerDir,
    '--archive', archive,
    '--input-sha256', manifest.input.sha256,
    '--job', jobId,
  ], { encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  const imported = spawnSync('node', [path.join(PROJECT_ROOT, 'bin', 'still2rig-psd.mjs'), 'import', jobId, archive], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
  });
  assert.equal(imported.status, 0, imported.stderr);
  const overrideDir = path.join(fixtureRoot, 'layer-overrides');
  fs.mkdirSync(overrideDir);
  fs.copyFileSync(path.join(layerDir, 'topwear.png'), path.join(overrideDir, 'topwear.png'));
  const finalized = spawnSync('node', [
    path.join(PROJECT_ROOT, 'bin', 'still2rig-psd.mjs'),
    'finalize', jobId,
    '--layer-overrides', overrideDir,
  ], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  assert.equal(finalized.status, 0, finalized.stderr);
  const job = JSON.parse(fs.readFileSync(path.join(jobDir, 'job.json'), 'utf8'));
  const finalizedQa = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, job.result.qaReport), 'utf8'));
  assert.equal(job.state, 'production-structure-ready', JSON.stringify(finalizedQa, null, 2));
  assert.deepEqual(finalizedQa.layerOrder.filter(name => ['legwear', 'footwear'].includes(name)), ['legwear', 'footwear']);
  assert.equal(job.result.productionReady, true);
  assert.ok(fs.existsSync(path.join(PROJECT_ROOT, job.result.psd)));
  const inspection = JSON.parse(fs.readFileSync(path.join(jobDir, 'reports', 'layer-inspection.json'), 'utf8'));
  assert.deepEqual(inspection.layerOverrides, ['topwear.png']);

  const repaired = spawnSync('node', [
    path.join(PROJECT_ROOT, 'bin', 'still2rig-psd.mjs'),
    'repair', jobId,
    '--layer-overrides', overrideDir,
  ], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  assert.equal(repaired.status, 0, repaired.stderr);
  const repairedJob = JSON.parse(fs.readFileSync(path.join(jobDir, 'job.json'), 'utf8'));
  assert.equal(repairedJob.result.repairs.length, 1);
  assert.ok(fs.existsSync(path.join(PROJECT_ROOT, repairedJob.result.repairs[0].before.psd)));
  assert.ok(fs.existsSync(path.join(PROJECT_ROOT, repairedJob.result.psd)));
});

test('carries authored motion regions inside the PSD and rejects a different canvas', () => {
  const root = tempRoot('motion-regions');
  const layerDir = fixture(root);
  const output = path.join(root, 'model.psd');
  const region = {
    layer: 'topwear', material: 'hem', pivot: [30, 60], tip: [32, 88], feather: 5,
    outline: [[20, 57], [42, 57], [43, 94], [18, 94]],
  };
  const fold = { pivot: [30, 70], tip: [30, 84], lip: [37, 84], outline: region.outline, feather: 3, stiffness: .8 };
  const tail = { kind: 'tail', tip: [32, 85], outline: region.outline, feather: 3 };
  const bow = { knot: [30, 65], radius: 3, pieces: [tail] };
  const ruffle = { sections: [[20, 72, 80], [31, 70, 85], [42, 74, 84]], feather: 3 };
  const attached = { ...region, pivot: [32, 82], tip: [32, 93], parent: 0, folds: [fold], bows: [bow], ruffles: [ruffle] };
  const options = { layerDir, output, reportFile: path.join(root, 'build.json'),
    motionRegions: { version: 1, canvas: [96, 96], regions: [region, attached] } };
  buildPsd(options);
  const psd = readPsd(fs.readFileSync(output), { skipLayerImageData: true, skipCompositeImageData: true });
  const xmp = psd.imageResources.xmpMetadata;
  assert.deepEqual(readMotionRegions(xmp, 96, 96, ['topwear']), [region, attached]);
  assert.deepEqual(readMotionRegions(xmp, 48, 48, ['topwear']), []);
  assert.deepEqual(readMotionRegions(xmp, 96, 96, []), []);
  assert.deepEqual(readMotionRegions(undefined, 96, 96, ['topwear']), []);
  for (const invalid of [[[31, 70, 85], [20, 72, 80], [42, 74, 84]],
    [[20, 72, 72], [31, 70, 85], [42, 74, 84]], [[20, 72, 80], [31, 70, 85], [97, 74, 84]]]) {
    options.motionRegions.regions = [{ ...region, ruffles: [{ ...ruffle, sections: invalid }] }];
    assert.throws(() => buildPsd(options), /Ruffle sections/);
  }
  options.motionRegions.regions = [{ ...region, ruffles: Array(43).fill(ruffle) }];
  assert.throws(() => buildPsd(options), /ruffle size/);
  options.motionRegions.regions = [{ ...region, bows: [{ ...bow, pieces: [{ ...tail, tip: [32, 65] }] }] }];
  assert.throws(() => buildPsd(options), /beyond its knot/);
  options.motionRegions.regions = [{ ...region, bows: [{ ...bow, pieces: Array(33).fill(tail) }] }];
  assert.throws(() => buildPsd(options), /32 pieces/);
  options.motionRegions.regions = [{ ...region, folds: [{ ...fold, lip: fold.tip }] }];
  assert.throws(() => buildPsd(options), /lip/);
  options.motionRegions.regions = [{ ...region, folds: [{ ...fold, stiffness: 0 }] }];
  assert.throws(() => buildPsd(options), /stiffness/);
  options.motionRegions.regions = [{ ...region, folds: Array(33).fill(fold) }];
  assert.throws(() => buildPsd(options), /32/);
  options.motionRegions.regions = [attached, region];
  assert.throws(() => buildPsd(options), /parent/);
  options.motionRegions.canvas[0] = 48;
  assert.throws(() => buildPsd(options), /canvas/);
});
