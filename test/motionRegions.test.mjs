import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeMotionRegions, readMotionRegions, validateMotionRegions } from '../src/motionRegions.mjs';

const width = 100, height = 100;
const geometry = { pivot: [50, 20], tip: [50, 80], outline: [[20, 10], [80, 10], [80, 90], [20, 90]], feather: 4 };
const region = { ...geometry, layer: 'headwear', material: 'chain' };
const layers = {
  headwear: ['chain', 'ribbon', 'rigid', 'tuft'],
  topwear: ['hem', 'ribbon', 'chain', 'rigid'],
  bottomwear: ['hem', 'ribbon'],
  skirt: ['hem', 'ribbon'],
  sleeve: ['hem', 'ribbon', 'chain'],
  handwear: ['hem', 'ribbon', 'chain'],
  'front hair': ['tuft', 'ribbon'],
  'back hair': ['tuft', 'ribbon'],
  earwear: ['chain', 'ribbon', 'rigid', 'tuft'],
  'hair ribbon': ['chain', 'ribbon', 'rigid'],
  necktie: ['chain', 'ribbon', 'hem'],
  neckwear: ['chain', 'ribbon', 'rigid', 'hem'],
  'neck ribbon': ['chain', 'ribbon', 'rigid'],
};
const names = [...Object.keys(layers), 'face'];
const payload = regions => ({ version: 1, canvas: [width, height], regions });
const validate = regions => validateMotionRegions(payload(regions), width, height, names);

test('v1 accepts only the supported layer and material combinations, up to 32 regions', () => {
  for (const [layer, allowed] of Object.entries(layers)) {
    for (const material of ['chain', 'ribbon', 'hem', 'tuft', 'rigid']) {
      const candidate = { ...geometry, layer, material };
      if (allowed.includes(material)) assert.deepEqual(validate([candidate]), [candidate]);
      else assert.throws(() => validate([candidate]), /layer, material/);
    }
  }
  assert.throws(() => validate([{ ...region, layer: 'face' }]), /layer, material/);
  assert.equal(validate(Array(32).fill(region)).length, 32);
  assert.throws(() => validate(Array(33).fill(region)), /canvas or version/);
  assert.throws(() => validate([{ ...region, folds: [] }]), /Only hems/);
  assert.throws(() => validate([{ ...region, bows: [] }]), /garment panel/);
});

test('v1 round-trips all optional settings through XMP without adding defaults', () => {
  const fine = [
    { ...region, id: 'Pin-1', stiff: true,
      physics: { stiffness: .3, damping: 2.5, gain: 0, gravity: 2, bounce: 0 },
      attachment: { mode: 'hang', followLayer: 'front hair', anchor: [0, 100] },
      expressionAngles: { neutral: 0, joy: .8, shy: -.8, angry: .2, sad: -.4, surprised: .6, flustered: .4, unamused: -.2, wink: .3 },
      idleTwitch: { minInterval: .5, maxInterval: 120, impulse: -2, count: 4, gap: .04 } },
    { ...region, id: 'A'.repeat(48), stiff: false, parent: 0, attachment: { mode: 'plate' } },
    { ...region, layer: 'earwear', material: 'tuft', attachment: { mode: 'stand' },
      idleTwitch: { minInterval: 60, maxInterval: 60, impulse: 2 } },
    { ...region, attachment: {} },
    { ...region, attachment: { mode: 'deform' } },
  ];
  const metadata = encodeMotionRegions(payload(fine), width, height, names);
  assert.deepEqual(readMotionRegions(metadata, width, height, names), fine);
  assert.deepEqual(validate([{ ...region, id: undefined, attachment: { mode: undefined }, physics: { gain: undefined } }]),
    [{ ...region, attachment: {}, physics: {} }]);
});

test('v1 rejects malformed fine-region attributes', () => {
  const reject = (fields, reason) => assert.throws(() => validate([{ ...region, ...fields }]), reason);
  for (const id of ['', 'a b', 'a'.repeat(49), 'a/b', 1, null]) reject({ id }, /IDs/);
  assert.throws(() => validate([{ ...region, id: 'shared' }, { ...region, layer: 'earwear', id: 'shared' }]), /unique/);
  reject({ stiff: 'true' }, /stiff/);
  reject({ material: 'ribbon', stiff: false }, /stiff/);
  for (const physics of [null, [], { stiffness: .29 }, { stiffness: 3.01 }, { damping: .29 }, { damping: 2.51 },
    { gain: -.01 }, { gain: 2.51 }, { gravity: -.01 }, { gravity: 2.01 }, { bounce: -.01 }, { bounce: 2.01 },
    { damping: NaN }, { bounce: Infinity }, { gain: '1' }]) reject({ physics }, /physics/);
  for (const attachment of [null, [], { mode: 'stick' }, { followLayer: '' }, { followLayer: 'unknown' },
    { anchor: [101, 30] }, { anchor: [10, Infinity] }, { anchor: [30] }]) reject({ attachment }, /attachment/);
  for (const expressionAngles of [null, [], { happy: 0 }, { joy: -.81 }, { sad: .81 }, { wink: NaN }, { angry: '0' }]) {
    reject({ expressionAngles }, /expression angle/);
  }
  const idle = { minInterval: .5, maxInterval: 2, impulse: 1 };
  for (const fields of [{ minInterval: .49 }, { minInterval: 61 }, { maxInterval: .49 }, { maxInterval: 121 },
    { impulse: -2.01 }, { impulse: NaN }, { count: 0 }, { count: 1.5 }, { count: 5 }, { gap: .03 }, { gap: 1.01 }]) {
    reject({ idleTwitch: { ...idle, ...fields } }, /idle twitch/);
  }
  reject({ idleTwitch: { impulse: 1 } }, /idle twitch/);
});

test('legacy v1 regions keep identical names, shapes, indices, folds and bows in XMP', () => {
  const { pivot, ...piece } = geometry;
  const legacy = [
    region,
    { ...region, material: 'ribbon', parent: 0 },
    { ...geometry, layer: 'topwear', material: 'hem', folds: [{ ...geometry, lip: [70, 80] }],
      bows: [{ knot: pivot, radius: 4, pieces: [{ ...piece, kind: 'tail' }] }] },
  ];
  const metadata = encodeMotionRegions(payload(legacy), width, height, names);
  assert.deepEqual(readMotionRegions(metadata, width, height, names), legacy);
  assert.deepEqual(readMotionRegions(undefined, width, height, names), []);
  assert.deepEqual(readMotionRegions(metadata, width - 1, height, names), []);
});
