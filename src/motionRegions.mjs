// Coordinates are in the PSD canvas, before the runtime trims transparent margins.
const materials = { headwear: ['chain', 'ribbon'], topwear: ['hem'], bottomwear: ['hem'], skirt: ['hem'] };
const opening = '<s2r:regions xmlns:s2r="urn:still2rig:motion:1">';
const closing = '</s2r:regions>';
const maxRegionTextLength = 131072;

export function validateMotionRegions(value, width, height, layerNames) {
  if (value?.version !== 1 || value.canvas?.[0] !== width || value.canvas?.[1] !== height ||
      !Array.isArray(value.regions) || value.regions.length > 24) throw Error('Invalid motion region canvas or version.');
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
  let foldCount = 0;
  let bowPieceCount = 0;
  let sectionCount = 0;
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
    if (region.ruffles !== undefined) {
      if (material !== 'hem' || !Array.isArray(region.ruffles)) throw Error('Ruffles require a garment panel.');
      result.ruffles = region.ruffles.map(({ sections, feather }) => {
        if (!Array.isArray(sections) || sections.length < 3 || sections.length > 32 ||
            sectionCount + sections.length > 128 || !Number.isFinite(feather) || feather < 1 || feather > height) {
          throw Error('Invalid ruffle size or edge feather.');
        }
        sectionCount += sections.length;
        const valid = sections.every((s, i) => Array.isArray(s) && s.length === 3 &&
          point([s[0], s[1]]) && point([s[0], s[2]]) && s[2] - s[1] >= 2 &&
          (!i || s[0] > sections[i - 1][0]));
        if (!valid) throw Error('Ruffle sections must run left to right with a free edge below the seam.');
        return { sections, feather };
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

export function encodeMotionRegions(value, width, height, names) {
  const regions = validateMotionRegions(value, width, height, names);
  const json = JSON.stringify({ version: 1, canvas: [width, height], regions });
  if (opening.length + json.length > maxRegionTextLength) throw Error('Motion region metadata exceeds the PSD reader limit.');
  return '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="">' +
    opening + json + closing + '</rdf:Description></rdf:RDF></x:xmpmeta>';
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
