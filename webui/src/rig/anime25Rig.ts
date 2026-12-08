/*!
 * Based on Anime2.5DRig (https://github.com/852wa/Anime2.5DRig)
 * by 852wa (hakoniwa), MIT License.
 */
import { readMotionRegions, type MotionRegion } from '../../../src/motionRegions.mjs';
import { readRigExtensions, type RigExtensions } from '../../../src/rigExtensions.mjs';
import { readPsd } from 'ag-psd';
import { applyPsdLayerOrder } from '../psdLayerEditor';

export interface Anime25RigLayer {
  motionRegions?: MotionRegion[];
  name: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  z?: number;
  depth?: number;
  group?: string;
  phys?: string | null;
  fade?: string | null;
  side?: string | null;
  strands?: { x: number; rootY: number; tipY: number }[] | null;
  synthetic?: boolean;
  img?: {
    width: number;
    height: number;
    data: Uint8ClampedArray;
  };
}

export interface Anime25RigResult {
  rigExtensions?: RigExtensions;
  canvas: { w: number; h: number };
  layers: Anime25RigLayer[];
  anchors: Record<string, unknown>;
  warnings: string[];
  synth?: {
    eye?: boolean;
    mouth?: boolean;
  };
}

export interface Anime25Rigger {
  buildRig: (psd: unknown, opts?: unknown) => Anime25RigResult;
  cleanPsdLayers: (psd: unknown) => { noisy: number; layers: number };
  normName: (name: string) => string;
  baseName: (name: string) => string;
}

export interface Anime25RigSummary {
  canvasWidth: number;
  canvasHeight: number;
  layerCount: number;
  anchorCount: number;
  strandCount: number;
  partsFound: string[];
  missingRequiredParts: string[];
  warnings: string[];
  preprocessed: {
    noisy: number;
    layers: number;
  };
}

export interface Anime25RigDetection {
  mode: 'motion' | 'static';
  usable: boolean;
  rig: Anime25RigResult | null;
  summary: Anime25RigSummary | null;
  reason: string;
}

declare global {
  interface Window {
    Rigger?: Anime25Rigger;
  }

  var Rigger: Anime25Rigger | undefined;
}

const REQUIRED_PARTS = ['face'];

function getRigger(): Anime25Rigger | null {
  return globalThis.Rigger || null;
}

export function normalizeRigLayerName(
  rigger: Pick<Anime25Rigger, 'baseName'>,
  name: string,
): string {
  return rigger.baseName(name.replace(/_(l|r)$/i, ''));
}

export function summarizeAnime25Rig(
  rig: Anime25RigResult,
  rigger: Pick<Anime25Rigger, 'baseName'>,
  preprocessed: { noisy: number; layers: number },
): Anime25RigSummary {
  const partsFound = [
    ...new Set(
      rig.layers
        .map((layer) => normalizeRigLayerName(rigger, layer.name))
        .sort(),
    ),
  ];
  const parts = new Set(partsFound);
  const missingRequiredParts = REQUIRED_PARTS.filter((part) => !parts.has(part));

  return {
    canvasWidth: rig.canvas.w,
    canvasHeight: rig.canvas.h,
    layerCount: rig.layers.length,
    anchorCount: Object.keys(rig.anchors).length,
    strandCount: rig.layers.reduce(
      (total, layer) => total + (layer.strands?.length || 0),
      0,
    ),
    partsFound,
    missingRequiredParts,
    warnings: rig.warnings,
    preprocessed,
  };
}

export function isAnime25RigUsable(summary: Anime25RigSummary): boolean {
  return summary.missingRequiredParts.length === 0;
}

export async function detectAnime25RigFromBuffer(
  buffer: ArrayBuffer,
  layerOrder?: readonly string[] | null,
  rigger: Anime25Rigger | null = getRigger(),
): Promise<Anime25RigDetection> {
  if (!rigger) {
    return {
      mode: 'static',
      usable: false,
      rig: null,
      summary: null,
      reason: 'Anime2.5DRig rigger runtime is not loaded.',
    };
  }

  try {
    const psd = readPsd(new Uint8Array(buffer.slice(0)), {
      useImageData: true,
      skipThumbnail: true,
    });
    if (layerOrder) applyPsdLayerOrder(psd, layerOrder);
    const preprocessed = rigger.cleanPsdLayers(psd);
    const rig = rigger.buildRig(psd);
    const regions = readMotionRegions(psd.imageResources?.xmpMetadata, psd.width, psd.height, rig.layers.map(layer => layer.name));
    for (const layer of rig.layers) {
      const authored = regions.filter(region => region.layer === layer.name);
      if (authored.length) layer.motionRegions = authored;
    }
    const layerNames = rig.layers.flatMap(({ name }) => [name, name.replace(/_[lr]$/i, '')]);
    const extensions = readRigExtensions(psd.imageResources?.xmpMetadata, psd.width, psd.height, layerNames);
    if (extensions) rig.rigExtensions = extensions;
    const summary = summarizeAnime25Rig(rig, rigger, preprocessed);
    const blockingReasons = [
      ...summary.missingRequiredParts.map((part) => `missing part: ${part}`),
    ];
    const usable = isAnime25RigUsable(summary);

    return {
      mode: usable ? 'motion' : 'static',
      usable,
      rig,
      summary,
      reason: usable
        ? rig.warnings.length > 0
          ? `Anime2.5DRig parts detected with warnings: ${rig.warnings.join('; ')}`
          : 'Anime2.5DRig parts detected.'
        : blockingReasons.join('; '),
    };
  } catch (error) {
    return {
      mode: 'static',
      usable: false,
      rig: null,
      summary: null,
      reason:
        error instanceof Error
          ? error.message
          : 'Failed to detect Anime2.5DRig parts.',
    };
  }
}

export {};
