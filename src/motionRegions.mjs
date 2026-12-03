// Coordinates are in the PSD canvas, before the runtime trims transparent margins.
const materials = { headwear: ['chain', 'ribbon'], topwear: ['hem'], bottomwear: ['hem'], skirt: ['hem'] };
const opening = '<s2r:regions xmlns:s2r="urn:still2rig:motion:1">';
const closing = '</s2r:regions>';

export function validateMotionRegions(value, width, height, layerNames) {
  if (value?.version !== 1 || value.canvas?.[0] !== width || value.canvas?.[1] !== height ||
      !Array.isArray(value.regions) || value.regions.length > 24) throw Error('Invalid motion region canvas or version.');
  const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
    p[0] >= 0 && p[0] <= width && p[1] >= 0 && p[1] <= height;
  const layerCounts = new Map();
  return value.regions.map(region => {
    const { layer, material, pivot, tip, outline, feather } = region;
    if (!Object.hasOwn(materials, layer) || !materials[layer].includes(material) || !layerNames.includes(layer) ||
        !point(pivot) || !point(tip) || Math.hypot(tip[0]-pivot[0], tip[1]-pivot[1]) < 2 ||
        !Array.isArray(outline) || outline.length < 3 || outline.length > 64 || !outline.every(point) ||
        !Number.isFinite(feather) || feather < 1 || feather > Math.max(width, height)) {
      throw Error('Invalid layer, material or geometry in motion regions.');
    }
    const index = layerCounts.get(layer) ?? 0;
    const { parent } = region;
    if (parent !== undefined && (!Number.isInteger(parent) || parent < 0 || parent >= index)) {
      throw Error('A motion region parent must precede its child on the same layer.');
    }
    layerCounts.set(layer, index + 1);
    return { layer, material, pivot, tip, outline, feather, ...(parent === undefined ? {} : { parent }) };
  });
}

export function encodeMotionRegions(value, width, height, names) {
  const regions = validateMotionRegions(value, width, height, names);
  const json = JSON.stringify({ version: 1, canvas: [width, height], regions });
  return '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="">' +
    opening + json + closing + '</rdf:Description></rdf:RDF></x:xmpmeta>';
}

export function readMotionRegions(xmp, width, height, names) {
  if (typeof xmp !== 'string') return [];
  const start = xmp.indexOf(opening);
  if (start < 0) return [];
  const end = xmp.indexOf(closing, start + opening.length);
  if (end < 0 || end - start > 131072) return [];
  try {
    return validateMotionRegions(JSON.parse(xmp.slice(start + opening.length, end)), width, height, names);
  } catch {
    return [];
  }
}
