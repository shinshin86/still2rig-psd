import { wrapXmpElements, xmpJson } from './psdXmp.mjs';

// Coordinates are in the PSD canvas, before the runtime trims transparent margins.
const materials = {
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
const physicsRanges = { stiffness: [.3, 3], damping: [.3, 2.5], gain: [0, 2.5], gravity: [0, 2], bounce: [0, 2] };
const attachmentModes = ['deform', 'plate', 'hang', 'stand'];
const expressions = ['neutral', 'joy', 'shy', 'angry', 'sad', 'surprised', 'flustered', 'unamused', 'wink'];
const opening = '<s2r:regions xmlns:s2r="urn:still2rig:motion:1">';
const closing = '</s2r:regions>';
const maxRegionTextLength = 131072;
const inRange = (number, min, max) => Number.isFinite(number) && number >= min && number <= max;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function validateMotionRegions(value, width, height, layerNames) {
  if (value?.version !== 1 || value.canvas?.[0] !== width || value.canvas?.[1] !== height ||
      !Array.isArray(value.regions) || value.regions.length > 32) throw Error('Invalid motion region canvas or version.');
  const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
    p[0] >= 0 && p[0] <= width && p[1] >= 0 && p[1] <= height;
  function geometry({ pivot, tip, outline, feather }) {
    if (!point(pivot) || !point(tip) || Math.hypot(tip[0]-pivot[0], tip[1]-pivot[1]) < 2 ||
        !Array.isArray(outline) || outline.length < 3 || outline.length > 64 || !outline.every(point) ||
        !Number.isFinite(feather) || feather < 1 || feather > Math.max(width, height)) {
      throw Error('Invalid motion region geometry.');
    }
    return { pivot, tip, outline, feather };
  }
  const layerCounts = new Map();
  const ids = new Set();
  let foldCount = 0;
  let bowPieceCount = 0;
  return value.regions.map(region => {
    const { layer, material } = region;
    if (!Object.hasOwn(materials, layer) || !materials[layer].includes(material) || !layerNames.includes(layer)) {
      throw Error('Invalid layer, material or geometry in motion regions.');
    }
    const index = layerCounts.get(layer) ?? 0;
    const { parent } = region;
    if (parent !== undefined && (!Number.isInteger(parent) || parent < 0 || parent >= index)) {
      throw Error('A motion region parent must precede its child on the same layer.');
    }
    layerCounts.set(layer, index + 1);
    const result = { layer, material, ...geometry(region), ...(parent === undefined ? {} : { parent }) };
    const { id, stiff, physics, attachment, expressionAngles, idleTwitch } = region;
    if (id !== undefined) {
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,48}$/.test(id) || ids.has(id)) {
        throw Error('Motion region IDs must be unique and contain 1–48 letters, digits, underscores or hyphens.');
      }
      ids.add(id);
      result.id = id;
    }
    if (stiff !== undefined) {
      if (material !== 'chain' || typeof stiff !== 'boolean') throw Error('Only chains accept a boolean stiff setting.');
      result.stiff = stiff;
    }
    if (physics !== undefined) {
      if (!isRecord(physics)) throw Error('Invalid motion region physics.');
      result.physics = {};
      for (const [key, [min, max]] of Object.entries(physicsRanges)) {
        if (physics[key] === undefined) continue;
        if (!inRange(physics[key], min, max)) throw Error(`Motion region physics ${key} must be between ${min} and ${max}.`);
        result.physics[key] = physics[key];
      }
    }
    if (attachment !== undefined) {
      if (!isRecord(attachment)) throw Error('Invalid motion region attachment.');
      const { mode, followLayer, anchor } = attachment;
      if ((mode !== undefined && !attachmentModes.includes(mode)) ||
          (followLayer !== undefined && (typeof followLayer !== 'string' || !followLayer.trim() || !layerNames.includes(followLayer))) ||
          (anchor !== undefined && !point(anchor))) throw Error('Invalid motion region attachment.');
      result.attachment = {
        ...(mode === undefined ? {} : { mode }),
        ...(followLayer === undefined ? {} : { followLayer }),
        ...(anchor === undefined ? {} : { anchor }),
      };
    }
    if (expressionAngles !== undefined) {
      if (!isRecord(expressionAngles)) throw Error('Invalid motion region expression angles.');
      result.expressionAngles = {};
      for (const [key, angle] of Object.entries(expressionAngles)) {
        if (!expressions.includes(key) || !inRange(angle, -.8, .8)) throw Error('Invalid motion region expression angle.');
        result.expressionAngles[key] = angle;
      }
    }
    if (idleTwitch !== undefined) {
      if (!isRecord(idleTwitch)) throw Error('Invalid motion region idle twitch.');
      const { minInterval, maxInterval, impulse, count, gap } = idleTwitch;
      if (!inRange(minInterval, .5, 60) || !inRange(maxInterval, minInterval, 120) || !inRange(impulse, -2, 2) ||
          (count !== undefined && (!Number.isInteger(count) || !inRange(count, 1, 4))) ||
          (gap !== undefined && !inRange(gap, .04, 1))) throw Error('Invalid motion region idle twitch.');
      result.idleTwitch = { minInterval, maxInterval, impulse,
        ...(count === undefined ? {} : { count }), ...(gap === undefined ? {} : { gap }) };
    }
    if (region.folds !== undefined) {
      if (material !== 'hem' || !Array.isArray(region.folds) || foldCount + region.folds.length > 32) {
        throw Error('Only hems accept folds, up to 32 per drawing.');
      }
      foldCount += region.folds.length;
      result.folds = region.folds.map(fold => {
        const shape = geometry(fold), { pivot, tip } = shape, { lip } = fold;
        const dx = tip[0] - pivot[0], dy = tip[1] - pivot[1];
        if (!point(lip) || Math.abs((lip[0]-pivot[0])*dy - (lip[1]-pivot[1])*dx) / Math.hypot(dx, dy) < 1) {
          throw Error('The free lip must lie to one side of the drawn crease.');
        }
        const { stiffness } = fold;
        if (stiffness !== undefined && (!Number.isFinite(stiffness) || stiffness < .4 || stiffness > 2.5)) {
          throw Error('Fold stiffness must be between 0.4 and 2.5.');
        }
        return { ...shape, lip, ...(stiffness === undefined ? {} : { stiffness }) };
      });
    }
    if (region.bows !== undefined) {
      if (material !== 'hem' || !Array.isArray(region.bows) || region.bows.length > 8) {
        throw Error('A garment panel accepts up to eight bows.');
      }
      result.bows = region.bows.map(({ knot, radius, pieces }) => {
        if (!point(knot) || !Number.isFinite(radius) || radius < 1 ||
            !Array.isArray(pieces) || !pieces.length || bowPieceCount + pieces.length > 32) {
          throw Error('A bow requires a fixed knot and visible pieces, up to 32 pieces per drawing.');
        }
        bowPieceCount += pieces.length;
        return { knot, radius, pieces: pieces.map(piece => {
          const { tip, outline, feather } = geometry({ ...piece, pivot: knot });
          if (!['loop', 'tail'].includes(piece.kind) || Math.hypot(tip[0] - knot[0], tip[1] - knot[1]) <= radius) {
            throw Error('A bow loop or tail must extend beyond its knot.');
          }
          return { kind: piece.kind, tip, outline, feather };
        }) };
      });
    }
    return result;
  });
}

export function encodeMotionRegionElement(value, width, height, names) {
  const regions = validateMotionRegions(value, width, height, names);
  const json = xmpJson({ version: 1, canvas: [width, height], regions });
  if (opening.length + json.length > maxRegionTextLength) throw Error('Motion region metadata exceeds the PSD reader limit.');
  return opening + json + closing;
}

export function encodeMotionRegions(value, width, height, names) {
  return wrapXmpElements(encodeMotionRegionElement(value, width, height, names));
}

export function readMotionRegions(xmp, width, height, names) {
  if (typeof xmp !== 'string') return [];
  const start = xmp.indexOf(opening);
  if (start < 0) return [];
  const end = xmp.indexOf(closing, start + opening.length);
  if (end < 0 || end - start > maxRegionTextLength) return [];
  try {
    return validateMotionRegions(JSON.parse(xmp.slice(start + opening.length, end)), width, height, names);
  } catch {
    return [];
  }
}
