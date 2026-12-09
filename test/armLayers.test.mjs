import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { readPsd } from 'ag-psd';
import { readPngRgba } from '../src/psd.mjs';
import { PROJECT_ROOT, STATE_ROOT, sha256File } from '../src/utils.mjs';

function run(command, args) {
  return spawnSync(command, args, { cwd: PROJECT_ROOT, encoding: 'utf8' });
}

function checked(command, args) {
  const result = run(command, args);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

function cli(...args) {
  return JSON.parse(checked(process.execPath, ['bin/still2rig-psd.mjs', ...args]));
}

function raster(filename) {
  return readPsd(new Uint8Array(fs.readFileSync(filename)), { useImageData: true, skipThumbnail: true });
}

function pixel(filename, x, y) {
  const { width, data } = readPngRgba(filename);
  return Array.from(data.subarray(4 * (y * width + x), 4 * (y * width + x + 1)));
}

test('an arm repair retains the old PSD, separates both arms and fills the nearest body layer', (t) => {
  fs.mkdirSync(STATE_ROOT, { recursive: true });
  const fixture = fs.mkdtempSync(path.join(STATE_ROOT, 'test-arm-'));
  const id = path.basename(fixture).toLowerCase();
  const job = path.join(STATE_ROOT, 'jobs', id);
  t.after(() => {
    fs.rmSync(fixture, { recursive: true, force: true });
    fs.rmSync(job, { recursive: true, force: true });
  });
  const layers = path.join(fixture, 'layers');
  checked('python3', ['test/generate_fixture.py', '--output', layers, '--without-back-hair']);
  checked('python3', ['-c', `
from PIL import Image, ImageDraw
from pathlib import Path
import sys
d = Path(sys.argv[1])
def draw(name, rectangles):
    image = Image.new('RGBA', (96,96))
    for box, colour in rectangles:
        ImageDraw.Draw(image).rectangle(box, fill=colour)
    image.save(d/'layers'/f'{name}.png')
draw('topwear', [((28,67,67,77), (25,55,95,255))])
draw('bottomwear', [((20,78,75,95), (40,90,130,255))])
draw('handwear', [((4,66,29,80), (200,40,50,255)), ((4,81,18,90), (200,40,50,255)),
                 ((66,66,91,80), (190,34,60,255)), ((77,81,91,90), (190,34,60,255)),
                 ((3,74,3,80), (190,30,70,12))])
def flatten(target, names):
    base = Image.new('RGBA',(96,96),'white')
    for name in names:
        base.alpha_composite(Image.open(d/'layers'/f'{name}.png'))
    base.convert('RGB').save(d/target)
features = ['neck','face','eyewhite','irides','mouth','front hair']
flatten('source.png', ['bottomwear','handwear','topwear',*features])
draw('generated-bottom', [((17,78,78,95), (40,90,130,255))])
flatten('generated.png', ['generated-bottom','topwear',*features])
(d/'layers'/'generated-bottom.png').unlink()
`, fixture]);
  const seed = cli('prepare', path.join(fixture, 'source.png'), '--name', id);
  const archive = path.join(fixture, 'input.zip');
  checked('python3', ['test/make_result_bundle.py', '--layers', layers, '--archive', archive,
    '--input-sha256', seed.input.sha256, '--job', id]);
  cli('import', id, archive);
  cli('finalize', id);
  const base = path.join(job, 'output', `${id}.psd`);
  const prior = raster(base);
  assert.ok(prior.children.every(({ name }) => !name.startsWith('arm_')));
  const withoutArms = cli('repair', id);
  assert.equal(withoutArms.result.psd, path.relative(PROJECT_ROOT, base));
  assert.deepEqual(raster(base).imageData.data, prior.imageData.data);
  const baseline = sha256File(base);

  const landmarks = path.join(fixture, 'landmarks.json');
  fs.writeFileSync(landmarks, JSON.stringify({ schemaVersion: 1, canvas: [96, 96], arms: {
    arm_right: { shoulder: [25, 71], box: [2, 66, 30, 92] },
    arm_left: { shoulder: [70, 71], box: [66, 66, 94, 92] },
  } }));
  const request = cli('arm-requests', id, '--landmarks', landmarks);
  assert.equal(pixel(request.mask, 14, 73)[3], 0);
  assert.equal(pixel(request.mask, 45, 34)[3], 255);
  const result = path.join(fixture, 'generated.png');
  fs.appendFileSync(request.prompt, 'changed');
  assert.match(run(process.execPath, ['bin/still2rig-psd.mjs', 'arm-import', id, '--result', result]).stderr,
    /arm request file changed/);
  cli('arm-requests', id, '--landmarks', landmarks);
  const imported = cli('arm-import', id, '--result', result);
  assert.deepEqual(pixel(path.join(imported.layers, 'arm_right.png'), 6, 76), [200, 40, 50, 255]);
  assert.deepEqual(pixel(path.join(imported.layers, 'arm_right.png'), 3, 76), [190, 30, 70, 12]);
  assert.deepEqual(pixel(path.join(imported.layers, 'arm_left.png'), 87, 76), [190, 34, 60, 255]);
  assert.deepEqual(pixel(path.join(imported.layers, 'bottomwear.png'), 17, 85), [40, 90, 130, 255]);
  assert.equal(pixel(path.join(imported.layers, 'topwear.png'), 17, 85)[3], 0);
  assert.equal(pixel(path.join(imported.layers, 'handwear.png'), 6, 76)[3], 0);
  assert.equal(pixel(imported.armsHidden, 6, 76)[3], 0);

  const armed = cli('repair', id, '--arm-layers');
  const active = raster(armed.result.psd);
  const order = active.children.map(({ name }) => name);
  assert.deepEqual(order.slice(order.indexOf('topwear'), order.indexOf('neck') + 1),
    ['topwear', 'arm_right', 'arm_left', 'neck']);
  assert.equal(sha256File(base), baseline);
  assert.notEqual(armed.result.psd, withoutArms.result.psd);
  assert.deepEqual(active.imageData.data, raster(base).imageData.data);
  assert.equal(armed.qa.productionReady, withoutArms.qa.productionReady);
  const repeated = cli('repair', id);
  assert.deepEqual(raster(repeated.result.psd).imageData.data, active.imageData.data);
  assert.equal(sha256File(base), baseline);

  const front = cli('arm-requests', id, '--front');
  const bent = path.join(fixture, 'bent.png');
  const contours = path.join(fixture, 'contours.json');
  const right = [[23, 68], [28, 68], [31, 79], [46, 86], [42, 91], [25, 84]];
  const left = [[68, 68], [73, 68], [71, 84], [53, 91], [49, 86], [65, 79]];
  checked('python3', ['-c', `
from PIL import Image, ImageDraw
import json, sys
image = Image.new('RGBA', (96, 96), 'white')
image.alpha_composite(Image.open(sys.argv[1]).convert('RGBA'))
draw = ImageDraw.Draw(image)
for points, color in zip(json.loads(sys.argv[3]), ['#df5328', '#da663c']):
    draw.polygon([tuple(point) for point in points], fill=color)
image.convert('RGB').save(sys.argv[2])
`, front.input, bent, JSON.stringify([right, left])]);
  const writeContours = leftArm => fs.writeFileSync(contours, JSON.stringify({ schemaVersion: 1, canvas: [96, 96],
    arms: { arm_right_front: right, arm_left_front: leftArm } }));
  const importArgs = ['arm-import', id, '--front', '--result', bent, '--contours', contours];
  writeContours(right);
  assert.match(run(process.execPath, ['bin/still2rig-psd.mjs', ...importArgs]).stderr, /no area shared/);
  writeContours(left);
  const bentImport = cli(...importArgs);
  assert.deepEqual(pixel(bentImport.armsFront, 30, 81), [223, 83, 40, 255]);
  assert.equal(pixel(bentImport.armsFront, 6, 76)[3], 0);
  assert.equal(pixel(path.join(bentImport.layers, 'arm_right_front.png'), 14, 30)[3], 0);
  const restingHash = sha256File(repeated.result.psd);
  const both = cli('repair', id, '--arm-front-layers');
  assert.equal(both.qa.checks.frontArmLayers, true);
  assert.equal(sha256File(repeated.result.psd), restingHash);
  assert.notEqual(both.result.psd, repeated.result.psd);
  const poses = raster(both.result.psd);
  assert.deepEqual(poses.imageData.data, active.imageData.data);
  const newArms = poses.children.filter(({ name }) => name.endsWith('_front'));
  assert.deepEqual(newArms.map(({ name }) => name), ['arm_right_front', 'arm_left_front']);
  assert.ok(newArms.every(({ hidden }) => hidden));
  for (const layer of active.children) {
    assert.deepEqual(poses.children.find(({ name }) => layer.name === name).imageData.data, layer.imageData.data);
  }
  const afterBoth = cli('repair', id);
  assert.equal(afterBoth.qa.checks.frontArmLayers, true);
  assert.deepEqual(raster(afterBoth.result.psd).imageData.data, active.imageData.data);

  // Applying --layer-overrides to a job that already has conserved arm layers
  // must preserve all four arm layers and inherit the override on later repairs.
  const overrideDir = path.join(fixture, 'arm-layer-overrides');
  fs.mkdirSync(overrideDir, { recursive: true });
  const faceLayer = path.join(path.dirname(both.result.psd), '..', 'repairs', both.repairId, 'after', 'processed', 'layers', 'face.png');
  fs.copyFileSync(faceLayer, path.join(overrideDir, 'face.png'));
  const overridden = cli('repair', id, '--layer-overrides', overrideDir);
  assert.equal(overridden.qa.checks.frontArmLayers, true);
  assert.equal(overridden.qa.checks.armsBehindTopwear, true);
  assert.ok(raster(overridden.result.psd).children.some(({ name }) => name === 'arm_left_front'));
  const afterOverride = cli('repair', id);
  assert.equal(afterOverride.qa.checks.frontArmLayers, true);
  assert.ok(raster(afterOverride.result.psd).children.some(({ name }) => name === 'arm_right_front'));
});
