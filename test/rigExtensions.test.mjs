import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { readPsd } from 'ag-psd';
import { buildPsd } from '../src/psd.mjs';
import { readMotionRegions } from '../src/motionRegions.mjs';
import { validateRigExtensions, encodeRigExtensions, readRigExtensions } from '../src/rigExtensions.mjs';

const names = ['headwear', 'face', 'eyewhite', 'irides', 'mouth_close'];
const make = () => ({
  version: 1, canvas: [100, 100],
  bones: [{ id: 'root', pivot: [0, 0] }, { id: 'ear', parent: 'root', layer: 'headwear', pivot: [50, 40],
    tip: [42, 18], outline: [[28, 10], [61, 10], [61, 51], [28, 51]], feather: 8, weight: .9 }],
  actions: [{ id: 'hop', label: '耳 <ぽん> & リボン', periodSeconds: .85, channels: [
    { bone: 'root', property: 'translateY', amp: -20, waveform: 'hop', power: 1.4 },
    { bone: 'ear', property: 'rotate', amp: .2, phase: -.2, offset: .1 },
    { bone: 'ear', property: 'scaleY', amp: .03, waveform: 'triangle' },
  ] }],
});
const validate = rig => validateRigExtensions(rig, 100, 100, names);

test('rig validation requires a canvas-matched parent-first tree and bounds the attachments', () => {
  assert.deepEqual(validate(make()), make());
  for (const change of [
    v => v.canvas[0]++, v => v.bones.reverse(), v => v.bones[0].parent = 'ear',
    v => v.bones[1].parent = 'ear', v => v.bones[1].id = 'root', v => v.bones[1].layer = 'missing',
    v => delete v.bones[1].layer, v => v.bones[1].outline[0] = [-1, 0], v => v.bones[1].outline.pop() && v.bones[1].outline.pop(),
    v => v.bones[1].feather = 101, v => v.bones[1].weight = -.01, v => v.bones[0].pivot = [1, Infinity],
    v => v.extra = 'x'.repeat(131072),
  ]) {
    const rig = make(); change(rig); assert.throws(() => validate(rig));
  }
});

test('custom IDs, channel ranges and supported waveforms are validated', () => {
  for (const change of [
    (a,c) => a.id = 'none', (a,c) => a.label = '空白 ',
    (a,c) => a.label = '改\n行', (a,c) => a.periodSeconds = .19,
    (a,c) => c.bone = 'unknown', (a,c) => c.property = 'constructor',
    (a,c) => c.amp = -36, (a,c) => c.waveform = 'noise', (a,c) => c.phase = -4.01,
    (a,c) => c.power = 4.01, (a,c) => c.offset = NaN,
  ]) {
    const rig = make(); change(rig.actions[0], rig.actions[0].channels[0]); assert.throws(() => validate(rig));
  }
  const duplicate = make(); duplicate.actions.push(duplicate.actions[0]); assert.throws(() => validate(duplicate));
});

test('rig XMP works alone and beside motion regions through PSD assembly', t => {
  const rig = make();
  const packet = encodeRigExtensions(rig, 100, 100, names);
  assert.deepEqual(readRigExtensions(packet, 100, 100, names), rig);
  assert.equal(readRigExtensions(packet.replace('"version":1','"version":0'), 100, 100, names), null);
  assert.equal(readRigExtensions(undefined, 100, 100, names), null);
  assert.equal(readRigExtensions(packet, 101, 100, names), null);
  assert.ok(!packet.includes(' & '));
  fs.mkdirSync('.still2rig-psd', { recursive: true });
  const folder = fs.mkdtempSync(path.resolve('.still2rig-psd', 'test-rig-extensions-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const files = spawnSync('python3', ['-c',
    'from PIL import Image; import pathlib,sys; p=pathlib.Path(sys.argv[1]); im=Image.new("RGBA",(100,100),(128,64,64,255)); [im.save(p/(n+".png")) for n in sys.argv[2:]]',
    folder, ...names], { encoding: 'utf8' });
  assert.equal(files.status, 0, files.stderr);
  const regions = [{ layer: 'headwear', material: 'ribbon', pivot: [50, 25], tip: [50, 75],
    outline: [[35, 15], [65, 15], [65, 85], [35, 85]], feather: 4 }];
  for (const combined of [false, true]) {
    const output = path.join(folder, (combined ? 'both' : 'rig') + '.psd');
    buildPsd({ layerDir: folder, output, reportFile: path.join(folder, 'report.json'), rigExtensions: rig,
      ...(combined ? { motionRegions: { version: 1, canvas: [100, 100], regions } } : {}) });
    const psd = readPsd(fs.readFileSync(output), { skipLayerImageData: true, skipCompositeImageData: true });
    const xmp = psd.imageResources.xmpMetadata;
    assert.equal((xmp.match(/<x:xmpmeta\b/g) ?? []).length, 1);
    assert.deepEqual(readRigExtensions(xmp, 100, 100, names), rig);
    assert.deepEqual(readMotionRegions(xmp, 100, 100, names), combined ? regions : []);
  }
});
