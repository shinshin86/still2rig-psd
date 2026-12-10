import { expressionParameterNames } from '../../../src/expressionPresets.mjs';
import type { AvatarRuntimeKind } from './avatarRuntime';
import type { LookTarget } from './lookTarget.mjs';
import { measureBody, nearestMount, projectJoint, solveBodyPose, turnAllowance } from './bodyGeometry.mjs';
import { advanceShoulders, shoulderWeights } from './shoulderTurn.mjs';
import { ExtendedAvatarMotion } from './extendedAvatarMotion';
import { builtinActions } from './actionLoop';
import { createArticulatedRig } from './articulatedRig';
import { breathingWave, neutralSpeechArticulation } from './conversationMotion';
import { warpFacialSphere } from './facePerspective';
import { advanceCamera, computeCameraPreset, createCameraState, isCameraPreset, startCameraTransition,
  type CameraPreset, type CameraState, type CameraView } from './cameraFraming';
import { advanceHairFollower, advanceTrailingHairFollower, createHairFollower, hairGravityPull,
  sampleHairSCurve, saturateHairTip, type HairFollower } from './hairFollowThrough';
import { computeGazeLidBrowFollow, sampleOrganicBlink } from './irisSettle';
import { clampRegionImpulse, createRegionSurface, projectRegionSurface, moveRegions,
  type MoveRegionsOptions, type RegionBindings } from './regionMotion';
import { findHangingHeadwear, type Pendant } from './hangingHeadwear.mjs';
import { createGarmentWeightField } from './garmentWeights.mjs';
import { distanceToPaint } from './garmentContact';
import { applyWeightShift, groundStandingLegs, locateWeightShift } from './weightShift.mjs';
import { createDetailState, sampleDetailMotion, detailPart, type DetailPart, type DetailState } from './detailMotion';
import { createMouthController, mouthContour, mouthRestWeight, type MouthContour, type MouthFrame, type MouthSelection } from './mouthExpression.mjs';
import { updateHairMotionInput, limitHairMotion, type HairMotionInput, type HairMotionLimitState } from './hairMotionLimit.mjs';
import { drawnEyeFeatures, morphDrawnEye, drawnBlinkOpacity, type DrawnEyeFeatures } from './drawnEye.mjs';
import { drawnEyeDefinitions, type DrawnEye, createEyeDrawingSlot, eyeDrawingAlpha, eyeSlotParameters, type EyeDrawing, type EyeDrawingFrame, type EyeDrawingSnapshot } from './eyeDrawing.mjs';
import { composeTrackedExpression, morphClosedWink, shapeBrow, shapeUpperLid, shapeWink, smileForSide, upperLidShape } from './expressionParts.mjs';
/*!
 * Based on Anime2.5DRig (https://github.com/852wa/Anime2.5DRig)
 * by 852wa (hakoniwa), MIT License.
 */
import type { TrackingInput } from '../tracking/pose.mjs';
import type { Anime25RigLayer, Anime25RigResult } from './anime25Rig';
import { ARM_FRONT_HANDOFF_DEGREES, ARM_INWARD_DEGREES, armParameterDegrees, armBend, isArmLayer, isFrontArmLayer, locateArm, raiseAngle, swingArm, type ArmSupport } from './armSwing.mjs';
import { advanceArmSpring, advanceIdleChoreography, createIdleChoreography, type IdleChoreography } from './idleChoreography.mjs';
import { morphSmile, raiseLowerLid, resolveEyeExpression, smileInkVisibility, upperLidY } from './eyeExpression.mjs';
import {
  createPsdMotionProfileRuntime,
  DEFAULT_PSD_MOTION_PARAMETERS,
  type PsdMotionParameters,
  type PsdMotionProfile,
} from '../psdMotionProfile';

// Match the authored pose response of the original 60 Hz preview.
const POSE_DECAY_RATE = -60 * Math.log1p(-14 / 60);
const SIMULATION_HZ = 120;
const idleAxes = { angleX: 'ax', angleY: 'ay', angleZ: 'az', eyeX: 'ex', eyeY: 'ey' } as const;
const idleKeys = Object.keys(idleAxes) as (keyof typeof idleAxes)[];
const faceSphereLayers = new Set(['face', 'nose', 'facedetail', 'eyewear', 'eyewhite', 'irides', 'eyelash', 'eyebrow',
  'eye_close', 'eye_smile', 'blush', 'tears', 'sweat', 'anger_mark']);

interface Point {
  cx: number;
  cy: number;
}

interface BoxAnchor extends Point {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

interface EyeAnchor {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  icx: number;
  icy: number;
  closeY: number;
  closedBounds?: { x0: number; x1: number; y0: number; y1: number } | null;
  closedCurve?: { x: number; y: number }[] | null;
  smileY?: number;
  browCurve?: { x: number; y: number }[];
  browBounds?: { x0: number; x1: number; y0: number; y1: number } | null;
  smileInkBounds?: { x0: number; x1: number; y0: number; y1: number };
  creaseCurve?: { x: number; y: number }[];
  upperLid?: { x: number; y: number }[];
  smileLid?: { x: number; y: number }[];
}

interface RigAnchors {
  face: BoxAnchor;
  eyeL?: EyeAnchor;
  eyeR?: EyeAnchor;
  mouth: BoxAnchor & { closedHeight?: number };
  neckPivot: Point;
  neckTop: number;
  neckBottom: number;
  bodyPivot: Point;
  faceScale: number;
}

interface SpringAxis {
  x: number;
  v: number;
  dx: number;
}

interface StrandSpring {
  stiff: SpringAxis;
  soft: SpringAxis;
  follower?: HairFollower;
  tipFollower?: HairFollower;
  liftFollower?: HairFollower;
  phase: number;
}

interface RenderLayer extends Anime25RigLayer {
  surface?: ReturnType<typeof createRegionSurface>;
  fabric?: { freedom: Float32Array; reach: number; hemFollow: number; cellDiagonal: number };
  armJoint?: { clearance: Float32Array; depth: number };
  splitArmJoint?: { clearance: Float32Array; depth: number };
  mount?: MotionMount;
  pendantMounts?: Map<Pendant, MotionMount>;
  shoulderWeights?: Float32Array;
  arm?: { support: ArmSupport; bend: Float32Array; spring: { angle: number; velocity: number }; front: boolean; visible: boolean };
  pendantVertices?: (Pendant | undefined)[];
  detailPart: DetailPart;
  secondaryWeights?: Float32Array;
  hairLimitReference?: boolean;
  hairLimitState?: HairMotionLimitState;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  depth: number;
  group: string;
  img: {
    width: number;
    height: number;
    data: Uint8ClampedArray;
  };
  base: Float32Array;
  cur: Float32Array;
  nx: number;
  ny: number;
  uv: Float32Array;
  indices: Uint16Array;
  bn: string;
  nIdx: number;
  tex: WebGLTexture;
  vboPos: WebGLBuffer;
  vboUV: WebGLBuffer;
  vboInk: WebGLBuffer;
  vboShade: WebGLBuffer;
  lidShade: Float32Array;
  inkVisibility: Float32Array;
  ibo: WebGLBuffer;
  sw?: Float32Array;
  su?: Float32Array;
  strandSpan?: Float32Array;
  spr?: StrandSpring[];
  bw?: Float32Array;
}

interface MotionMount {
  x: number; y: number; layer: RenderLayer; pendant?: Pendant;
  state: DetailState; secondary: ExtendedAvatarMotion['secondary'];
  sin: number; cosDelta: number;
  shoulderX: number; shoulderY: number;
}

interface MotionParams extends PsdMotionParameters {
  breath: number;
  breathHead: number;
}

interface AnimationState extends Partial<ReturnType<ExtendedAvatarMotion['snapshot']>> {
  shoulderState?: { turn: number; velocity: number };
  mountStates?: DetailState[];
  regionStates?: Map<string, RegionBindings[number]['state'][]>;
  activeExpression?: string;
  regionImpulses?: Map<string, number>;
  breezePhase: number;
  eyeSlots?: Record<'L'|'R', EyeDrawingSnapshot>;
  eyeDrawings?: Record<'L' | 'R', EyeDrawing>;
  mouthSelection?: MouthSelection;
  speechWidth?: number;
  cameraState?: CameraState;
  actingBlink?: { pending: number; fast: boolean; readyAt: number };
  organicBlink?: boolean;
  current: MotionParams; blinkT: number; nextBlink: number; nextRandom: number;
  randomTarget: { ax: number; ay: number; az: number; bd: number; ex: number; ey: number };
  idle?: IdleChoreography;
  armSprings?: Map<string, { angle: number; velocity: number }>;
  armPose?: { front: boolean; leaving: boolean; started: number };
  bounce: { x: number; v: number; dy: number };
  springs: Map<string, StrandSpring[]>;
}

// The webcam derives a lean from head angles. It can drive balance without
// claiming that the camera actually measured a shoulder turn.
export type AvatarTrackingInput = Partial<TrackingInput> & { estimatedBody?: number };

export interface Anime25RigAvatar {
  readonly runtimeKind: AvatarRuntimeKind;
  hasHangingHeadwear: () => boolean;
  hasAuthoredHem: () => boolean;
  hasWeightShift: () => boolean;
  hasArms: () => boolean;
  hasFrontArms: () => boolean;
  setFaceInspectionCapture: (enabled: boolean) => void;
  getFaceInspectionFrame: () => { width: number; height: number; data: Uint8ClampedArray } | null;
  setEyeExpressionTarget: (values: Partial<PsdMotionParameters> | null) => void;
  setActiveExpression: (id: string) => void;
  setAction: (id: string | null, options?: { speed?: number }) => boolean;
  getAvailableActions: () => { id: string; label: string; custom: boolean }[];
  setActionPaused: (paused: boolean) => void;
  triggerRegionImpulse: (regionId: string, impulse: number) => boolean;
  getDrawingState: () => { eyes: Record<'L'|'R', EyeDrawingFrame & { drawing: EyeDrawing; open: number }>; layers: { name: string; side: string; drawing: string; alpha: number }[] };
  setVoiceMouth: (value: number | null, form?: number) => void;
  getMouthState: () => MouthFrame & { visibleDrawings: number };
  setLookTarget: (target: LookTarget | null) => void;
  setTrackingInput: (input: AvatarTrackingInput | null, weight: number) => void;
  setMouthOpen: (value: number) => void;
  setEyeOpen: (value: number | null) => void;
  setIntensity: (value: number) => void;
  setMotionTuning: (value: Partial<Anime25MotionTuning>) => void;
  getMotionTuning: () => Anime25MotionTuning;
  setViewTransform: (offsetX: number, offsetY: number, scale: number) => void;
  setCameraPreset: (preset: CameraPreset, durationSeconds?: number) => void;
  setCameraView: (view: Partial<CameraView>, durationSeconds?: number) => void;
  getViewTransform: () => CameraView;
  setDragMotion: (velocityX: number, velocityY: number, active: boolean) => void;
  resetDragMotion: () => void;
  getDragMotion: () => { x: number; y: number };
  setMotionEnabled: (value: boolean) => void;
  setMotionProfile: (profile: PsdMotionProfile) => void;
  getEyeOpen: () => { left: number; right: number };
  getAverageFps: () => number;
  setLayerFocus: (name: string | null) => void;
  getLayerFocus: () => string | null;
  pickLayersAt: (canvasX: number, canvasY: number) => string[];
  getAnimationState: () => AnimationState;
  setAnimationState: (state: AnimationState) => void;
  dispose: () => void;
}

export interface Anime25MotionTuning {
  idleScale: number;
  idleHeadScale: number;
  breathScale: number;
  hairWindScale: number;
  hairAmplitudeScale: number;
  hairSoftnessScale: number;
  dragScale: number;
}

export const DEFAULT_ANIME25_MOTION_TUNING: Readonly<Anime25MotionTuning> = {
  idleScale: 1,
  idleHeadScale: 1,
  breathScale: 1,
  hairWindScale: 1,
  hairAmplitudeScale: 1,
  hairSoftnessScale: 1,
  dragScale: 1,
};

const DEFAULT_PARAMS: MotionParams = {
  ...DEFAULT_PSD_MOTION_PARAMETERS,
  breath: 0,
  breathHead: 0,
};

const IDLE_SWAY_SCALE = 2.8;
const BREATH_SCALE = 3.2;
const HAIR_WIND_SCALE = 3.0;
const HAIR_PHYSICS_SCALE = 1.8;

const VERTEX_SHADER =
  'attribute vec2 aPos; attribute vec2 aUV; attribute float aInk; attribute float aShade; varying float vShade; varying float vInk; uniform vec2 uRes; uniform vec2 uViewOffset; uniform float uViewScale; varying vec2 vUV;' +
  'void main(){ vUV=aUV; vInk=aInk; vShade=aShade; vec2 p=(aPos-uRes*0.5)*uViewScale+uRes*0.5+uViewOffset; vec2 c=p/uRes*2.0-1.0; gl_Position=vec4(c.x,-c.y,0.0,1.0); }';

const FRAGMENT_SHADER =
  'precision mediump float; varying vec2 vUV; varying float vInk; varying float vShade; uniform sampler2D uTex; uniform float uCut; uniform float uAlpha; uniform vec4 uMouthShade; uniform vec2 uResolveTexel; uniform sampler2D uEyeMask; uniform float uUseEyeMask; uniform vec2 uEyeMaskTexel; uniform vec2 uMaskResolution; uniform vec4 uLashTrim;' +
  'void main(){ vec4 c=texture2D(uTex,vUV); if(uResolveTexel.x>0.0){c=vec4(0.0);for(int y=-1;y<=1;y++){for(int x=-1;x<=1;x++){c+=texture2D(uTex,vUV+vec2(float(x),float(y))*uResolveTexel);}}c/=9.0;} if(c.a*uAlpha*vInk<uCut) discard; float cavity=smoothstep(0.35,0.7,c.r/max(c.a,0.001)); float pale=smoothstep(0.68,0.75,min(c.r,min(c.g,c.b))/max(c.a,0.001)); c.rgb=mix(c.rgb,uMouthShade.rgb*(1.0-0.18*cavity)*c.a,uMouthShade.a*(1.0-pale)); if(uUseEyeMask>0.5){float coverage=0.0;for(int my=-1;my<=1;my++){for(int mx=-1;mx<=1;mx++){coverage+=texture2D(uEyeMask,gl_FragCoord.xy/uMaskResolution+vec2(float(mx),float(my))*uEyeMaskTexel).a;}}c*=coverage/9.0;} if(uLashTrim.x>0.0){float outer=(vUV.x-uLashTrim.y)/uLashTrim.z*uLashTrim.w;c*=1.0-smoothstep(0.45,0.75,outer)*uLashTrim.x*(1.0-smoothstep(0.0,1.0,vShade));}else{c.rgb*=1.0-vShade;} gl_FragColor=c*(uAlpha*vInk); }';

// Extend only the extended shader. The original shader source stays identical.
const MOOD_FRAGMENT_SHADER = FRAGMENT_SHADER.replace('void main(){', `
  uniform vec4 uMoodEffect;
  uniform vec2 uMoodFaceY;
  vec4 applyMood(vec4 ink) {
    if (uMoodEffect.y > 0.001) {
      vec3 rgb = ink.rgb / max(ink.a, 0.001);
      float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
      float specular = smoothstep(0.68, 0.92, luma);
      vec3 subdued = mix(rgb, vec3(luma), 0.2 * uMoodEffect.y) * (1.0 - 0.28 * uMoodEffect.y);
      ink.rgb = mix(subdued, vec3(0.16, 0.12, 0.20), specular * uMoodEffect.y * 0.78) * ink.a;
    }
    if (uMoodEffect.x > 0.001) {
      float faceY = (uMoodEffect.z + vUV.y * uMoodEffect.w - uMoodFaceY.x) / uMoodFaceY.y;
      float shade = 0.62 * uMoodEffect.x * (1.0 - smoothstep(0.36, 0.72, faceY));
      // Do not brighten the dark ink along eyelashes and brows.
      vec3 tint = min(ink.rgb, vec3(0.14, 0.11, 0.22) * ink.a);
      ink.rgb = mix(ink.rgb, tint, shade);
    }
    return ink;
  }
  void main(){`).replace('gl_FragColor=c*(uAlpha*vInk);', 'gl_FragColor=applyMood(c)*(uAlpha*vInk);');

const moodFaceLayers = new Set(['face', 'eyewhite', 'irides', 'eyelash', 'eyebrow',
  'eye_close', 'eye_smile', 'blush', 'tears', 'sweat', ...drawnEyeDefinitions.map(def => def.part)]);

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function smooth(value: number): number {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function softenIdleGain(gain: number, previousMaximum: number, extraTravel: number): number {
  if (gain <= previousMaximum) return gain;
  return previousMaximum + extraTravel * Math.tanh((gain - previousMaximum) / extraTravel);
}

function scalePose(value: number, strength: number): number {
  return strength <= 1 ? value * strength : value + (strength - 1) * value * (1 - Math.abs(value));
}

export function composePsdMotionMouthOpen(
  baseline: number,
  ttsInput: number,
): number {
  return Math.max(clamp(baseline, 0, 1), clamp(ttsInput, 0, 1));
}

export function resolveBasePsdMotionParameters(
  profile: PsdMotionProfile,
  ttsInput: number,
  motionEnabled: boolean,
): PsdMotionParameters {
  if (!motionEnabled) {
    const values = { ...DEFAULT_PSD_MOTION_PARAMETERS, weightShift: profile.parameters.weightShift };
    for (const name of expressionParameterNames) {
      const key = name as keyof PsdMotionParameters;
      values[key] = profile.parameters[key];
    }
    return values;
  }
  return {
    ...profile.parameters,
    mouthOpen: composePsdMotionMouthOpen(
      profile.parameters.mouthOpen,
      ttsInput,
    ),
  };
}

function compileShader(
  gl: WebGLRenderingContext,
  program: WebGLProgram,
  type: number,
  source: string,
): void {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create WebGL shader.');
  try {
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) || 'WebGL shader error.');
    }
    gl.attachShader(program, shader);
  } finally {
    // Attached shaders remain available to the linker until the program is deleted.
    gl.deleteShader(shader);
  }
}

function createProgram(gl: WebGLRenderingContext, extended: boolean): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error('Failed to create WebGL program.');
  try {
    compileShader(gl, program, gl.VERTEX_SHADER, VERTEX_SHADER);
    compileShader(gl, program, gl.FRAGMENT_SHADER, extended ? MOOD_FRAGMENT_SHADER : FRAGMENT_SHADER);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'WebGL link error.');
    }
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }
}

function createBuffer(gl: WebGLRenderingContext): WebGLBuffer {
  const buffer = gl.createBuffer();
  if (!buffer) throw new Error('Failed to create WebGL buffer.');
  return buffer;
}

function createTexture(
  gl: WebGLRenderingContext,
  imageData: ImageData,
): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) throw new Error('Failed to create WebGL texture.');
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    imageData,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

function getAttribLocation(
  gl: WebGLRenderingContext,
  program: WebGLProgram,
  name: string,
): number {
  const location = gl.getAttribLocation(program, name);
  if (location < 0) throw new Error(`Missing WebGL attribute: ${name}`);
  return location;
}

function getUniformLocation(
  gl: WebGLRenderingContext,
  program: WebGLProgram,
  name: string,
): WebGLUniformLocation {
  const location = gl.getUniformLocation(program, name);
  if (!location) throw new Error(`Missing WebGL uniform: ${name}`);
  return location;
}

function hasRenderableGeometry(layer: Anime25RigLayer): layer is RenderLayer {
  return (
    typeof layer.x === 'number' &&
    typeof layer.y === 'number' &&
    typeof layer.w === 'number' &&
    typeof layer.h === 'number' &&
    typeof layer.z === 'number' &&
    typeof layer.depth === 'number' &&
    Boolean(layer.img)
  );
}

function baseRigName(name: string): string {
  return name.replace(/_(l|r)$/i, '').replace(/_\d+$/, '');
}

function getAnchors(rig: Anime25RigResult): RigAnchors {
  return rig.anchors as unknown as RigAnchors;
}

function fadeAlpha(
  layer: RenderLayer,
  params: MotionParams,
  hasEyeClose: Record<'L' | 'R', boolean>,
  hasEyeSmile: Record<'L' | 'R', boolean>,
  mouthDrawing: string,
  hasEyeAngry: Record<'L' | 'R', boolean>,
  eyeDrawings: Record<'L' | 'R', EyeDrawing>,
  eyeFrames: Record<'L'|'R', EyeDrawingFrame>,
): number {
  if (layer.side === 'L' || layer.side === 'R') {
    const drawing = eyeDrawings[layer.side];
    const sideParams = eyeSlotParameters(params, layer.side, drawing, eyeFrames[layer.side]);
    const eyeOpen = layer.side === 'L' ? sideParams.eyeOpenL : sideParams.eyeOpenR;
    const wink = hasEyeSmile[layer.side] ? 0 : layer.side === 'L' ? sideParams.eyeWinkL : sideParams.eyeWinkR;
    const blink = hasEyeClose[layer.side]
      ? drawnBlinkOpacity(Math.min(eyeOpen, 1 - wink))
      : { open: 1, closed: 0 };
    const alpha = eyeDrawingAlpha(layer.fade, layer.bn, drawing,
      blink,
      baseFadeAlpha(layer, sideParams, hasEyeClose, hasEyeSmile, mouthDrawing, hasEyeAngry));
    return alpha;
  }
  return baseFadeAlpha(layer, params, hasEyeClose, hasEyeSmile, mouthDrawing, hasEyeAngry);
}

function baseFadeAlpha(
  layer: RenderLayer, params: MotionParams,
  hasEyeClose: Record<'L' | 'R', boolean>, hasEyeSmile: Record<'L' | 'R', boolean>,
  mouthDrawing: string, hasEyeAngry: Record<'L' | 'R', boolean>,
): number {
  // The second arm pose is an alternative drawing, hidden in the PSD. It must
  // never be drawn together with the hanging arms.
  if (layer.arm) return layer.arm.visible ? 1 : 0;
  if (isFrontArmLayer(layer.bn)) return 0;
  const requestedWink = layer.side === 'L' ? params.eyeWinkL : params.eyeWinkR;
    const hasSmile = Boolean(layer.side && hasEyeSmile[layer.side as 'L'|'R']);
    const wink = hasSmile ? 0 : requestedWink;
  const expression = resolveEyeExpression(Math.min(layer.side === 'L' ? params.eyeOpenL : params.eyeOpenR, 1 - wink),
    Math.max(smileForSide(params, layer.side), hasSmile ? requestedWink : 0), hasSmile);
  const originalAlpha = 1 - expression.smileAlpha;
  if (!layer.fade) return 1;
  if (layer.fade === 'eyeSmile') return expression.smileAlpha;
  if (layer.fade === 'blush') return params.blush;
  if (layer.fade === 'tears' || layer.fade === 'sweat' || layer.fade === 'angerMark') return params[layer.fade];
  if (layer.fade === 'eyeOpen') {
    const value = expression.eyeOpen;
    const hasClosedDrawing = Boolean(layer.side && hasEyeClose[layer.side as 'L' | 'R']);
    if(layer.bn==='eyewhite' && layer.side && !hasEyeSmile[layer.side as 'L'|'R'] && params.eyeNarrow>0) {
      const aperture=value*(1-params.eyeNarrow*.8);
      const closureFade = hasClosedDrawing ? 1 : smooth((value - (0.1 + params.eyeEase * 0.45)) / 0.15);
      return originalAlpha * smooth((aperture - 0.16) / 0.12) * closureFade;
    }
    if (hasClosedDrawing) return originalAlpha;
    if (expression.smileProgress > 0 && layer.bn === 'eyelash') return originalAlpha;
    if (
      (layer.side === 'L' || layer.side === 'R') &&
      !hasEyeClose[layer.side] &&
      layer.bn === 'eyelash'
    ) {
      return originalAlpha;
    }
    return originalAlpha * smooth((value - (0.1 + params.eyeEase * 0.45)) / 0.15);
  }
  if (layer.fade === 'eyeClose') return 0;
  if (layer.bn.startsWith('mouth_')) return layer.bn === mouthDrawing ? 1 : 0;
  return 1;
}

function createRenderLayer(
  gl: WebGLRenderingContext,
  rigLayer: Anime25RigLayer,
  canvasWidth: number,
  canvasHeight: number,
  anchors: RigAnchors,
  motion: ExtendedAvatarMotion | null,
  pendants?: Pendant[],
  sharedTexture?: WebGLTexture,
): RenderLayer | null {
  if (!hasRenderableGeometry(rigLayer)) return null;

  const layer = { ...rigLayer } as RenderLayer;
  layer.group = layer.group || 'body';
  layer.bn = baseRigName(layer.name);
  layer.detailPart = motion ? detailPart(layer.bn) : 'other';

  // Arms bend near the shoulder, so they need a finer grid than other cloth.
  const cell = (layer.phys ? 30 : isArmLayer(layer.bn) ? 22 : 42) * Math.max(0.6, canvasWidth / 768);
  const eyeGrid = layer.fade === 'eyeOpen' || layer.fade === 'eyeClose' || layer.fade === 'eyeSmile' || layer.bn === 'eyebrow' || layer.fade === 'tears' ? 40 :
    layer.bn.startsWith('mouth_') ? 40 : 2;
  const minWidth = pendants?.reduce((min, shape) => Math.min(min, shape.right - shape.left), Infinity) ?? Infinity;
  const minHeight = pendants?.reduce((min, shape) => Math.min(min, shape.bottom - shape.top), Infinity) ?? Infinity;
  const authored = motion ? layer.motionRegions : undefined;
  const nx = Math.max(eyeGrid, Math.round(layer.w / cell), Math.min(128, Math.ceil(3 * layer.img.width / minWidth)));
  const ny = Math.max(eyeGrid, Math.round(layer.h / cell), Math.min(128, Math.ceil(18 * layer.img.height / minHeight)));
  const vertexCount = (nx + 1) * (ny + 1);
  const base = new Float32Array(vertexCount * 2);
  const uv = new Float32Array(vertexCount * 2);
  if (pendants) layer.pendantVertices = new Array(vertexCount);
  const lipContour = layer.bn.startsWith('mouth_') ? mouthContour(layer,layer.bn!=='mouth_close') : null;
  let offset = 0;

  for (let j = 0; j <= ny; j += 1) {
    for (let i = 0; i <= nx; i += 1) {
      base[offset] = layer.x + (layer.w * i) / nx;
      base[offset + 1] = layer.y + (layer.h * j) / ny;
      uv[offset] = i / nx;
      uv[offset + 1] = j / ny;
      if (pendants && layer.pendantVertices) {
        const x = i / nx * layer.img.width, y = j / ny * layer.img.height;
        // Include the outer interpolation cell at each edge of the artwork.
        let nearest = Infinity;
        for (const shape of pendants) {
          const dx = Math.max(shape.left - x, x - shape.right, 0) / (layer.img.width / nx);
          const dy = Math.max(shape.top - y, y - shape.bottom, 0) / (layer.img.height / ny);
          if (dx <= 1 && dy <= 1 && dx * dx + dy * dy < nearest) {
            nearest = dx * dx + dy * dy;
            layer.pendantVertices[offset / 2] = shape;
          }
        }
      }
      if (lipContour) {
        const column = (lipContour.top.length-1)*i/nx;
        const lo=Math.floor(column),hi=Math.min(lo+1,lipContour.top.length-1),t=column-lo;
        const top=Math.max(layer.y,lipContour.top[lo]+(lipContour.top[hi]-lipContour.top[lo])*t-1);
        const bottom=Math.min(layer.y+layer.h,lipContour.bottom[lo]+(lipContour.bottom[hi]-lipContour.bottom[lo])*t+1);
        base[offset]=lipContour.left+(lipContour.right-lipContour.left)*i/nx;
        base[offset+1]=top+(bottom-top)*j/ny;
        uv[offset]=(base[offset]-layer.x)/layer.w;
        uv[offset+1]=(base[offset+1]-layer.y)/layer.h;
      }
      offset += 2;
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const typedIndices = new Uint16Array(indices);
  layer.base = base;
  layer.nx = nx;
  layer.ny = ny;
  if (authored?.length) layer.surface = createRegionSurface(authored, base, nx, ny, layer.img, canvasHeight);
  const part = layer.detailPart;
  if (motion && (part === 'shirt' || part === 'skirt' || layer.bn === 'sleeve')) {
    const kind = layer.bn === 'sleeve' ? 'sleeve' : part === 'skirt' ? 'skirt' : 'shirt';
    const field = createGarmentWeightField(kind, layer, anchors, canvasWidth, canvasHeight);
    const freedom = new Float32Array(vertexCount);
    for (let i = 0; i < vertexCount; i++) freedom[i] = field.sample(base[i * 2], base[i * 2 + 1]);
    const faceHeight = anchors.face.y1 - anchors.face.y0;
    // A barely visible waist or cuff has less room to travel than a full garment.
    const reach = Math.min(layer.h * .19, faceHeight * (kind === 'skirt' ? .19 : .105));
    // Longer free panels have room for a second bend. Sleeves retain the
    // existing shoulder-to-cuff response alongside the painted arm.
    const hemFollow = kind === 'sleeve' ? 0 : smooth(layer.h / Math.max(1, faceHeight * .7));
    layer.fabric = { freedom, reach, hemFollow, cellDiagonal: Math.hypot(layer.w / nx, layer.h / ny) };
  }
  if (part !== 'other' && part !== 'hair') {
    // Cache attachment weights in neutral model space so they stay glued to
    // the artwork as the body turns or breathes.
    const weights = new Float32Array(vertexCount * 4);
    const fw = Math.max(1, anchors.face.x1 - anchors.face.x0);
    const fh = Math.max(1, anchors.face.y1 - anchors.face.y0);
    for (let i = 0; i < vertexCount; i++) {
      const x = (base[i * 2] - anchors.neckPivot.cx) / fw;
      const y = (base[i * 2 + 1] - anchors.neckBottom) / fh;
      const length = clamp((base[i * 2 + 1] - layer.y) / Math.max(1, layer.h), 0, 1);
      weights[i * 4] = Math.exp(-((y - .20) ** 2) / .22) * smooth(Math.abs(x) / .55);
      weights[i * 4 + 1] = Math.exp(-((y - .63) ** 2) / .16 - x * x / .75);
      weights[i * 4 + 2] = length;
      weights[i * 4 + 3] = clamp(x, -1, 1);
    }
    layer.secondaryWeights = weights;
  }
  layer.cur = new Float32Array(base);
  layer.inkVisibility = new Float32Array(vertexCount).fill(1);
  layer.lidShade = new Float32Array(vertexCount);
  layer.uv = uv;
  layer.indices = typedIndices;
  layer.nIdx = layer.surface?.indices.length ?? indices.length;

  if (layer.strands?.length) {
    const strands = layer.strands;
    let spacing = 120;
    if (strands.length > 1) {
      const distances = strands
        .slice(1)
        .map((strand, index) => strand.x - strands[index].x)
        .sort((a, b) => a - b);
      spacing = distances[distances.length >> 1];
    }
    const sigma = spacing * 0.6;
    layer.sw = new Float32Array(vertexCount * strands.length);
    layer.su = new Float32Array(vertexCount);
    if (motion) layer.strandSpan = new Float32Array(vertexCount);
    layer.spr = strands.map((_, index) => ({
      stiff: { x: 0, v: 0, dx: 0 },
      soft: { x: 0, v: 0, dx: 0 },
      ...(motion ? { follower: createHairFollower(), tipFollower: createHairFollower(), liftFollower: createHairFollower() } : {}),
      phase: index * 1.37 + layer.z,
    }));

    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      const x = base[vertex * 2];
      const y = base[vertex * 2 + 1];
      let total = 0;
      for (let strand = 0; strand < strands.length; strand += 1) {
        const strandDistance = (x - strands[strand].x) / sigma;
        const weight = Math.exp(-(strandDistance ** 2));
        layer.sw[vertex * strands.length + strand] = weight;
        total += weight;
      }

      let rootY = 0;
      let tipY = 0;
      if (total > 1e-6) {
        for (let strand = 0; strand < strands.length; strand += 1) {
          const index = vertex * strands.length + strand;
          layer.sw[index] /= total;
          rootY += layer.sw[index] * strands[strand].rootY;
          tipY += layer.sw[index] * strands[strand].tipY;
        }
      } else {
        layer.sw[vertex * strands.length] = 1;
        rootY = strands[0].rootY;
        tipY = strands[0].tipY;
      }
      const span = Math.max(1, tipY - rootY);
      layer.su[vertex] = clamp((y - rootY) / span, 0, 1);
      if (layer.strandSpan) layer.strandSpan[vertex] = span;
    }

    if (layer.bn === 'front hair') {
      const faceWidth = anchors.face.x1 - anchors.face.x0;
      const faceCenterX = anchors.face.cx;
      const feather = 36;
      const leftBoundary = faceCenterX - faceWidth * 0.22;
      const rightBoundary = faceCenterX + faceWidth * 0.22;
      layer.bw = new Float32Array(vertexCount * 3);
      for (let vertex = 0; vertex < vertexCount; vertex += 1) {
        const x = base[vertex * 2];
        const s1 = smooth((x - leftBoundary) / feather + 0.5);
        const s2 = smooth((x - rightBoundary) / feather + 0.5);
        layer.bw[vertex * 3] = 1 - s1;
        layer.bw[vertex * 3 + 1] = s1 * (1 - s2);
        layer.bw[vertex * 3 + 2] = s2;
      }
    }
  }

  layer.vboPos = createBuffer(gl);
  layer.vboUV = createBuffer(gl);
  layer.vboInk = createBuffer(gl);
  layer.vboShade = createBuffer(gl);
  layer.ibo = createBuffer(gl);

  gl.bindBuffer(gl.ARRAY_BUFFER, layer.vboUV);
  gl.bufferData(gl.ARRAY_BUFFER, layer.surface?.uv ?? uv, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, layer.ibo);
  gl.bufferData(
    gl.ELEMENT_ARRAY_BUFFER,
    layer.surface?.indices ?? typedIndices,
    gl.STATIC_DRAW,
  );

  layer.tex = sharedTexture ?? createTexture(
    gl,
    new ImageData(
      new Uint8ClampedArray(layer.img.data),
      layer.img.width,
      layer.img.height,
    ),
  );

  return layer;
}

function prepareExtendedMeshes(layers: RenderLayer[], gl: WebGLRenderingContext, anchors: RigAnchors,
  canvasWidth: number, canvasHeight: number, motion: ExtendedAvatarMotion) {
  const distances = new Map<RenderLayer, ReturnType<typeof distanceToPaint>>();
  const maxCell = layers.reduce((m, l) => Math.max(m, l.fabric?.cellDiagonal ?? 0), 0);
  for (const garment of layers) {
    if (!garment.fabric) continue;
    const { freedom, cellDiagonal } = garment.fabric;
    for (const neighbor of layers) {
      const touchesShirt = garment.bn === 'topwear' &&
        (neighbor.bn === 'handwear' || neighbor.bn === 'bottomwear' || neighbor.bn === 'skirt');
      const touchesWaist = garment.detailPart === 'skirt' && neighbor.bn === 'topwear';
      const touchesWrist = garment.bn === 'sleeve' && neighbor.bn === 'handwear';
      const separateArm = garment.bn === 'topwear' ? neighbor.arm?.support : undefined;
      if (!touchesShirt && !touchesWaist && !touchesWrist && !separateArm) continue;
      const armJoint = touchesShirt && neighbor.bn === 'handwear'
        ? garment.armJoint ??= { clearance: new Float32Array(freedom.length).fill(1), depth: neighbor.depth }
        : undefined;
      const splitArmJoint = separateArm
        ? garment.splitArmJoint ??= { clearance: new Float32Array(freedom.length).fill(1), depth: neighbor.depth }
        : undefined;
      let distance = distances.get(neighbor);
      if (!distance) {
        distance = distanceToPaint(neighbor, 2 * maxCell);
        distances.set(neighbor, distance);
      }
      for (let i = 0; i < freedom.length; i++) {
        const x = garment.base[2 * i], y = garment.base[2 * i + 1];
        if (touchesWaist && y > garment.y + garment.h * .60) continue;
        if (separateArm && y > separateArm.pivotY + separateArm.length * .24 + cellDiagonal) continue;
        // Pin all corners of a cell crossing this joint, including transparent
        // corners that still interpolate painted fragments of the same triangle.
        const clearance = smooth((distance(x, y) - cellDiagonal) / Math.max(1, cellDiagonal * .65));
        if (armJoint) armJoint.clearance[i] = Math.min(armJoint.clearance[i], clearance);
        if (splitArmJoint) {
          splitArmJoint.clearance[i] = Math.min(splitArmJoint.clearance[i], clearance);
          continue;
        }
        // A loose cuff can slide a little over the wrist inside it.
        freedom[i] *= touchesWrist ? .62 + .38 * clearance : clearance;
      }
    }
  }
  const headwearMeshes: { index: number; original: RenderLayer; articulated: RenderLayer }[] = [];
  for (const [index, original] of layers.entries()) {
    if (original.bn !== 'headwear' || original.surface) continue;
    const facePixels = (anchors.face.y1 - anchors.face.y0) * original.img.height / original.h;
    const pendants = findHangingHeadwear(original.img, facePixels);
    if (!pendants.length) continue;
    const articulated = createRenderLayer(gl, original, canvasWidth, canvasHeight, anchors, motion, pendants, original.tex);
    if (articulated) headwearMeshes.push({ index, original, articulated });
  }
  return headwearMeshes;
}

export function createOriginalAnime25RigAvatar(canvas: HTMLCanvasElement, rig: Anime25RigResult): Anime25RigAvatar {
  return createRenderer(canvas, rig, null);
}

export function createAnime25RigAvatar(canvas: HTMLCanvasElement, rig: Anime25RigResult): Anime25RigAvatar {
  return createRenderer(canvas, rig, new ExtendedAvatarMotion());
}

function createRenderer(
  canvas: HTMLCanvasElement,
  rig: Anime25RigResult,
  motion: ExtendedAvatarMotion | null,
): Anime25RigAvatar {
  const context = canvas.getContext('webgl', {
    alpha: true,
    stencil: true,
    antialias: true,
    premultipliedAlpha: true,
  });
  if (!context) throw new Error('WebGL is not available.');
  const gl: WebGLRenderingContext = context;

  const program = createProgram(gl, motion !== null);
  gl.useProgram(program);
  const locPos = getAttribLocation(gl, program, 'aPos');
  const locUV = getAttribLocation(gl, program, 'aUV');
  const locInk = getAttribLocation(gl, program, 'aInk');
  const locShade = getAttribLocation(gl, program, 'aShade');
  const locRes = getUniformLocation(gl, program, 'uRes');
  const locViewOffset = getUniformLocation(gl, program, 'uViewOffset');
  const locViewScale = getUniformLocation(gl, program, 'uViewScale');
  const locCut = getUniformLocation(gl, program, 'uCut');
  const locAlpha = getUniformLocation(gl, program, 'uAlpha');
  const locMouthShade = getUniformLocation(gl, program, 'uMouthShade');
  const locResolveTexel = getUniformLocation(gl, program, 'uResolveTexel');
  const locUseEyeMask=getUniformLocation(gl,program,'uUseEyeMask');
  const locLashTrim=getUniformLocation(gl,program,'uLashTrim');
  const locEyeMaskTexel=getUniformLocation(gl,program,'uEyeMaskTexel');
  const locMaskResolution=getUniformLocation(gl,program,'uMaskResolution');
  gl.uniform1i(getUniformLocation(gl,program,'uEyeMask'),1);
  gl.uniform2f(locMaskResolution,rig.canvas.w,rig.canvas.h);

  gl.enableVertexAttribArray(locPos);
  gl.enableVertexAttribArray(locUV);
  gl.enableVertexAttribArray(locInk);
  gl.enableVertexAttribArray(locShade);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

  const anchors = getAnchors(rig);
  const canvasWidth = rig.canvas.w;
  const canvasHeight = rig.canvas.h;
  const locMood = motion ? getUniformLocation(gl, program, 'uMoodEffect') : null;
  if (motion) {
    gl.uniform2f(getUniformLocation(gl, program, 'uMoodFaceY'), anchors.face.y0, Math.max(1, anchors.face.y1 - anchors.face.y0));
  }
  const faceScale = anchors.faceScale;
  const neckPivot = anchors.neckPivot;
  const bodyPivot = anchors.bodyPivot;
  const faceCenter = { x: anchors.face.cx, y: anchors.face.cy };
  const chest = {
    cx: neckPivot.cx,
    cy: anchors.neckBottom + (anchors.face.y1 - anchors.face.y0) * 0.6,
    rx: (anchors.face.x1 - anchors.face.x0) * 0.6,
    ry: (anchors.face.y1 - anchors.face.y0) * 0.45,
  };
  const layers = rig.layers
    .map((layer) => createRenderLayer(gl, layer, canvasWidth, canvasHeight, anchors, motion))
    .filter((layer): layer is RenderLayer => Boolean(layer));
  const faceDepth = layers.find(layer => layer.bn === 'face')?.depth ?? 1;
  const regionIds = motion ? new Set<string>() : undefined;
  let hostLayers: Map<string, RenderLayer> | undefined;
  let regionOptions: MoveRegionsOptions | undefined;
  if (motion) for (const layer of layers) {
    if (!layer.surface) continue;
    regionOptions ??= { activeExpression: 'neutral' };
    for (const binding of layer.surface.regions) {
      const { id } = binding.region;
      if (id !== undefined) regionIds!.add(id);
      const followLayer = binding.attachment?.followLayer;
      if (followLayer === undefined || hostLayers?.has(followLayer)) continue;
      const host = layers.find(candidate => candidate.name === followLayer);
      if (host) (hostLayers ??= new Map()).set(followLayer, host);
    }
  }
  const regionImpulses = regionIds?.size ? new Map<string, number>() : undefined;
  if (regionOptions) {
    regionOptions.impulses = regionImpulses;
    regionOptions.hostMeshes = hostLayers;
  }
  for (const layer of layers) {
    const front = isFrontArmLayer(layer.bn);
    if (!front && !isArmLayer(layer.bn)) continue;
    const support = locateArm(layer, neckPivot.cx);
    if (!support) continue;
    const bend = new Float32Array(layer.base.length / 2);
    for (let i = 0; i < bend.length; i += 1) bend[i] = armBend(support, layer.base[2 * i], layer.base[2 * i + 1]);
    // The front pose is drawn as it should rest; only the hanging arms turn in.
    if (front) support.rest = 0;
    layer.arm = { support, bend, spring: { angle: 0, velocity: 0 }, front, visible: !front };
  }
  // The hands-in-front drawing replaces both hanging arms. Switching only
  // while the arms are moving hides the cut; the two drawings are never
  // shown together or blended.
  const hasFrontArms = layers.some(layer => layer.arm?.front) && layers.some(layer => layer.arm && !layer.arm.front);
  const armPose = { front: false, leaving: false, started: 0 };
  // Degrees the hands are lifted away from the body this frame, before the
  // arm springs add their lag.
  let armRaise = 0;
  let idle = createIdleChoreography();
  const idleValues = { ax: 0, ay: 0, az: 0, bd: 0, ex: 0, ey: 0, arm: 0, front: 0 };
  const armPoint = new Float32Array(2);
  const measuredBody = motion ? measureBody(layers, anchors) : null;
  // With neither joint covered by paint, even a small change of pivot can
  // expose the background. Keep the existing pose and followers for this rig.
  const bodyGeometry = measuredBody?.jaw || measuredBody?.collar ? measuredBody : null;
  const idleCollarY = bodyGeometry?.collar?.y ?? anchors.neckBottom;
  const idleCollarReach = Math.max(1, (anchors.face.y1 - anchors.face.y0) * .65);
  let groundedIdle = false;
  let bodyPose = bodyGeometry ? solveBodyPose(bodyGeometry, 0, 0, 0) : null;
  const jointPoint = new Float32Array(2);
  const weightSupport = motion ? locateWeightShift(layers, anchors, canvasWidth, canvasHeight) : null;
  const headwearMeshes = motion ? prepareExtendedMeshes(layers, gl, anchors, canvasWidth, canvasHeight, motion) : [];
  const extensions = motion ? rig.rigExtensions : undefined;
  const customActions = extensions?.actions ?? [];
  const customActionIds = new Set(customActions.map(action => action.id));
  const hasCustomAction = (id: string) => customActionIds.has(id);
  const availableActions = motion ? [...builtinActions, ...customActions
    .filter(action => !builtinActions.some(item => item.id === action.id))
    .map(({ id, label }) => ({ id, label, custom: true }))] : [];
  const articulated = extensions ? createArticulatedRig(extensions) : undefined;
  if (articulated) for (const layer of [...layers, ...headwearMeshes.map(mesh => mesh.articulated)]) {
    articulated.prepareLayer(layer.name, (layer.surface ?? layer).base);
  }
  const groundX = bodyPivot.cx;
  const groundY = weightSupport?.floorY ?? (motion ? Math.min(canvasHeight, Math.max(anchors.neckBottom, ...layers
    .filter(layer => layer.group === 'body' && !layer.arm)
    .map(layer => layer.y + layer.h))) : canvasHeight);
  const actionHeight = Math.max(1, groundY - Math.min(anchors.face.y0, ...layers.filter(layer => layer.group === 'head').map(layer => layer.y)));
  const actionJumpLimit = Math.min(actionHeight * .042, (anchors.face.y1 - anchors.face.y0) * .24, canvasHeight * .055);
  const hasRightArm = layers.some(layer => layer.arm && !layer.arm.front && layer.arm.support.outward === 1);
  let actionPaused = false, actionAmount = 0, actionAirborne = 0, actionLiftPx = 0;
  let actionScaleX = 1, actionScaleY = 1, actionOffsetX = 0, actionOffsetY = 0;
  const actionCoordinates = new WeakMap<Float32Array, Float32Array>();
  const shoulderState = { turn: 0, velocity: 0 };
  const shoulderSupport = bodyGeometry?.shoulders;
  function headMounted(layer: RenderLayer) {
    if (layer.detailPart === 'earring') return true;
    return layer.group === 'head' && layer.detailPart !== 'tie' && layer.detailPart !== 'sleeve' && layer.detailPart !== 'skirt';
  }
  if (shoulderSupport) {
    const shirtCell = layers.find(layer => layer.bn === 'topwear')?.fabric?.cellDiagonal ?? 0;
    const sleeves = layers.filter(layer => layer.bn === 'sleeve').map(layer => distanceToPaint(layer, 2 * shirtCell));
    for (const layer of [...layers, ...headwearMeshes.map(mesh => mesh.articulated)]) {
      if (layer.bn === 'handwear' || layer.bn === 'sleeve') continue;
      const head = headMounted(layer);
      const weights = new Float32Array(layer.base.length);
      for (let i = 0; i < weights.length; i += 2) {
        const [dx, dy] = shoulderWeights(shoulderSupport, layer.base[i], layer.base[i + 1], head);
        let free = layer.armJoint?.clearance[i / 2] ?? 1;
        if (layer.bn === 'topwear') for (const distance of sleeves) {
          const gap = distance(layer.base[i], layer.base[i + 1]);
          free = Math.min(free, smooth((gap - shirtCell) / Math.max(1, shirtCell * .65)));
        }
        weights[i] = dx * free;
        weights[i + 1] = dy * free;
      }
      layer.shoulderWeights = weights;
    }
  }
  const mounts: MotionMount[] = [];
  function addMount(layer: RenderLayer, point: { x: number; y: number }, pendant?: Pendant) {
    const mount = { ...point, layer, pendant, state: createDetailState(),
      secondary: { cloth: 0, hem: 0, ornament: 0, chest: 0 }, sin: 0, cosDelta: 0, shoulderX: 0, shoulderY: 0 };
    // Sample the same painted triangle as the shirt, including the arm mask.
    // Pendant roots can change height, but their head translation is rigid.
    if (layer.shoulderWeights) {
      const stride = layer.indices[2], rows = layer.base.length / (2 * stride);
      const u = clamp((point.x - layer.x) / layer.w, 0, 1) * (stride - 1);
      const v = clamp((point.y - layer.y) / layer.h, 0, 1) * (rows - 1);
      const col = Math.min(Math.floor(u), stride - 2), row = Math.min(Math.floor(v), rows - 2);
      const a = row * stride + col, fx = u - col, fy = v - row;
      const weights = layer.shoulderWeights;
      const sample = (axis: number) => {
        const b = weights[2 * (a + 1) + axis], c = weights[2 * (a + stride) + axis];
        return fx + fy <= 1 ? (1 - fx - fy) * weights[2 * a + axis] + fx * b + fy * c
          : (fx + fy - 1) * weights[2 * (a + stride + 1) + axis] + (1 - fy) * b + (1 - fx) * c;
      };
      mount.shoulderX = sample(0);
      mount.shoulderY = sample(1);
    }
    mounts.push(mount);
    return mount;
  }
  if (bodyGeometry) {
    for (const layer of layers) {
      const part = layer.detailPart;
      if (!layer.fabric && part !== 'earring' && part !== 'tie') continue;
      const centerX = layer.x + layer.w / 2;
      const x = part === 'sleeve' ? bodyGeometry.pivotX + Math.sign(centerX - bodyGeometry.pivotX) * bodyGeometry.width * .47
        : part === 'shirt' ? bodyGeometry.pivotX : centerX;
      const y = part === 'shirt' || part === 'sleeve' ? bodyGeometry.pivotY : layer.y;
      const root = nearestMount(layer, x, y);
      if (root) layer.mount = addMount(layer, root);
    }
    for (const { articulated } of headwearMeshes) {
      articulated.pendantMounts = new Map();
      for (const pendant of new Set(articulated.pendantVertices)) {
        if (!pendant) continue;
        const x = articulated.x + pendant.pivotX * articulated.w / articulated.img.width;
        articulated.pendantMounts.set(pendant, addMount(articulated, { x, y: 0 }, pendant));
      }
    }
  }
  const mouthContours: Record<string, MouthContour> = {};
  for (const layer of layers) if (layer.bn.startsWith('mouth_')) {
    const contour = mouthContour(layer,true,layer.bn==='mouth_close' || layer.bn==='mouth_smile_close');
    if (contour) mouthContours[layer.bn] = contour;
  }
  const closedMouth = layers.find(layer=>layer.bn==='mouth_close');
  const mouthInk=[0,0,0];let inkWeight=0;
  if(closedMouth)for(let i=0;i<closedMouth.img.data.length;i+=4) {
    const data=closedMouth.img.data,a=data[i+3];
    if(a<128 || Math.min(data[i],data[i+1],data[i+2])>=160)continue;
    inkWeight+=a;for(let c=0;c<3;c++)mouthInk[c]+=data[i+c]*a;
  }
  for(let c=0;c<3;c++)mouthInk[c]=inkWeight?mouthInk[c]/inkWeight/255:[.3,.18,.12][c];
  const mouthController = createMouthController(mouthContours, Boolean(motion));
  let mouthFrame = mouthController.resolve(DEFAULT_PSD_MOTION_PARAMETERS);
  // Area-sample only the mouth. Narrow lips must retain fractional edge
  // coverage rather than aliasing a tall mouth texture into a jagged line.
  const sampleScale=Math.min(3,Math.floor(gl.getParameter(gl.MAX_TEXTURE_SIZE)/Math.max(canvasWidth,canvasHeight)));
  const mouthTexture=sampleScale>=2&&Object.keys(mouthContours).length?gl.createTexture():null;
  const mouthFramebuffer=mouthTexture?gl.createFramebuffer():null;
  const mouthQuad=mouthFramebuffer?[createBuffer(gl),createBuffer(gl),createBuffer(gl)]:[];
  if(mouthTexture&&mouthFramebuffer) {
    gl.bindTexture(gl.TEXTURE_2D,mouthTexture);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,canvasWidth*sampleScale,canvasHeight*sampleScale,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER,mouthFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,mouthTexture,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new Error('口を表示する準備ができませんでした。ページを開き直してください。');
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    const values=[new Float32Array([0,0,canvasWidth,0,0,canvasHeight,0,canvasHeight,canvasWidth,0,canvasWidth,canvasHeight]),
      new Float32Array([0,1,1,1,0,0,0,0,1,1,1,0]),new Float32Array(6).fill(1)];
    mouthQuad.forEach((buffer,i)=>{gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,values[i],gl.STATIC_DRAW);});
  }
  const eyeMaskScale=Math.max(1,sampleScale);
  const eyeMaskTexture=gl.createTexture(),eyeMaskFramebuffer=gl.createFramebuffer();
  if(!eyeMaskTexture||!eyeMaskFramebuffer)throw new Error('目を表示する準備ができませんでした。');
  gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,eyeMaskTexture);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,canvasWidth*eyeMaskScale,canvasHeight*eyeMaskScale,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER,eyeMaskFramebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,eyeMaskTexture,0);
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new Error('目の表示を準備できませんでした。ページを開き直してください。');
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.activeTexture(gl.TEXTURE0);
  gl.uniform2f(locEyeMaskTexel,1/(canvasWidth*3),1/(canvasHeight*3));
  const hasEyeSmile = {
    L: layers.some(layer => layer.bn === 'eye_smile' && layer.side === 'L'),
    R: layers.some(layer => layer.bn === 'eye_smile' && layer.side === 'R'),
  };
  const hasEyeClose = {
    L: layers.some((layer) => layer.bn === 'eye_close' && layer.side === 'L'),
    R: layers.some((layer) => layer.bn === 'eye_close' && layer.side === 'R'),
  };
  const eyeFeatures = Object.fromEntries(drawnEyeDefinitions.map(def=>[def.drawing,{}])) as Record<DrawnEye,Partial<Record<'L'|'R',DrawnEyeFeatures>>>;
  for (const def of drawnEyeDefinitions) for (const layer of layers) if(layer.bn===def.part && (layer.side==='L'||layer.side==='R')) {
    const anchor=layer.side==='L'?anchors.eyeL:anchors.eyeR;
    if(anchor)eyeFeatures[def.drawing][layer.side]=drawnEyeFeatures(layer,anchor);
  }
  const hasEyeAngry = {L:!!eyeFeatures.angry.L,R:!!eyeFeatures.angry.R};
  const drawnShape = (params:Partial<MotionParams>,side:'L'|'R') => Object.fromEntries(drawnEyeDefinitions.map(def=>[def.drawing,eyeFeatures[def.drawing][side]?params[def.parameter]??0:0]));
  const eyeSlots = { L: createEyeDrawingSlot(), R: createEyeDrawingSlot() };
  const eyeDrawings: Record<'L'|'R', EyeDrawing> = { L: 'neutral', R: 'neutral' };
  const eyeFrames = {L:eyeSlots.L.getFrame(),R:eyeSlots.R.getFrame()};

  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  let renderWidth = canvasWidth;
  let renderHeight = canvasHeight;

  function syncRenderViewport() {
    let nextWidth = canvasWidth;
    let nextHeight = canvasHeight;
    if (motion && !captureFaceInspection) {
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      if (cssW > 1 && cssH > 1) {
        const cssAspect = cssW / cssH;
        const baseAspect = canvasWidth / canvasHeight;
        if (cssAspect > baseAspect * 1.01) {
          nextWidth = Math.round(clamp(canvasHeight * cssAspect, canvasWidth, canvasHeight * 2.2));
        } else if (cssAspect < baseAspect * 0.99) {
          nextHeight = Math.round(clamp(canvasWidth / cssAspect, canvasHeight, canvasWidth * 2.2));
        }
      }
    }
    if (nextWidth !== renderWidth || nextHeight !== renderHeight) {
      renderWidth = nextWidth;
      renderHeight = nextHeight;
      if (canvas.width !== renderWidth) canvas.width = renderWidth;
      if (canvas.height !== renderHeight) canvas.height = renderHeight;
      gl.uniform2f(locMaskResolution, renderWidth, renderHeight);
    }
  }

  let disposed = false;
  // QA-only face pass: copy the already deformed feature draw calls, excluding
  // ALL hair/accessories/clothing. No second deformation or simulation tick.
  let faceInspection: { texture: WebGLTexture; framebuffer: WebGLFramebuffer } | null = null;
  let captureFaceInspection = false;
  const inspectionLayers = new Set(['face', 'eyebrow', 'eyelash', 'eyewhite', 'irides', 'eye_close', 'eye_smile',
    ...drawnEyeDefinitions.map(def => def.part)]);
  let animationFrame = 0;
  let last = performance.now();
  let breezePhase = last / 1000 * (2 * Math.PI / DEFAULT_PSD_MOTION_PARAMETERS.hairPeriodSeconds);
  let hairLimitInput: HairMotionInput | null = null;
  let manualHairInput: HairMotionInput | null = null;
  let blinkT = -1;
  let organicBlink = false;
  let nextBlink = last + 1800;
  const actingBlink = motion ? { pending: 0, fast: false, readyAt: 0 } : undefined;
  let actingLift = 0;
  let headRollGain = .07;
  let torsoRollGain = .028;
  let hairReach = 1;
  let livelyBlend = 0;
  let nextRandom = 0;
  let intensity = 1;
  let motionTuning: Anime25MotionTuning = {
    ...DEFAULT_ANIME25_MOTION_TUNING,
  };
  let motionEnabled = true;
  let mouthInput = 0;
  let eyeOpenOverride: number | null = null;
  let trackingInput: Partial<TrackingInput> | null = null;
  let trackingWeight = 0;
  let explicitBody = false;
  let voiceMouth: number | null = null;
  let voiceForm: number | null = null;
  let speechWidth = 0;
  let vowelArticulation = neutralSpeechArticulation;
  let viewOffsetX = 0;
  let viewOffsetY = 0;
  let viewScale = 1;
  let camera = motion ? createCameraState() : undefined;
  function applyCamera({ offsetX, offsetY, scale }: CameraView) {
    viewOffsetX = offsetX;
    viewOffsetY = offsetY;
    viewScale = scale;
  }
  function updateCamera(view: Partial<CameraView>, duration: number | undefined) {
    if (!camera) return;
    const { offsetX, offsetY, scale } = view;
    startCameraTransition(camera, {
      offsetX: Number.isFinite(offsetX) ? clamp(offsetX!, -canvasWidth * 2, canvasWidth * 2) : viewOffsetX,
      offsetY: Number.isFinite(offsetY) ? clamp(offsetY!, -canvasHeight * 2, canvasHeight * 2) : viewOffsetY,
      scale: Number.isFinite(scale) ? clamp(scale!, .5, 3) : viewScale,
    }, duration);
    applyCamera(camera.view);
  }
  const dragInertia = { x: 0, y: 0, vx: 0, vy: 0, targetX: 0, targetY: 0, active: false };
  let averageFps = 0;
  let focusedLayer: string | null = null;
  let drawingLayers: { name: string; side: string; drawing: string; alpha: number }[] = [];
  let fpsFrames = 0;
  let fpsStart = last;
  const randomTarget = { ax: 0, ay: 0, az: 0, bd: 0, ex: 0, ey: 0 };
  const profileRuntime = createPsdMotionProfileRuntime();
  const target = { ...DEFAULT_PARAMS };
  const current = { ...DEFAULT_PARAMS };
  const bounce = { x: 0, v: 0, dy: 0 };
  function pointInTriangle(
    px: number,
    py: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
    cx: number,
    cy: number,
  ): [number, number, number] | null {
    const denominator = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(denominator) < 1e-8) return null;
    const a = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / denominator;
    const b = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / denominator;
    const c = 1 - a - b;
    const epsilon = -0.0001;
    return a >= epsilon && b >= epsilon && c >= epsilon ? [a, b, c] : null;
  }

  function layerContainsPoint(layer: RenderLayer, x: number, y: number): boolean {
    const mesh = layer.surface ?? layer;
    const points = actionAmount ? actionCoordinates.get(mesh.cur) ?? mesh.cur : mesh.cur;
    for (let index = 0; index < mesh.indices.length; index += 3) {
      const ia = mesh.indices[index]!;
      const ib = mesh.indices[index + 1]!;
      const ic = mesh.indices[index + 2]!;
      const weights = pointInTriangle(
        x,
        y,
        points[ia * 2]!,
        points[ia * 2 + 1]!,
        points[ib * 2]!,
        points[ib * 2 + 1]!,
        points[ic * 2]!,
        points[ic * 2 + 1]!,
      );
      if (!weights) continue;
      const u =
        mesh.uv[ia * 2]! * weights[0] +
        mesh.uv[ib * 2]! * weights[1] +
        mesh.uv[ic * 2]! * weights[2];
      const v =
        mesh.uv[ia * 2 + 1]! * weights[0] +
        mesh.uv[ib * 2 + 1]! * weights[1] +
        mesh.uv[ic * 2 + 1]! * weights[2];
      const imageX = clamp(Math.round(u * (layer.img.width - 1)), 0, layer.img.width - 1);
      const imageY = clamp(Math.round(v * (layer.img.height - 1)), 0, layer.img.height - 1);
      if (layer.img.data[(imageY * layer.img.width + imageX) * 4 + 3]! >= 24) return true;
    }
    return false;
  }

  let phraseNod = 0;
  const facePoint = [0, 0];
  let sphereYaw = 0, spherePitch = 0, sphereStrength = 0;

  function facialWarpStrength(layer: RenderLayer) {
    if (!sphereStrength) return 0;
    if (layer.bn === 'front hair') return .45 * sphereStrength;
    return faceSphereLayers.has(layer.bn) || layer.bn.startsWith('eyes_') || layer.bn.startsWith('mouth_') ? sphereStrength : 0;
  }

  function jointRelief(layer: RenderLayer) {
    if (layer.detailPart === 'earring') return 1;
    if (layer.group !== 'head') return layer.detailPart === 'neck' ? .25 : 1;
    if (!livelyBlend) return .25;
    if (layer.bn === 'back hair' || layer.bn === 'headwear') return .25 + .32 * livelyBlend;
    if (layer.bn === 'front hair') return .25 + .22 * livelyBlend;
    return .25 + .10 * livelyBlend;
  }

  function jointDepth(layer: RenderLayer) {
    // Bring the face and its painted features onto the same plane as the
    // depth of the surrounding hair increases.
    if (!livelyBlend || layer.group !== 'head' || layer.detailPart === 'hair' ||
        layer.detailPart === 'earring' || layer.bn === 'headwear') return layer.depth;
    return layer.depth + (faceDepth - layer.depth) * livelyBlend;
  }

  function jointWeight(layer: RenderLayer, y: number, detail: number) {
    const weight = layer.group === 'head' ? 1 : layer.group === 'body' ? .16 : 0;
    if (layer.bn === 'neck') {
      if (bodyGeometry?.collar && bodyGeometry.jaw) {
        const span = bodyGeometry.collar.y - bodyGeometry.jaw.y;
        if (span > 1) return .16 + .84 * smooth((bodyGeometry.collar.y - y) / span);
      }
      return .55 * smooth((anchors.neckBottom - y) / Math.max(1, anchors.neckBottom - anchors.neckTop));
    }
    if (layer.detailPart === 'earring') return weight + (1 - weight) * detail;
    const garment = layer.detailPart === 'tie' || layer.bn === 'sleeve' || layer.bn === 'skirt';
    const follow = garment ? weight + (.16 - weight) * detail : weight;
    // The collar shares the head pivot, but this influence ends above the
    // waist. Whole-body lean still comes from the body and weight controls.
    return groundedIdle && layer.group === 'body' ? follow * (1 - smooth((y - idleCollarY) / idleCollarReach)) : follow;
  }

  function deform(layer: RenderLayer, params: MotionParams, elapsed: number) {
    const iris = layer.bn === 'irides' && (layer.side === 'L' || layer.side === 'R') ? motion?.irisFrame?.[layer.side] : undefined;
    const irisStrength = iris && motionEnabled ? params.expressiveMotion * params.detailMotion * Math.min(1, intensity) : 0;
    if (layer.side === 'L' || layer.side === 'R') params = eyeSlotParameters(params, layer.side, eyeDrawings[layer.side], eyeFrames[layer.side]);
    const base = layer.base;
    const output = layer.cur;
    const isHead = layer.group === 'head';
    const relief = jointRelief(layer);
    const angleZ = params.angleZ * headRollGain;
    const cosZ = Math.cos(angleZ);
    const sinZ = Math.sin(angleZ);
    const bodyAngle = params.body * torsoRollGain;
    const cosBody = Math.cos(bodyAngle);
    const sinBody = Math.sin(bodyAngle);
    const eyeAnchor =
      layer.side === 'L'
        ? anchors.eyeL
        : layer.side === 'R'
          ? anchors.eyeR
          : null;
    const requestedWink = layer.side === 'L' ? params.eyeWinkL : params.eyeWinkR;
    const hasSmile = Boolean(layer.side && hasEyeSmile[layer.side as 'L'|'R']);
    const wink = hasSmile ? 0 : requestedWink;
    const expression = resolveEyeExpression(Math.min(layer.side === 'L' ? params.eyeOpenL : params.eyeOpenR, 1 - wink),
      Math.max(smileForSide(params, layer.side), hasSmile ? requestedWink : 0), hasSmile);
    const eyeOpen = expression.eyeOpen;
    const activeDrawing = drawnEyeDefinitions.find(def=>params[def.parameter]>0 && layer.side && eyeFeatures[def.drawing][layer.side as 'L'|'R']);
    const drawnStrength = activeDrawing ? params[activeDrawing.parameter] : 0;
    const drawnFeatures = activeDrawing && layer.side ? eyeFeatures[activeDrawing.drawing][layer.side as 'L'|'R'] : undefined;
    const lowerProgress = Math.max(expression.smileProgress, params.eyeNarrow * 0.8 * (1 - Math.min(1, wink / 0.9)));
    const winkClosure = wink > 0 ? Math.max(Math.min(1, wink / 0.9), 1 - (layer.side === 'L' ? params.eyeOpenL : params.eyeOpenR)) : 0;
    const eyeSide = layer.side === 'L' || layer.side === 'R' ? layer.side : undefined;
    const neutralLash = livelyBlend && motionEnabled && eyeSide && eyeAnchor && layer.bn === 'eyelash' &&
      layer.fade === 'eyeOpen' && eyeDrawings[eyeSide] === 'neutral' && !activeDrawing && !requestedWink &&
      lowerProgress <= .05 && !params.upperLid && !params.eyeWide && !params.lidTilt;
    const lashFlex = neutralLash ? (motion?.irisFrame?.[eyeSide]?.lashFlex ?? 0) *
      (1.4 * faceScale * livelyBlend * params.expressiveMotion * params.detailMotion) : 0;
    const trackingOpen = eyeSide === 'L' ? trackingInput?.eyeOpenL : trackingInput?.eyeOpenR;
    const gazeFollow = livelyBlend && motionEnabled && eyeSide && eyeAnchor
      ? computeGazeLidBrowFollow(params.eyeY, livelyBlend * params.expressiveMotion * params.detailMotion * Math.min(1, intensity), {
        eyeOpen, activeDrawing: Boolean(activeDrawing || eyeDrawings[eyeSide] !== 'neutral' || requestedWink),
        smileProgress: Math.max(lowerProgress, smileForSide(params, eyeSide)), blinking: blinkT >= 0,
        authoredUpperLid: params.upperLid || params.lidTilt, authoredEyeWide: params.eyeWide,
        authoredBrow: params.brow || params.browWorry || params.browAngry || params.browFlat || params.browAngSym ||
          (eyeSide === 'L' ? params.browAngL : params.browAngR),
        trackingHasBrow: trackingWeight > 0 && trackingInput?.brow !== undefined,
        trackingHasEyeOpen: trackingWeight > 0 && trackingOpen !== undefined,
      }) : undefined;
    const useGazeLid = gazeFollow && (layer.bn === 'eyewhite' || layer.bn === 'eyelash');
    const lidParameters = {
      upperLid: useGazeLid && gazeFollow.upperLid ? gazeFollow.upperLid : params.upperLid,
      eyeWide: useGazeLid && gazeFollow.lidLift ? gazeFollow.lidLift : params.eyeWide,
      lidTilt: params.lidTilt, faceCenterX: anchors.face.cx };
    const mouthHalfWidth = (anchors.mouth.x1 - anchors.mouth.x0) / 2;
    const vowelMix = layer.bn.startsWith('mouth_') && vowelArticulation.form ? smooth(mouthFrame.progress / .40) *
      mouthFrame.weights.base * livelyBlend * params.expressiveMotion : 0;
    const vowelWidth = 1 + (vowelArticulation.widthScale - 1) * vowelMix;
    const vowelForm = vowelArticulation.form * vowelMix;
    const sphere = facialWarpStrength(layer);
    const strandCount = layer.strands?.length || 0;
    const detail = motion ? params.detailMotion : 0;
    const secondary = layer.mount?.secondary ?? motion?.secondary;
    const part = layer.detailPart;
    const isFrontHair = layer.bn === 'front hair';
    const hairAmplitude = isFrontHair ? params.fhAmp : params.physAmp;
    const amplitudeScale = motionTuning.hairAmplitudeScale;
    const boost = motion ? Math.max(0, amplitudeScale - 1) ** 2 : 0;
    // At the upper end carry more of the loose hair with the tips. Keep
    // the bangs closer to the eyes and the attachment at the crown fixed.
    const scaledAmplitude = hairAmplitude * (amplitudeScale + boost * (isFrontHair ? .4 : 1.2));
    const fixedRoot = .32 - (isFrontHair ? 0 : .12 * boost);
    const standardTipGain = 3 * scaledAmplitude / (2 + hairAmplitude);
    const livelyTipGain = hairAmplitude * .5 * amplitudeScale;
    const tipGain = livelyBlend ? Math.min(1.55, standardTipGain + (livelyTipGain - standardTipGain) * livelyBlend) : standardTipGain;
    const followMix = part === 'hair' ? detail * params.detailHair : 0;
    const bendTilt = isHead && followMix > 0 ? livelyBlend * (bodyPose?.tilt ?? angleZ) : 0;
    const bendCos = bendTilt ? Math.cos(bendTilt) : 1, bendSin = bendTilt ? Math.sin(bendTilt) : 0;
    const centerX = layer.x + layer.w / 2;
    const centerY = layer.y + layer.h / 2;
    const sharedDepth = jointDepth(layer);
    const pendantAngle = layer.pendantVertices && secondary ? secondary.ornament * detail * params.detailAccessory * .34 : 0;
    const pendantSin = Math.sin(pendantAngle), pendantCosDelta = Math.cos(pendantAngle) - 1;
    const armSupportBlend = Math.max(livelyBlend, actionAmount);
    const splitArmJoint = armSupportBlend ? layer.splitArmJoint : undefined;

    for (let index = 0; index < base.length; index += 2) {
      let x = base[index];
      let y = base[index + 1];
      const vertex = index >> 1;
      if (layer.arm && layer.arm.spring.angle) {
        swingArm(layer.arm.support, layer.arm.bend[vertex], x, y, layer.arm.spring.angle, armPoint);
        x = armPoint[0];
        y = armPoint[1];
      }
      // At the cut edge the shirt and the painted arm share one body motion.
      const legacyFreedom = layer.armJoint?.clearance[vertex] ?? 1;
      const splitFreedom = splitArmJoint ? 1 - armSupportBlend * (1 - splitArmJoint.clearance[vertex]) : 1;
      const shirtFreedom = legacyFreedom * splitFreedom;
      let depth = layer.armJoint
        ? layer.armJoint.depth + legacyFreedom * (sharedDepth - layer.armJoint.depth) : sharedDepth;
      if (splitArmJoint) depth = splitArmJoint.depth + splitFreedom * (depth - splitArmJoint.depth);
      layer.inkVisibility[vertex] = 1;
      layer.lidShade[vertex] = 0;
      if(eyeAnchor && drawnStrength>0 && drawnFeatures && (layer.fade===activeDrawing?.parameter||layer.fade==='eyeOpen'||layer.bn==='eyebrow')) {
        const drawing=layer.fade===activeDrawing?.parameter;
        const brow=layer.bn==='eyebrow'||(drawing&&y<drawnFeatures.browCut);
        const amount=!drawing&&brow&&drawnStrength>=.5?0:drawnStrength;
        const point=morphDrawnEye(x,y,eyeAnchor,drawnFeatures,amount,drawing,brow);
        x=point.x;y=point.y;
        if(drawing&&!brow) {
          y=eyeAnchor.closeY+(y-eyeAnchor.closeY)*eyeOpen;
        }
      }
      if (layer.fade === 'tears') {
        const edge = layer.y + params.tears * layer.h;
        layer.inkVisibility[vertex] = smooth((edge-y)/Math.max(1,layer.h*.08));
        if (eyeAnchor) {
          const lowerY = eyeAnchor.y1+(eyeAnchor.closeY-eyeAnchor.y1)*(1-eyeOpen);
          const attachedY = lowerY+((eyeAnchor.smileY ?? lowerY)-lowerY)*lowerProgress;
          y += (attachedY-eyeAnchor.y1)*Math.max(0,1-(y-layer.y)/layer.h);
        }
      }
      if (layer.fade === 'sweat') y -= (1-params.sweat)*5*faceScale;
      if (layer.fade === 'angerMark') {
        const scale = .75 + .25*smooth(params.angerMark);
        x = centerX+(x-centerX)*scale; y = centerY+(y-centerY)*scale;
      }
      if (layer.fade === 'eyeSmile' && eyeAnchor) {
        layer.inkVisibility[vertex] = smileInkVisibility(x, y, eyeAnchor, expression.smileRestore);
      }
      if (layer.bn === 'eyelash' && eyeAnchor && Math.max(lowerProgress, winkClosure) > 0) {
        // Remove the lower-lash fringe before it collapses into isolated dots.
        // This clips one drawing; it never blends two different eye drawings.
        const upper = upperLidY(eyeAnchor.upperLid, x, eyeAnchor.y0);
        const band = (eyeAnchor.y1 - eyeAnchor.y0) * 0.12;
        const lowerInk = smooth((y - upper - band) / Math.max(1, band));
        layer.inkVisibility[vertex] = 1 - lowerInk * smooth((Math.max(lowerProgress, winkClosure) - 0.45) / 0.4);
      }

      const isEyePart =
        Boolean(eyeAnchor) &&
        (layer.fade === 'eyeOpen' ||
          layer.fade === 'eyeClose' ||
          layer.fade === 'eyeSmile' ||
          layer.bn === 'eyebrow');

      if (eyeAnchor && isEyePart) {
        const scale = layer.side === 'L' ? params.eyeScaleL : params.eyeScaleR;
        if (scale !== 1) {
          const cx = (eyeAnchor.x0 + eyeAnchor.x1) / 2;
          const cy = (eyeAnchor.y0 + eyeAnchor.y1) / 2;
          x = cx + (x - cx) * scale;
          y = cy + (y - cy) * scale;
        }
      }

      if (layer.bn.startsWith('mouth_')) {
        const shaped = mouthController.warp(x,y,layer.bn,mouthFrame);
        x=shaped.x; y=shaped.y; layer.inkVisibility[vertex]=shaped.visibility;
        const width = speechWidth * mouthFrame.progress;
        x = anchors.mouth.cx + (x - anchors.mouth.cx) * (1 - width * (width > 0 ? .32 : .16));
        if (vowelWidth !== 1) x = anchors.mouth.cx + (x - anchors.mouth.cx) * vowelWidth;
        if (params.mouthScale !== 1) {
          x = anchors.mouth.cx + (x - anchors.mouth.cx) * params.mouthScale;
          y = anchors.mouth.cy + (y - anchors.mouth.cy) * params.mouthScale;
        }
      }

      if (layer.fade === 'eyeOpen' && eyeAnchor) {
        const fallbackNarrow=!hasSmile && lowerProgress>0 && winkClosure===0;
        const shaped = shapeUpperLid(x, y, eyeAnchor, lidParameters,
          layer.bn === 'eyelash', layer.bn === 'irides', lowerProgress);
        x = shaped.x; y = shaped.y;
        if(layer.bn==='eyelash' && params.lidTilt>0.0001 && params.upperLid>0.0001) {
          const lid=upperLidShape(x,eyeAnchor,lidParameters,lowerProgress);
          layer.lidShade[vertex]=(y-lid.target-lid.height*.035)/Math.max(1,lid.height*.02);
        }

        if (layer.bn === 'irides') {
          x = eyeAnchor.icx + (x - eyeAnchor.icx) * params.irisScale;
          y = eyeAnchor.icy + (y - eyeAnchor.icy) * params.irisScale;
          if (iris && irisStrength) {
            x += (iris.scaleX * (x - eyeAnchor.icx) + iris.offsetX * faceScale) * irisStrength;
            y += (iris.scaleY * (y - eyeAnchor.icy) + iris.offsetY * faceScale) * irisStrength;
          }
          x += params.eyeX * 11 * faceScale;
          y += params.eyeY * 6 * faceScale;
          if(fallbackNarrow) {
            y=shapeWink(x,y,eyeAnchor,1-eyeOpen,false,true).y;
          } else if (winkClosure > 0) {
            const shaped = shapeWink(x, y, eyeAnchor, winkClosure, false, true); y = shaped.y;
          } else {
            const tuck = smooth((0.32 - eyeOpen) / 0.32);
            y = eyeAnchor.closeY + (y - eyeAnchor.closeY) * (1 - 0.8 * tuck);
          }
        } else if(fallbackNarrow) {
          y=raiseLowerLid(y,x,eyeAnchor,lowerProgress,layer.bn==='eyelash');
          const shaped=shapeWink(x,y,eyeAnchor,1-eyeOpen,layer.bn==='eyelash');x=shaped.x;y=shaped.y;
        } else if (winkClosure > 0) {
          const shaped = shapeWink(x, y, eyeAnchor, winkClosure, layer.bn === 'eyelash'); x = shaped.x; y = shaped.y;
        } else {
          y =
            eyeAnchor.closeY +
            (y - eyeAnchor.closeY) * (1 - 0.85 * (1 - eyeOpen));
        }
        if (lowerProgress > 0 && !fallbackNarrow) {
          if (layer.bn === 'irides') {
            // The rising white-of-eye stencil hides the lower iris first.
            const tuck = smooth((lowerProgress - 0.5) / 0.5);
            const pivot = eyeAnchor.smileY ?? eyeAnchor.y0;
            y = pivot + (y - pivot) * (1 - 0.4 * tuck);
          } else {
            y = raiseLowerLid(y, x, eyeAnchor, lowerProgress, layer.bn === 'eyelash');
          }
        }
      }

      if (lashFlex && eyeAnchor) {
        const eyeMiddle = (eyeAnchor.x0 + eyeAnchor.x1) * .5;
        const outerSide = eyeMiddle < anchors.face.cx ? -1 : 1;
        const outer = smooth(outerSide * (base[index] - eyeMiddle) / Math.max(1, (eyeAnchor.x1 - eyeAnchor.x0) * .5));
        const top = upperLidY(eyeAnchor.upperLid, base[index], eyeAnchor.y0);
        const upper = 1 - smooth((base[index + 1] - top) / Math.max(1, .32 * (eyeAnchor.y1 - eyeAnchor.y0)));
        y -= lashFlex * outer * upper;
      }

      if (layer.fade === 'eyeOpen' && eyeAnchor && (layer.bn==='eyewhite'||layer.bn==='irides')) {
        const lid=upperLidShape(x,eyeAnchor,lidParameters,lowerProgress);
        const edge=lid.target+lid.height*.07;
        const depth=Math.max(0,y-edge);
        layer.lidShade[vertex]=lid.lower*.18*Math.exp(-depth/Math.max(1,lid.height*.09))*eyeOpen;
      }

      if (layer.fade === 'eyeSmile' && eyeAnchor) {
        const shaped = morphSmile(x, y, eyeAnchor, expression.smileRestore);
        x = shaped.x; y = shaped.y;
      }

      if (layer.fade === 'eyeClose' && eyeAnchor) {
        if (wink > 0) {
          const shaped = morphClosedWink(x,y,eyeAnchor,Math.max(0,Math.min(1,(wink-0.9)/0.1)));
          x=shaped.x; y=shaped.y;
        } else y -= eyeOpen * 3;
      }

      if (layer.bn === 'eyebrow' && eyeAnchor) {
        const shaped = shapeBrow(x, y, eyeAnchor, layer.side, params);
        x = shaped.x; y = shaped.y;
        const brow = gazeFollow?.brow ? params.brow + gazeFollow.brow : params.brow;
        y += (-brow * 9 + expression.blinkBrow * 3.5) * faceScale;
        const sideAngle =
          layer.side === 'L' ? params.browAngL : params.browAngR;
        const symmetricAngle =
          params.browAngSym * (layer.side === 'L' ? 1 : -1);
        const browAngle = (sideAngle + symmetricAngle) * 0.25;
        if (browAngle) {
          const cosBrow = Math.cos(browAngle);
          const sinBrow = Math.sin(browAngle);
          const rx = x - eyeAnchor.icx;
          const ry = y - eyeAnchor.icy;
          x = eyeAnchor.icx + rx * cosBrow - ry * sinBrow;
          y = eyeAnchor.icy + rx * sinBrow + ry * cosBrow;
        }
      }

      if (layer.bn.startsWith('mouth_')) {
        const q = Math.abs(x - anchors.mouth.cx) / (mouthHalfWidth + 4);
        const authoredForm = params.mouthForm * mouthFrame.weights.base;
        const form = vowelForm ? authoredForm + vowelForm : authoredForm;
        const formAmplitude = 12 * faceScale + (form < 0 ? (anchors.mouth.closedHeight || 0) * 0.5 : 0);
        y -= form * formAmplitude * (q ** 1.5 - 0.35);
      }

      if (layer.bn.startsWith('mouth_')) {
        y += params.mouthCY * 14 * faceScale;
        const mouthAngle = params.mouthCAng * 0.35;
        if (mouthAngle) {
          const cosMouth = Math.cos(mouthAngle);
          const sinMouth = Math.sin(mouthAngle);
          const rx = x - anchors.mouth.cx;
          const ry = y - anchors.mouth.cy;
          x = anchors.mouth.cx + rx * cosMouth - ry * sinMouth;
          y = anchors.mouth.cy + rx * sinMouth + ry * cosMouth;
        }
      }

      if (eyeAnchor && isEyePart) {
        y += params.eyeCY * 14 * faceScale;
        const eyeAngle = params.eyeCAng * 0.22;
        if (eyeAngle) {
          const cosEye = Math.cos(eyeAngle);
          const sinEye = Math.sin(eyeAngle);
          const rx = x - eyeAnchor.icx;
          const ry = y - eyeAnchor.icy;
          x = eyeAnchor.icx + rx * cosEye - ry * sinEye;
          y = eyeAnchor.icy + rx * sinEye + ry * cosEye;
        }
      }

      if (layer.bn === 'face' && y > anchors.mouth.cy) {
        y +=
          params.mouthOpen *
          6 *
          faceScale *
          smooth((y - anchors.mouth.cy) / (anchors.face.y1 - anchors.mouth.cy));
      }

      const pendant = layer.pendantVertices?.[vertex];
      const mount = pendant && layer.pendantMounts?.get(pendant);
      const localSin = mount?.sin ?? pendantSin;
      const localCosDelta = mount?.cosDelta ?? pendantCosDelta;
      if (pendant && localSin) {
        const height = (pendant.bottom - pendant.top) * layer.h / layer.img.height;
        const fixed = params.detailOrnamentRoot || pendant.root;
        const pivotY = layer.y + pendant.top * layer.h / layer.img.height + fixed * height;
        const lever = Math.max(0, y - pivotY);
        const bend = smooth(lever / Math.max(1, height * .12));
        const rx = x - (layer.x + pendant.pivotX * layer.w / layer.img.width);
        x += bend * (localSin * lever + localCosDelta * rx);
        y += bend * (localCosDelta * lever - localSin * rx);
      }

      const headWeight = jointWeight(layer, y, detail);
      if (headWeight > 0) {
        y += phraseNod * (anchors.face.y1 - anchors.face.y0) * .023 * headWeight;
        if (sphere) {
          warpFacialSphere(facePoint, x, y, anchors.face, sphereYaw, spherePitch, sphere);
          x = facePoint[0];
          y = facePoint[1];
        }
        if (bodyPose) {
          const surface = isHead || part === 'earring' || part === 'neck' ? 1 : 0;
          projectJoint(jointPoint, bodyPose, x, y, headWeight, (depth - 1) * relief, surface);
          x = jointPoint[0];
          y = jointPoint[1];
        } else {
          const rx = x - neckPivot.cx;
          const ry = y - neckPivot.cy;
          const rotatedX = rx * cosZ - ry * sinZ;
          const rotatedY = rx * sinZ + ry * cosZ;
          x += (rotatedX - rx) * headWeight;
          y += (rotatedY - ry) * headWeight;
          // A cropped face can lack a usable jaw or collar. Keep its fallback
          // pose and apply the same depth gains relative to the legacy mesh.
          const depthShift = livelyBlend && isHead && part !== 'earring' ? (depth - 1) * (.75 + relief) : depth - 1;
          x +=
            headWeight *
            faceScale *
            (params.angleX * (14 + 40 * depthShift) +
              params.angleX * (neckPivot.cy - y) * 0.028);
          y +=
            headWeight *
            faceScale *
            (-params.angleY * (9 + 30 * depthShift) -
              params.angleY * depthShift * (y - faceCenter.y) * 0.05);
        }
      }

      y -=
        (layer.group === 'body'
          ? params.breath * 2 * BREATH_SCALE
          : params.breathHead * 1.6 * BREATH_SCALE) * faceScale;
      if (actingLift) y -= actingLift * faceScale;

      if (layer.bn === 'topwear' && y < chest.cy) {
        y -=
          params.breath *
          2.2 *
          BREATH_SCALE *
          faceScale *
          smooth((chest.cy - y) / (chest.ry * 2)) * shirtFreedom;
      }
      if (layer.bn === 'topwear') {
        x =
          neckPivot.cx +
          (x - neckPivot.cx) * (1 + params.breath * 0.003 * BREATH_SCALE * shirtFreedom);
        const gx = (x - chest.cx) / chest.rx;
        const gy = (y - (chest.cy + params.bustY * 70 * faceScale)) / chest.ry;
        y += bounce.dy * params.bust * Math.exp(-gx * gx - gy * gy) * shirtFreedom;
      }

      if (!motion && layer.bn === 'handwear') {
        const weight = smooth(((y - layer.y) / layer.h) * 1.15);
        y -= params.armY * 30 * faceScale * weight;
        y += params.armPos * 40 * faceScale;
        x += params.armY * 6 * faceScale * weight * (x < neckPivot.cx ? 1 : -1);
      }

      if (layer.bw && layer.su) {
        const motion = layer.su[vertex] ** 1.4 * 22 * faceScale;
        x +=
          (params.bangL * layer.bw[vertex * 3] +
            params.bangC * layer.bw[vertex * 3 + 1] +
            params.bangR * layer.bw[vertex * 3 + 2]) *
          motion;
      }

      if (strandCount && layer.sw && layer.su && layer.spr) {
        const u = isFrontHair
          ? Math.min(1, layer.su[vertex] * 1.6)
          : layer.su[vertex];
        const amplitude =
          u ** (isFrontHair ? 1.8 : 2.1) *
          scaledAmplitude * HAIR_PHYSICS_SCALE;
        const softMix = u ** 1.2 * (isFrontHair ? params.fhSoft : params.soft);
        let dx = 0;
        let tipDisplacement = 0;
        let trailingDisplacement = 0;
        let verticalTip = 0;
        for (let strand = 0; strand < strandCount; strand += 1) {
          const weight = layer.sw[vertex * strandCount + strand];
          if (weight < 0.001) continue;
          const spring = layer.spr[strand];
          if (followMix > 0 && spring.follower) tipDisplacement += weight * spring.follower.offset;
          if (followMix > 0 && livelyBlend && spring.tipFollower) trailingDisplacement += weight * spring.tipFollower.offset;
          if (followMix > 0 && spring.liftFollower) verticalTip += weight * spring.liftFollower.offset;
          dx +=
            weight *
            (spring.stiff.dx * (1 - softMix) + spring.soft.dx * softMix);
        }
        if (followMix > 0 && layer.strandSpan) {
          // Spread the bend over the free end. The crown and the upper part of
          // a bang stay with the skull even when a fast turn reverses.
          const free = clamp((layer.su[vertex] - fixedRoot) / (1 - fixedRoot), 0, 1);
          const length = layer.strandSpan[vertex] * (1 - fixedRoot);
          const tip = livelyBlend ? saturateHairTip(tipDisplacement * tipGain, length)
            : clamp(tipDisplacement * tipGain, -.48 * length, .48 * length);
          let travel = tip * free * free;
          // x = tip * free². Integrate sqrt(1 - (dx/ds)²) along the
          // strand so the painted lock bends upwards without stretching.
          const slope = 2 * tip * free / length;
          let shortening = 0;
          if (livelyBlend && trailingDisplacement !== tipDisplacement) {
            const trailing = saturateHairTip(trailingDisplacement * tipGain, length);
            // Limit the end tangent when the two stages swing in opposite directions.
            const end = clamp(tip + (trailing - tip) * livelyBlend,
              (tip - .95 * length) / 3, (tip + .95 * length) / 3);
            const wave = sampleHairSCurve(free, tip, end, length);
            travel = wave.travel;
            shortening = wave.heightDrop;
            if (!bendTilt) y -= shortening * followMix;
          } else if (Math.abs(slope) > .001) {
            const heightRatio = .5 * (Math.sqrt(1 - slope * slope) + Math.asin(slope) / slope);
            shortening = length * free * (1 - heightRatio);
            if (!bendTilt) y -= shortening * followMix;
          }
          // Rotate both components of the bend with the head so a lock
          // straightening under gravity can regain height without stretching.
          if (bendTilt) y += (travel * bendSin - shortening * bendCos) * followMix;
          const bendX = bendTilt ? travel * bendCos + shortening * bendSin : travel;
          x += dx * amplitude * (1 - followMix) + bendX * followMix;
          y += Math.abs(dx) * amplitude * .12 * (1 - followMix);
          if (verticalTip) y -= clamp(verticalTip * tipGain, -2 * faceScale, 2 * faceScale) * free * free * followMix;
        } else {
          x += dx * amplitude;
          y += Math.abs(dx) * amplitude * .12;
        }
      }

      if (secondary && detail > 0) {
        const w = layer.secondaryWeights;
        const scale = faceScale * detail;
        if (w) {
          const offset = vertex * 4;
          const shoulder = w[offset], chestWeight = w[offset + 1], length = w[offset + 2], side = w[offset + 3];
          if (part === 'shirt' || part === 'sleeve' || part === 'neck' || part === 'tie') {
            y -= scale * params.detailShoulder * params.breath * 5 * shoulder * splitFreedom;
            x += scale * params.detailShoulder * params.breath * 2 * shoulder * side * splitFreedom;
          }
          if (part === 'shirt' || part === 'tie') {
            y += scale * params.detailChest * chestWeight * (secondary.chest * 6 - params.breath * 3) * shirtFreedom;
            x += scale * params.detailChest * chestWeight * params.breath * side * 6 * shirtFreedom;
          }
          if (layer.fabric) {
            const root = params.detailClothRoot;
            const mobility = layer.fabric.freedom[vertex];
            // The waistband has a vertical support region even when the PSD
            // contains only a sliver of skirt. Preserve its small travel limit.
            const down = smooth((length - root) / (1 - root));
            const free = part === 'skirt' ? mobility * down
              : smooth((mobility - root) / (1 - root)) * splitFreedom;
            const reach = layer.fabric.reach * free * detail * (part === 'skirt' ? params.detailSkirt : params.detailCloth);
            const hemMix = down * layer.fabric.hemFollow;
            const sway = secondary.cloth + (secondary.hem - secondary.cloth) * hemMix;
            x += reach * sway;
            y += reach * (sway * side * .13 - sway * sway * .15);
          }
          if (part === 'earring' || part === 'tie') {
            const lag = part === 'earring' ? secondary.ornament : secondary.cloth;
            const swing = lag * params.detailAccessory * detail * .18;
            const lever = Math.min(layer.h, 120 * faceScale) * smooth((length - .18) / .82);
            x += Math.sin(swing) * lever;
            y -= (1 - Math.cos(swing)) * lever;
          }
        }
      }
      if (layer.shoulderWeights) {
        x += shoulderState.turn * layer.shoulderWeights[index];
        y += shoulderState.turn * layer.shoulderWeights[index + 1];
      }
      output[index] = x;
      output[index + 1] = y;
    }

    if (Math.abs(bodyAngle) > 1e-4) {
      for (let index = 0; index < output.length; index += 2) {
        const rx = output[index] - bodyPivot.cx;
        const ry = output[index + 1] - bodyPivot.cy;
        output[index] = bodyPivot.cx + rx * cosBody - ry * sinBody;
        output[index + 1] = bodyPivot.cy + rx * sinBody + ry * cosBody;
      }
    }

    if (!layer.hairLimitReference && layer.bn.includes('hair') && layer.spr?.length &&
        (scaledAmplitude || params.bangL || params.bangC || params.bangR)) {
      const reference = { ...layer, hairLimitReference: true,
        cur: new Float32Array(layer.cur.length),
        inkVisibility: new Float32Array(layer.inkVisibility.length),
        lidShade: new Float32Array(layer.lidShade.length) };
      deform(reference, { ...params, physAmp: 0, fhAmp: 0, bangL: 0, bangC: 0, bangR: 0 }, elapsed);
      layer.hairLimitState = limitHairMotion(output, reference.cur,
        anchors.face.x1 - anchors.face.x0, hairLimitInput, layer.hairLimitState, hairReach,
        livelyBlend ? elapsed : undefined);
    }

  }

  // Drive followers by sampling the same joint, torso and balance transforms as
  // the drawing. The spring only contributes displacement relative to this root.
  const mountPoint = new Float32Array(2);
  function sampleMount(layer: RenderLayer, x: number, y: number, params: MotionParams, cos: number, sin: number,
    shoulderX: number, shoulderY: number) {
    if (!bodyPose) return;
    const head = layer.group === 'head' || layer.detailPart === 'earring';
    const weight = jointWeight(layer, y, params.detailMotion);
    let animatedY = y + phraseNod * bodyPose.body.height * .023 * weight;
    const sphere = facialWarpStrength(layer);
    if (sphere) {
      warpFacialSphere(facePoint, x, animatedY, anchors.face, sphereYaw, spherePitch, sphere);
      x = facePoint[0];
      animatedY = facePoint[1];
    }
    projectJoint(mountPoint, bodyPose, x, animatedY, weight, (jointDepth(layer) - 1) * jointRelief(layer), Number(head));
    mountPoint[0] += shoulderState.turn * shoulderX;
    mountPoint[1] += shoulderState.turn * shoulderY;
    const breath = layer.group === 'body' ? params.breath * 2 : params.breathHead * 1.6;
    const rx = mountPoint[0] - bodyPivot.cx, ry = mountPoint[1] - bodyPivot.cy - (breath * BREATH_SCALE + actingLift) * faceScale;
    mountPoint[0] = bodyPivot.cx + cos * rx - sin * ry;
    mountPoint[1] = bodyPivot.cy + sin * rx + cos * ry;
    if (params.weightShift) applyWeightShift(mountPoint, weightSupport, params.weightShift);
  }

  let regionPhysics = 0;
  function advancePose(now: number, dt: number, profile: PsdMotionProfile, base: PsdMotionParameters) {
    const time = now / 1000;
    groundedIdle = motion !== null && profile.automation.idle;
    Object.assign(target, base, { breath: 0, breathHead: 0 });
    const activeIntensity = motionEnabled ? intensity : 0;
    const action = motion?.advanceAction(dt, motionEnabled && !actionPaused, hasCustomAction);
    actionAmount = action ? action.envelope * Math.min(1, intensity) : 0;
    actionAirborne = action ? action.airborne * actionAmount : 0;
    actionLiftPx = action ? action.liftFeed * (actionJumpLimit / .042) * actionAmount : 0;
    if (action && actionAmount) {
      actionScaleX = 1 + (action.scaleX - 1) * actionAmount;
      actionScaleY = 1 + (action.scaleY - 1) * actionAmount;
      actionOffsetX = action.shiftX * actionHeight * actionAmount;
      actionOffsetY = -action.jumpY * (actionJumpLimit / .042) * actionAmount;
    }
    if (action) articulated?.setPose(action.activeId, action.phase, actionAmount);
    const reaction = motion?.advanceReaction(dt);
    const idleIntensity = profile.automation.idle ? activeIntensity : 0;
    const locomotionIdle = idleIntensity * (1 - actionAmount);
    const randomIntensity = profile.automation.randomMotion
      ? activeIntensity
      : 0;
    const physicsIntensity = profile.automation.physics ? activeIntensity : 0;
    // Idle acting replaces the old random look targets and runs whenever the
    // idle motion is on.
    const actingIntensity = Math.max(locomotionIdle, randomIntensity * (1 - actionAmount));
    // The global strength multiplies each automatic movement. Ease in the
    // additional travel above the old combined maximum to keep joints covered.
    const softenedScale = (scale: number) => motion && activeIntensity * scale > 2.25
      ? softenIdleGain(activeIntensity * scale, 2.25, .25) / activeIntensity
      : scale;
    const idleHeadScale = softenedScale(motionTuning.idleHeadScale);
    const idleScale = softenedScale(motionTuning.idleScale);

    // With idle acting on, the continuous sway is only a faint undertone;
    // the visible motion comes from held poses and quick eased moves.
    const sway = actingIntensity > 0 ? .12 : 1;
    target.angleX +=
      sway *
      locomotionIdle *
      idleHeadScale *
      IDLE_SWAY_SCALE *
      (0.13 * Math.sin(time * 0.42) + 0.05 * Math.sin(time * 1.13));
    target.angleY +=
      sway * locomotionIdle * idleHeadScale * IDLE_SWAY_SCALE * 0.08 * Math.sin(time * 0.31 + 1.7);
    target.angleZ +=
      sway * locomotionIdle * idleHeadScale * IDLE_SWAY_SCALE * 0.07 * Math.sin(time * 0.23 + 0.5);
    if (!motion) {
      const idleBody = sway * idleIntensity * motionTuning.idleScale * Math.sin(time * .19 + 2.1);
      target.body += idleBody * (IDLE_SWAY_SCALE * .1);
    }

    motion?.gaze(target, profile.parameters, trackingInput, idleIntensity * idleHeadScale, time);
    if (actingIntensity > 0) {
      advanceIdleChoreography(idle, time, 1, Math.random, idleValues);
      randomTarget.ax = idleValues.ax;
      randomTarget.ay = idleValues.ay;
      randomTarget.az = idleValues.az;
      randomTarget.bd = idleValues.bd;
      randomTarget.ex = idleValues.ex;
      randomTarget.ey = idleValues.ey;
    } else { idleValues.arm = 0; idleValues.front = 0; }

    target.angleX = clamp(
      target.angleX + randomTarget.ax * actingIntensity,
      -1,
      1,
    );
    target.angleY = clamp(
      target.angleY + randomTarget.ay * actingIntensity,
      -1,
      1,
    );
    target.angleZ = clamp(
      target.angleZ + randomTarget.az * actingIntensity,
      -1,
      1,
    );
    if (!motion) target.body = clamp(target.body + randomTarget.bd * actingIntensity, -1, 1);
    target.eyeX = clamp(target.eyeX + randomTarget.ex * actingIntensity, -1, 1);
    target.eyeY = clamp(target.eyeY + randomTarget.ey * actingIntensity, -1, 1);

    const organicBlend = smooth(livelyBlend);
    const organic = organicBlend && actingIntensity ? motion?.advanceOrganicIdle(dt) : undefined;
    const mood = Math.max(base.foreheadShadow, base.eyeDim);
    if (organic && motion) {
      const looking = motion.lookTarget.hasTarget();
      for (const key of idleKeys) {
        const eye = key === 'eyeX' || key === 'eyeY';
        const reserved = base[key] !== 0 || (looking && (eye || key === 'angleX' || key === 'angleY'));
        const scale = actingIntensity * idleHeadScale * (1 - (eye ? .93 : .82) * mood);
        // Camera input is composed below and attenuates both idle sources.
        target[key] = reserved ? base[key] : clamp(target[key] +
          (base[key] + organic[idleAxes[key]] * scale - target[key]) * organicBlend, -1, 1);
      }
    }

    const canCue = Boolean(actingBlink && activeIntensity && base.expressiveMotion && profile.automation.blink &&
      eyeOpenOverride === null && !(trackingWeight > 0 &&
        (trackingInput?.eyeOpenL !== undefined || trackingInput?.eyeOpenR !== undefined)));
    if (actingBlink) {
      if (!canCue) actingBlink.pending = 0;
      else if (reaction?.blinkCue === 'hold') {
        actingBlink.pending = 0;
        nextBlink = Math.max(nextBlink, now + 1100);
      } else if (reaction?.blinkCue === 'double') {
        actingBlink.pending = 2;
        actingBlink.readyAt = now;
      }
      if (blinkT < 0) {
        actingBlink.fast = actingBlink.pending > 0 && now >= actingBlink.readyAt;
        if (actingBlink.fast) {
          blinkT = 0;
          organicBlink = false;
          actingBlink.pending--;
          nextBlink = Math.max(nextBlink, now + 650);
        }
      }
    }
    if (
      motionEnabled &&
      profile.automation.blink &&
      blinkT < 0 &&
      now > nextBlink
    ) {
      blinkT = 0;
      // Keep the chosen curve through the reopening if presets change mid-blink.
      organicBlink = livelyBlend > 0;
      nextBlink = now + 1600 + Math.random() * 3800;
      if (Math.random() < 0.18) nextBlink = now + 280;
    }
    if (motionEnabled && profile.automation.blink && blinkT >= 0) {
      blinkT += actingBlink?.fast ? dt * 3.5 : dt;
      let value = 1;
      let done = false;
      if (organicBlink) {
        const sampled = sampleOrganicBlink(blinkT);
        value = sampled.eyeOpen;
        done = sampled.done;
      } else if (blinkT < 0.08) value = 1 - blinkT / 0.08;
      else if (blinkT < 0.42) value = 0;
      else if (blinkT < 0.58) value = (blinkT - 0.42) / 0.16;
      else done = true;
      if (done) {
        blinkT = -1;
        if (actingBlink?.pending) actingBlink.readyAt = now + 85;
      }
      target.eyeOpenL = Math.min(target.eyeOpenL, value);
      target.eyeOpenR = Math.min(target.eyeOpenR, value);
    } else if (!profile.automation.blink) {
      blinkT = -1;
    }

    if (eyeOpenOverride !== null) {
      target.eyeOpenL = eyeOpenOverride;
      target.eyeOpenR = eyeOpenOverride;
    }

    if (trackingInput && trackingWeight > 0) {
      for (const key of Object.keys(trackingInput) as (keyof TrackingInput)[]) {
        const value = trackingInput[key];
        if (value !== undefined) target[key] = composeTrackedExpression(key, target[key], value, trackingWeight);
      }
    }
    if (voiceMouth !== null) target.mouthOpen = Math.max(target.mouthOpen, voiceMouth);
    if (!weightSupport) target.weightShift = 0;
    else if (motionEnabled) motion?.balance(target, trackingInput, trackingWeight);
    const trackingLipWidth = motion?.lipWidth(target, profile.parameters, trackingInput, trackingWeight, mouthContours) ?? false;
    const response = motion ? 2 ** (2 * base.poseResponse - 1) : 1;
    const idleEase = profile.automation.idle ? 1 - .25 * livelyBlend : 1;
    const bodyBlend = -Math.expm1(-POSE_DECAY_RATE * response * dt * idleEase);
    const trackedBodyBlend = -Math.expm1(-response * dt / .025);
    const poseBlend = motion ? -Math.expm1(-POSE_DECAY_RATE * dt) : Math.min(1, dt * 14);
    for (const key of Object.keys(current) as (keyof MotionParams)[]) {
      // Zero selects a different, artwork-specific pivot for each tassel.
      if (key === 'detailOrnamentRoot') { current[key] = target[key]; continue; }
      const tracked = (trackingInput?.[key as keyof TrackingInput] !== undefined && trackingWeight > 0) ||
        (key === 'mouthOpen' && voiceMouth !== null);
      const immediateBlink = (key === 'eyeOpenL' || key === 'eyeOpenR') && blinkT >= 0;
      const bodyChannel = motion && (key === 'angleX' || key === 'angleY' || key === 'angleZ' || key === 'body' || key === 'weightShift');
      const alpha = bodyChannel ? (tracked ? trackedBodyBlend : bodyBlend) : immediateBlink ? 1 : tracked
        ? (key === 'eyeOpenL' || key === 'eyeOpenR' ? 1 : 1 - Math.exp(-dt / 0.025))
        : poseBlend;
      current[key] += (target[key] - current[key]) * alpha;
      // Returning to pose strength 1 must reach the legacy solver and clear
      // its extra hair follower even after the blend has reached float precision.
      if (motion && key === 'poseStrength' && Math.abs(target[key] - current[key]) < 1e-6) current[key] = target[key];
      // A discrete expression handoff must reach an exact slider threshold,
      // rather than approach it forever from one side through smoothing.
      if ((key.startsWith('eyeOpen') || key.startsWith('eyeSmile') || key.startsWith('eyeWink') || drawnEyeDefinitions.some(def=>def.parameter===key) || key === 'mouthFrown' || key === 'mouthLaugh' || key === 'mouthRound') && Math.abs(target[key] - current[key]) < 0.001) current[key] = target[key];
    }

    const dragStiffness = dragInertia.active ? 90 : 34;
    const dragDamping = dragInertia.active ? 15 : 6.2;
    dragInertia.vx +=
      (-dragStiffness * (dragInertia.x - dragInertia.targetX) - dragDamping * dragInertia.vx) * dt;
    dragInertia.vy +=
      (-dragStiffness * (dragInertia.y - dragInertia.targetY) - dragDamping * dragInertia.vy) * dt;
    dragInertia.x += dragInertia.vx * dt;
    dragInertia.y += dragInertia.vy * dt;

    const params = { ...current };
    if (motion) params.expressiveMotion = base.expressiveMotion;
    const lively = motion ? clamp((params.poseStrength - 1) / .5, 0, 1) : 0;
    livelyBlend = lively;
    headRollGain = .07 + .075 * lively;
    torsoRollGain = .028 + .014 * lively;
    hairReach = 1 + .55 * lively * clamp(motionTuning.hairAmplitudeScale / 1.25, 0, 1.3);
    const liftTravel = 1 + .35 * lively;
    const acting = motion && reaction
      ? motion.pose(params, profile.parameters, trackingInput, trackingWeight, voiceMouth, activeIntensity, reaction, dt, locomotionIdle,
        { idleHeadScale, idleScale }, lively) : undefined;
    actingLift = (acting?.lift ?? 0) * Math.min(1.5, params.poseStrength) * liftTravel;
    phraseNod = acting?.nod ?? 0;
    if (canCue && actingBlink && acting?.endBlink && !actingBlink.pending && blinkT < 0) {
      actingBlink.pending = 1;
      actingBlink.readyAt = now;
    }
    if (motionEnabled) motion?.lookTarget.apply(params, profile.parameters, trackingInput, trackingWeight, dt, response);
    motion?.updateIris(params, dt, activeIntensity > 0 && params.expressiveMotion * base.detailMotion > 0, lively > 0);
    for (const side of ['L', 'R'] as const) {
      const smile = hasEyeSmile[side] ? Math.max(smileForSide(params, side), side === 'L' ? params.eyeWinkL : params.eyeWinkR) : 0;
      eyeDrawings[side] = eyeSlots[side].resolveFrame({...drawnShape(params,side),smile,
        wink:hasEyeSmile[side]?0:side==='L'?params.eyeWinkL:params.eyeWinkR},
        side==='L'?params.eyeOpenL:params.eyeOpenR,dt);
      eyeFrames[side] = eyeSlots[side].getFrame();
    }
    const lookMovedHead = params.angleX !== current.angleX;
    const restWeight = motion ? motion.mouthRest(trackingInput, trackingWeight, voiceMouth)
      : mouthRestWeight(trackingInput?.mouthOpen, trackingWeight);
    mouthFrame = mouthController.resolve(params, restWeight, trackingLipWidth);
    params.mouthOpen = mouthFrame.openness;
    // An explicit speech shape takes priority. With an authored mouth, camera
    // width articulates that drawing instead of selecting another expression.
    const usesPair = (mouthContours.mouth_smile_close && params.mouthLaugh > 0) ||
      (mouthContours.mouth_frown_open && params.mouthFrown > 0);
    const cameraForm = usesPair ? (trackingInput?.mouthForm ?? 0) * trackingWeight : 0;
    const targetWidth = motion ? voiceForm ?? cameraForm : 0;
    speechWidth += (targetWidth - speechWidth) * -Math.expm1(-dt / .035);
    const freeSpeechForm = lively && activeIntensity > 0 && params.expressiveMotion > 0 && voiceForm === null &&
      base.mouthForm === 0 && !(trackingWeight > 0 && trackingInput?.mouthForm !== undefined);
    vowelArticulation = motion?.articulateSpeech(dt, freeSpeechForm ? voiceMouth : null) ?? neutralSpeechArticulation;
    const dragPhysics = clamp(
      Math.hypot(dragInertia.x, dragInertia.y) * 1.05 * motionTuning.dragScale,
      0,
      0.72,
    );
    const effectivePhysics = Math.max(physicsIntensity, dragPhysics);
    regionPhysics = params.detailMotion * effectivePhysics;
    params.physAmp *= effectivePhysics;
    params.soft *= effectivePhysics * motionTuning.hairSoftnessScale;
    params.fhAmp *= effectivePhysics;
    params.fhSoft *= effectivePhysics * motionTuning.hairSoftnessScale;
    params.angleZ = clamp(params.angleZ + dragInertia.x * 0.22 * motionTuning.dragScale, -1, 1);
    params.body = clamp(params.body + dragInertia.x * 0.12 * motionTuning.dragScale, -1, 1);
    params.angleY = clamp(params.angleY + dragInertia.y * 0.1 * motionTuning.dragScale, -1, 1);
    const breathPhase = (time * 2 * Math.PI) / 3.4;
    const breath = motion ? breathingWave(time, params.expressiveMotion) : 0.5 + 0.5 * Math.sin(breathPhase);
    const breathHead = motion ? breathingWave(time, params.expressiveMotion, -.6) : 0.5 + 0.5 * Math.sin(breathPhase - 0.6);
    const breathScale = idleIntensity * motionTuning.breathScale * liftTravel;
    const idleBodyScale = motion ? idleScale : 1;
    let torsoBreath = breathScale * breath * idleBodyScale;
    let headBreath = breathScale * breathHead;
    // Breathing uses three strength controls for the torso and two for the head.
    if (motion) {
      torsoBreath = softenIdleGain(torsoBreath, 3.375 * liftTravel * breath, .25 * liftTravel * breath);
      headBreath = softenIdleGain(headBreath, 2.25 * liftTravel * breathHead, .25 * liftTravel * breathHead);
    }
    params.breath = torsoBreath - dragInertia.y * 0.22 * motionTuning.dragScale;
    params.breathHead = headBreath - dragInertia.y * 0.14 * motionTuning.dragScale;
    // Idle gestures and the slider lift the hands; each breath adds a trace.
    let idleArm = idleValues.arm * actingIntensity * idleBodyScale;
    if (organic) idleArm = base.armY || base.armPos || base.armFront ? 0
      : idleArm + (organic.arm * actingIntensity * idleBodyScale * (1 - .72 * mood) - idleArm) * organicBlend;
    armRaise = idleArm + idleIntensity * params.breath * .6 + (acting?.armLift ?? 0);
    // Gravity keeps a hanging arm closer to vertical while the torso leans,
    // and the spring makes it lag, overshoot a little and settle.
    const actionGain = actionAmount * Math.min(1.3, params.poseStrength);
    const actionAxis = (axis: 'angleX' | 'angleY' | 'angleZ' | 'body' | 'weightShift', value: number) => {
      if (!action || !actionGain || base[axis] ||
          ((axis === 'angleX' || axis === 'angleY') && motion?.lookTarget.hasTarget())) return value;
      const tracked = axis === 'weightShift' ? trackingInput?.body : trackingInput?.[axis];
      const room = Math.max(0, 1 - Math.abs(value)) * (tracked === undefined ? 1 : 1 - trackingWeight);
      return clamp(value + action[axis] * actionGain * room, -1, 1);
    };
    const armBody = actionAxis('body', lively ? scalePose(params.body, params.poseStrength) : params.body);
    const bodyDegrees = armBody * torsoRollGain * 180 / Math.PI;
    const idleFront = organic ? idleValues.front * (1 - organicBlend) : idleValues.front;
    const wantFront = hasFrontArms && (params.armFront >= .5 || idleFront * actingIntensity >= .5);
    if (wantFront !== armPose.front && !armPose.leaving) { armPose.leaving = true; armPose.started = time; }
    // Leaving the hanging pose the hands swing in; leaving the front pose
    // they open out. The other drawing enters from the matching side.
    const handoff = (arm: NonNullable<RenderLayer['arm']>, entering: boolean) =>
      arm.front ? ARM_FRONT_HANDOFF_DEGREES : -arm.support.rest - ARM_INWARD_DEGREES - (entering ? 0 : 3);
    const swing = Math.abs(dragInertia.x) * 4 * motionTuning.dragScale;
    let settled = true;
    for (const layer of layers) {
      const arm = layer.arm;
      if (!arm || arm.front !== armPose.front) continue;
      let lift = arm.front ? idleIntensity * params.breath * .4 + (acting?.armLift ?? 0)
        : Math.max(-arm.support.rest - ARM_INWARD_DEGREES,
          armParameterDegrees(params.armY, arm.support.rest) + armRaise + swing);
      if (action && actionAmount && !base.armY && !base.armPos && !base.armFront) {
        const right = arm.support.outward === 1;
        const waving = action.activeId === 'wave' && !hasRightArm ? !right : right;
        lift += (waving ? action.armLiftR : action.armLiftL) * actionAmount;
      }
      if (armPose.leaving) lift = handoff(arm, false);
      const target = raiseAngle(arm.support, lift) - bodyDegrees * .65;
      advanceArmSpring(arm.spring, target, dt);
      if (Math.abs(arm.spring.angle - target) > 1.5) settled = false;
    }
    if (armPose.leaving && (settled || time - armPose.started > .35)) {
      armPose.front = !armPose.front;
      armPose.leaving = false;
      for (const layer of layers) {
        const arm = layer.arm;
        if (!arm || arm.front !== armPose.front) continue;
        arm.spring.angle = raiseAngle(arm.support, handoff(arm, true)) - bodyDegrees * .65;
        arm.spring.velocity = 0;
      }
    }
    for (const layer of layers) if (layer.arm) layer.arm.visible = hasFrontArms ? layer.arm.front === armPose.front : !layer.arm.front;

    if (motion && params.poseStrength !== 1) {
      const strength = params.poseStrength;
      for (const axis of ['angleX', 'angleY', 'angleZ', 'body', 'weightShift'] as const) {
        params[axis] = scalePose(params[axis], strength);
      }
      phraseNod *= strength;
    }
    if (actionGain) for (const axis of ['angleX', 'angleY', 'angleZ', 'body', 'weightShift'] as const) {
      if (axis !== 'weightShift' || weightSupport) params[axis] = actionAxis(axis, params[axis]);
    }
    const settling = motion ? 2 ** ((params.secondarySettling - .5) * 1.7) : 1;
    const hairAfter = motion ? clamp(params.hairAfterMotion + .8 * (params.secondarySettling - .5), 0, 1) : .5;
    sphereStrength = lively * params.expressiveMotion * params.detailMotion;
    if (sphereStrength) {
      const allowance = bodyGeometry ? turnAllowance(bodyGeometry, params.angleX, params.angleY) : 1;
      sphereYaw = params.angleX * allowance;
      spherePitch = params.angleY * allowance;
    }
    if (bodyGeometry) {
      bodyPose = solveBodyPose(bodyGeometry, params.angleX, params.angleY, params.angleZ, lively);
      if (shoulderSupport) {
        const authority = base.body !== 0 ? 1 : explicitBody ? trackingWeight : 0;
        const yaw = params.angleX * turnAllowance(bodyGeometry, params.angleX, params.angleY);
        const body = params.body * turnAllowance(bodyGeometry, params.body, 0);
        const staticNeutral = !profile.automation.idle && !profile.automation.physics && !profile.automation.randomMotion &&
          !base.angleX && !base.body && !trackingWeight && !lookMovedHead && !dragPhysics && !params.conversationMotion;
        if (staticNeutral) {
          shoulderState.turn = 0;
          shoulderState.velocity = 0;
        } else advanceShoulders(shoulderState, yaw, body, authority, dt * response);
      }
    }
    const bodyAngle = params.body * torsoRollGain;
    const worldHeadTilt = (bodyPose?.tilt ?? params.angleZ * headRollGain) + bodyAngle;
    const bodyCos = Math.cos(bodyAngle), bodySin = Math.sin(bodyAngle);
    if (motion) {
      const breeze = profile.automation.idle ? motionTuning.hairWindScale * Math.sin(time * 1.13) : 0;
      const movingChest = profile.automation.idle || dragPhysics > 0;
      motion.updateDetails(params, dt, effectivePhysics, breeze, movingChest, settling);
      for (const mount of mounts) {
        const { layer, pendant, x } = mount;
        if (pendant) {
          const fixed = params.detailOrnamentRoot || pendant.root;
          mount.y = layer.y + (pendant.top + fixed * (pendant.bottom - pendant.top)) * layer.h / layer.img.height;
        }
        sampleMount(layer, x, mount.y, params, bodyCos, bodySin, mount.shoulderX, mount.shoulderY);
        const width = bodyGeometry!.width;
        const dx = (mountPoint[0] - x) / width, dy = (mountPoint[1] - mount.y) / width;
        const drive = params.detailMotion > 0 ? effectivePhysics : 0;
        mount.secondary = sampleDetailMotion(mount.state, dt, dx / .18, dx / .055, -dy / .06,
          drive, breeze, params.detailClothLag, settling);
        if (!movingChest) mount.secondary.chest = 0;
        if (pendant) {
          const angle = mount.secondary.ornament * params.detailMotion * params.detailAccessory * .34;
          mount.sin = Math.sin(angle);
          mount.cosDelta = Math.cos(angle) - 1;
        }
      }
      for (const mesh of headwearMeshes) {
        const active = mesh.articulated.pendantMounts
          ? [...mesh.articulated.pendantMounts.values()].some(mount => Math.abs(mount.sin) > .00003)
          : Math.abs(motion.secondary.ornament * params.detailMotion * params.detailAccessory) > .0001;
        layers[mesh.index] = active ? mesh.articulated : mesh.original;
      }
    }
    // Idle and authored motions are already eased. Only a fast change in
    // external head input needs the emergency limiter in the lively preset.
    if (lively) {
      const externalAngle = (axis: 'angleX' | 'angleY' | 'angleZ') =>
        scalePose(composeTrackedExpression(axis, base[axis], trackingInput?.[axis] ?? base[axis], trackingWeight), params.poseStrength);
      manualHairInput = updateHairMotionInput(manualHairInput, {
        angleX: externalAngle('angleX'), angleY: externalAngle('angleY'), angleZ: externalAngle('angleZ'),
      }, time);
      hairLimitInput = manualHairInput;
    } else {
      hairLimitInput = updateHairMotionInput(manualHairInput ? null : hairLimitInput, params, time);
      manualHairInput = null;
    }
    const headDX =
      (params.angleX * 14 +
        params.angleZ * headRollGain * (neckPivot.cy - faceCenter.y)) *
      faceScale;
    const faceHeight = anchors.face.y1 - anchors.face.y0;
    const hairRoot = faceHeight * (.14 * params.angleX + .09 * params.angleZ + .035 * params.body);
    // A shared breeze gives the free ends a readable beat when previewing hair alone.
    breezePhase = (breezePhase + dt * 2 * Math.PI / params.hairPeriodSeconds) % (2 * Math.PI);
    const breeze = Math.sin(breezePhase);
    const gustStrength = profile.automation.idle ? 1.25 : 4;
    const tail = 2 * hairAfter - 1;
    for (const layer of layers) {
      if (!layer.spr || !layer.strands) continue;
      for (let index = 0; index < layer.spr.length; index++) {
        const spring = layer.spr[index];
        const wind =
          physicsIntensity *
          HAIR_WIND_SCALE *
          motionTuning.hairWindScale *
          (motion
            ? gustStrength * breeze + (1 - lively) * .45 * Math.sin(2 * breezePhase + spring.phase)
            : 1.8 * Math.sin(time * .8 + spring.phase) + Math.sin(time * 1.9 + spring.phase * 2.3));
        const strand = layer.strands[index];
        if (bodyPose) sampleMount(layer, strand.x, strand.rootY, params, bodyCos, bodySin, layer.shoulderWeights?.[0] ?? 0, 0);
        const rootTravel = bodyPose ? mountPoint[0] - strand.x : headDX;
        const targetX =
          rootTravel +
          wind * faceScale +
          dragInertia.x * 18 * faceScale * motionTuning.dragScale;
        if (spring.follower && params.detailMotion * params.detailHair > .0001 && effectivePhysics > 0) {
          const softness = layer.bn === 'front hair' ? params.fhSoft : params.soft;
          const length = strand.tipY - strand.rootY;
          const windTravel = wind * faceScale;
          const gravityWeight = (layer.bn === 'front hair' ? .26 : .54) * lively;
          const equilibrium = lively ? windTravel + hairGravityPull(worldHeadTilt, Math.max(1, length), gravityWeight) : windTravel;
          advanceHairFollower(spring.follower, bodyPose ? rootTravel : hairRoot, equilibrium,
            length, faceHeight, params.detailHairLag, softness, hairAfter, dt, hairReach);
          if (lively && spring.tipFollower) {
            advanceTrailingHairFollower(spring.tipFollower, spring.follower.offset, length, faceHeight,
              params.detailHairLag, softness, hairAfter, dt);
          } else if (spring.tipFollower?.ready) Object.assign(spring.tipFollower, createHairFollower());
          const vertical = spring.liftFollower;
          if (vertical && (actingLift || actionLiftPx || vertical.ready)) {
            const root = (actingLift * faceScale + actionLiftPx) * bodyCos;
            advanceHairFollower(vertical, root, 0, strand.tipY - strand.rootY, faceHeight, params.detailHairLag, softness, hairAfter, dt, hairReach);
            if (!root && Math.abs(vertical.offset) < .0001 && Math.abs(vertical.velocity) < .001) {
              vertical.ready = false;
              vertical.offset = 0;
            }
          }
        } else if (spring.follower) {
          spring.follower.ready = false;
          spring.follower.offset = 0;
          if (spring.tipFollower?.ready) Object.assign(spring.tipFollower, createHairFollower());
          if (spring.liftFollower) {
            spring.liftFollower.ready = false;
            spring.liftFollower.offset = 0;
          }
        }
        let kk = 70;
        let damping = 9 - tail * 6;
        let acceleration =
          -kk * (spring.stiff.x - targetX) - damping * spring.stiff.v;
        spring.stiff.v += acceleration * dt;
        spring.stiff.x += spring.stiff.v * dt;
        spring.stiff.dx = -(spring.stiff.x - targetX) * 2.2;
        kk = 16;
        damping = tail < 0 ? 1.3 - tail * 5 : 1.3 - tail * .7;
        acceleration =
          -kk * (spring.soft.x - targetX) - damping * spring.soft.v;
        spring.soft.v += acceleration * dt;
        spring.soft.x += spring.soft.v * dt;
        spring.soft.dx = -(spring.soft.x - targetX) * 3;
      }
    }

    const bustTarget = physicsIntensity
      ? (params.breath * 3 - params.angleY * 6 + params.body * 4) * faceScale + actionLiftPx * .22
      : 0;
    const bounceAcceleration = -140 * (bounce.x - bustTarget) - 4.2 * bounce.v;
    bounce.v += bounceAcceleration * dt;
    bounce.x += bounce.v * dt;
    bounce.dy = physicsIntensity ? -(bounce.x - bustTarget) * 3 : 0;
    return params;
  }

  function deformLayer(layer: RenderLayer, params: MotionParams, elapsed: number) {
    deform(layer, params, elapsed);
    if (weightSupport?.stance) groundStandingLegs(layer.cur, layer.base, weightSupport, layer, 1 - actionAirborne);
    if (weightSupport && params.weightShift) applyWeightShift(layer.cur, weightSupport, params.weightShift);
  }

  function tick(now: number) {
    if (disposed) return;
    animationFrame = requestAnimationFrame(tick);
    // Bound catch-up when a suspended tab resumes. Sample moving targets and
    // springs together, then deform and draw just once per displayed frame.
    const elapsed = Math.max(0, Math.min(motion ? .1 : .05, (now - last) / 1000));
    last = now;
    const steps = motion ? Math.max(1, Math.ceil(elapsed * SIMULATION_HZ - 1e-7)) : 1;
    const dt = elapsed / steps;
    const profile = profileRuntime.getProfile();
    const base = resolveBasePsdMotionParameters(profile, mouthInput, motionEnabled);
    for (let step = 1; step < steps; step++) {
      advancePose(now - (steps - step) * dt * 1000, dt, profile, base);
    }
    const params = advancePose(now, dt, profile, base);
    if (camera?.transition) applyCamera(advanceCamera(camera, elapsed));

    if (regionOptions) {
      regionOptions.idleActive = motionEnabled && profile.automation.idle;
      regionOptions.actingLift = -actingLift * faceScale;
      regionOptions.actionLift = -actionLiftPx;
      regionOptions.chainFlex = livelyBlend;
    }
    // Attachments sample the host's current coarse pose, independent of paint order.
    if (hostLayers) for (const layer of hostLayers.values()) deformLayer(layer, params, elapsed);

    syncRenderViewport();
    const padX = (renderWidth - canvasWidth) * 0.5;
    const padY = (renderHeight - canvasHeight) * 0.5;
    const shaderOffsetX = viewOffsetX + padX * viewScale;
    const shaderOffsetY = viewOffsetY + padY * viewScale;

    gl.viewport(0, 0, renderWidth, renderHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    if (captureFaceInspection && faceInspection) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, faceInspection.framebuffer);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,eyeMaskFramebuffer);gl.clear(gl.COLOR_BUFFER_BIT);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.uniform2f(locRes, renderWidth, renderHeight);
    gl.uniform2f(locViewOffset, shaderOffsetX, shaderOffsetY);
    gl.uniform1f(locViewScale, viewScale);
    const moodActive = locMood && (params.foreheadShadow > .001 || params.eyeDim > .001);
    if (locMood && !moodActive) gl.uniform4f(locMood, 0, 0, 0, 0);
    drawingLayers = [];
    for (const layer of layers) {
      const alpha = fadeAlpha(layer, params, hasEyeClose, hasEyeSmile, mouthFrame.drawing, hasEyeAngry, eyeDrawings, eyeFrames);
      const drawing = layer.fade === 'eyeOpen' ? 'neutral' : layer.fade === 'eyeClose' ? 'closed'
        : layer.fade === 'eyeSmile' ? 'smile' : drawnEyeDefinitions.find(def=>def.parameter===layer.fade)?.drawing ??
          (layer.bn.startsWith('mouth_') ? layer.bn : layer.bn === 'eyebrow' ? 'brow' : '');
      if (drawing) drawingLayers.push({ name: layer.name, side: layer.side ?? '', drawing, alpha });
      if (
        alpha < 0.004 &&
        !(layer.fade === 'eyeOpen' && layer.name.startsWith('eyewhite'))
      ) {
        continue;
      }
      if (hostLayers?.get(layer.name) !== layer) deformLayer(layer, params, elapsed);
      const mesh = layer.surface ?? layer;
      if (layer.surface) {
        projectRegionSurface(layer.surface, layer.cur);
        moveRegions(layer.surface, elapsed, regionPhysics, params.detailAccessory,
          params.detailSkirt, params.detailClothLag, 2 ** ((params.secondarySettling - .5) * 1.7), params.detailOrnamentRoot, params.body,
          regionOptions);
      }
      let coordinates = mesh.cur;
      if (actionAmount) {
        // Keep the coarse pose in place for attachments drawn later in the stack.
        coordinates = actionCoordinates.get(mesh.cur) ?? new Float32Array(mesh.cur.length);
        actionCoordinates.set(mesh.cur, coordinates);
        coordinates.set(mesh.cur);
        articulated?.deformLayer(layer.name, mesh.base, coordinates);
        if (actionScaleX !== 1 || actionScaleY !== 1 || actionOffsetX || actionOffsetY) {
          for (let i = 0; i < coordinates.length; i += 2) {
            coordinates[i] = groundX + (coordinates[i] - groundX) * actionScaleX + actionOffsetX;
            coordinates[i + 1] = groundY + (coordinates[i + 1] - groundY) * actionScaleY + actionOffsetY;
          }
        }
      }
      const sampledMouth=Boolean(mouthFramebuffer&&layer.bn.startsWith('mouth_'));
      if(sampledMouth) {
        gl.bindFramebuffer(gl.FRAMEBUFFER,mouthFramebuffer);
        gl.viewport(0,0,canvasWidth*sampleScale,canvasHeight*sampleScale);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      const focusAlpha =
        focusedLayer && layer.bn !== focusedLayer ? 0.2 : 1;
      gl.uniform1f(locAlpha, alpha * focusAlpha);
      if (moodActive) {
        gl.uniform4f(locMood, moodFaceLayers.has(layer.bn) ? params.foreheadShadow : 0,
          layer.bn === 'irides' ? params.eyeDim : 0, layer.y, layer.h);
      }
      const mouthShade=layer.bn.startsWith('mouth_')&&layer.bn!=='mouth_close'&&layer.bn!=='mouth_frown'&&layer.bn!=='mouth_smile_close' ? 1-smooth((mouthFrame.progress-.05)/.28) : 0;
      gl.uniform4f(locMouthShade,mouthInk[0],mouthInk[1],mouthInk[2],mouthShade);
      const lashEye=layer.side==='L'?anchors.eyeL:layer.side==='R'?anchors.eyeR:null;
      if(layer.bn==='eyelash' && lashEye && params.lidTilt>0.0001 && params.upperLid>0.0001) {
        gl.uniform4f(locLashTrim,smooth(params.upperLid/.7)*params.lidTilt,
          ((lashEye.x0+lashEye.x1)/2-layer.x)/layer.w,(lashEye.x1-lashEye.x0)/2/layer.w,layer.side==='L'?-1:1);
      } else gl.uniform4f(locLashTrim,0,0,1,1);
      gl.bindBuffer(gl.ARRAY_BUFFER, layer.vboPos);
      gl.bufferData(gl.ARRAY_BUFFER, coordinates, gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, layer.vboUV);
      gl.vertexAttribPointer(locUV, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, layer.vboInk);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.inkVisibility, gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(locInk, 1, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER,layer.vboShade);
      gl.bufferData(gl.ARRAY_BUFFER,mesh.lidShade,gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(locShade,1,gl.FLOAT,false,0,0);
      gl.bindTexture(gl.TEXTURE_2D, layer.tex);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, layer.ibo);

      // Use fractional coverage of the deformed whites instead of a binary stencil.
      // The iris keeps its own shape and follows the same view and eye movement.
      gl.uniform1f(locUseEyeMask,layer.bn==='irides'?1:0);
      if(layer.bn==='eyewhite') {
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,layer.tex);gl.activeTexture(gl.TEXTURE0);
        gl.bindFramebuffer(gl.FRAMEBUFFER,eyeMaskFramebuffer);
        gl.viewport(0,0,canvasWidth*eyeMaskScale,canvasHeight*eyeMaskScale);
        gl.uniform1f(locAlpha,alpha);
        gl.drawElements(gl.TRIANGLES,layer.nIdx,gl.UNSIGNED_SHORT,0);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,renderWidth,renderHeight);
        gl.uniform1f(locAlpha,alpha*focusAlpha);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,eyeMaskTexture);gl.activeTexture(gl.TEXTURE0);
      }
      gl.drawElements(gl.TRIANGLES,layer.nIdx,gl.UNSIGNED_SHORT,0);
      if (captureFaceInspection && faceInspection && !sampledMouth &&
          (inspectionLayers.has(layer.bn) || layer.bn.startsWith('mouth_'))) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, faceInspection.framebuffer);
        gl.drawElements(gl.TRIANGLES, layer.nIdx, gl.UNSIGNED_SHORT, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      if(sampledMouth) {
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        gl.viewport(0,0,renderWidth,renderHeight);
        [locPos,locUV,locInk].forEach((location,i)=>{gl.bindBuffer(gl.ARRAY_BUFFER,mouthQuad[i]);gl.vertexAttribPointer(location,i===2?1:2,gl.FLOAT,false,0,0);});
        gl.bindTexture(gl.TEXTURE_2D,mouthTexture);
        gl.uniform2f(locRes,canvasWidth,canvasHeight);
        gl.uniform2f(locViewOffset,0,0);gl.uniform1f(locViewScale,1);
        gl.uniform1f(locAlpha,1);gl.uniform1f(locCut,0);gl.uniform4f(locMouthShade,0,0,0,0);
        gl.uniform2f(locResolveTexel,1/(3*canvasWidth),1/(3*canvasHeight));
        gl.disableVertexAttribArray(locShade);gl.vertexAttrib1f(locShade,0);
        gl.drawArrays(gl.TRIANGLES,0,6);
        // Copy the same resolved mouth quad, retaining its fractional coverage.
        if (captureFaceInspection && faceInspection) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, faceInspection.framebuffer);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }
        gl.enableVertexAttribArray(locShade);
        gl.uniform2f(locResolveTexel,0,0);
        gl.uniform2f(locRes,renderWidth,renderHeight);
        gl.uniform2f(locViewOffset,shaderOffsetX,shaderOffsetY);gl.uniform1f(locViewScale,viewScale);
      }
    }

    regionImpulses?.clear();
    fpsFrames += 1;
    if (now - fpsStart > 500) {
      averageFps = Math.round((fpsFrames * 1000) / (now - fpsStart));
      fpsFrames = 0;
      fpsStart = now;
    }
  }

  animationFrame = requestAnimationFrame(tick);

  return {
    runtimeKind: motion ? 'extended' : 'original',
    hasWeightShift: () => weightSupport !== null,
    hasArms: () => layers.some(layer => layer.arm && !layer.arm.front),
    hasFrontArms: () => hasFrontArms,
    hasAuthoredHem: () => layers.some(layer => layer.surface?.regions.some(binding => binding.region.material === 'hem')),
    hasHangingHeadwear: () => headwearMeshes.length > 0 || layers.some(layer => layer.bn === 'headwear' && layer.surface),
    setFaceInspectionCapture(enabled) {
      if (enabled && !faceInspection) {
        const texture = gl.createTexture(), framebuffer = gl.createFramebuffer();
        if (!texture || !framebuffer) throw new Error('Could not allocate QA face inspection.');
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvasWidth, canvasHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (!complete) { gl.deleteTexture(texture); gl.deleteFramebuffer(framebuffer); throw new Error('QA face inspection is unavailable.'); }
        faceInspection = { texture, framebuffer };
      }
      captureFaceInspection = enabled;
    },
    getFaceInspectionFrame() {
      if (!captureFaceInspection || !faceInspection) return null;
      const raw = new Uint8Array(canvasWidth * canvasHeight * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, faceInspection.framebuffer);
      gl.readPixels(0, 0, canvasWidth, canvasHeight, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const data = new Uint8ClampedArray(raw.length), stride = canvasWidth * 4;
      for (let y = 0; y < canvasHeight; y++) data.set(raw.subarray((canvasHeight - y - 1) * stride, (canvasHeight - y) * stride), y * stride);
      return { width: canvasWidth, height: canvasHeight, data };
    },
    getMouthState() {
      const { restContour, ...state } = mouthFrame;
      return { ...state, weights: { ...mouthFrame.weights },
        sampleScale:mouthFramebuffer?sampleScale:1,
        visibleDrawings: layers.filter(layer=>layer.bn.startsWith('mouth_') && layer.bn===mouthFrame.drawing).length };
    },
    setAction(id, options) {
      if (disposed || (options?.speed !== undefined && !Number.isFinite(options.speed))) return false;
      const actionId = id ?? 'none';
      if (!motion) return actionId === 'none';
      if (!availableActions.some(action => action.id === actionId)) return false;
      return motion.setAction(actionId, options?.speed);
    },
    getAvailableActions() { return disposed ? [] : availableActions.map(action => ({ ...action })); },
    setActionPaused(paused) { actionPaused = paused; },
    setVoiceMouth(value, form) {
      voiceForm = value !== null && Number.isFinite(value) && form !== undefined && Number.isFinite(form) ? clamp(form, -1, 1) : null;
      voiceMouth = value !== null && Number.isFinite(value) ? clamp(value, 0, 1) : null;
    },
    setLookTarget(target) { motion?.lookTarget.setTarget(target); },
    setTrackingInput(input, weight) {
      trackingInput = input === null ? null : {};
      const keys: (keyof TrackingInput)[] = ['angleX', 'angleY', 'angleZ', 'body', 'eyeOpenL', 'eyeOpenR', 'eyeX', 'eyeY', 'mouthOpen', 'mouthForm', 'brow'];
      if (input && trackingInput) for (const key of keys) {
        const value = input[key];
        if (value !== undefined && Number.isFinite(value)) trackingInput[key] = clamp(value, key === 'eyeOpenL' || key === 'eyeOpenR' || key === 'mouthOpen' ? 0 : -1, 1);
      }
      explicitBody = trackingInput?.body !== undefined;
      if (!explicitBody && trackingInput && input?.estimatedBody !== undefined && Number.isFinite(input.estimatedBody)) {
        trackingInput.body = clamp(input.estimatedBody, -1, 1);
      }
      trackingWeight = input && Number.isFinite(weight) ? clamp(weight, 0, 1) : 0;
    },
    setMouthOpen(value: number) {
      mouthInput = clamp(value, 0, 1);
    },
    setEyeOpen(value: number | null) {
      eyeOpenOverride = value === null ? null : clamp(value, 0, 1);
      if (eyeOpenOverride !== null) blinkT = -1;
    },
    setIntensity(value: number) {
      intensity = clamp(value, 0, 2);
    },
    setMotionTuning(value: Partial<Anime25MotionTuning>) {
      motionTuning = {
        idleScale: clamp(value.idleScale ?? motionTuning.idleScale, 0, 2),
        // Older callers set one idle scale for both the head and body.
        idleHeadScale: clamp(value.idleHeadScale ?? value.idleScale ?? motionTuning.idleHeadScale, 0, 2),
        breathScale: clamp(value.breathScale ?? motionTuning.breathScale, 0, 2),
        hairWindScale: clamp(value.hairWindScale ?? motionTuning.hairWindScale, 0, 2),
        hairAmplitudeScale: clamp(
          value.hairAmplitudeScale ?? motionTuning.hairAmplitudeScale,
          0,
          2,
        ),
        hairSoftnessScale: clamp(
          value.hairSoftnessScale ?? motionTuning.hairSoftnessScale,
          0,
          1.2,
        ),
        dragScale: clamp(value.dragScale ?? motionTuning.dragScale, 0, 2),
      };
    },
    getMotionTuning() {
      return { ...motionTuning };
    },
    setViewTransform(offsetX: number, offsetY: number, scale: number) {
      if (camera) {
        updateCamera({ offsetX, offsetY, scale }, 0);
        return;
      }
      viewOffsetX = clamp(offsetX, -canvasWidth * 2, canvasWidth * 2);
      viewOffsetY = clamp(offsetY, -canvasHeight * 2, canvasHeight * 2);
      viewScale = clamp(scale, 0.5, 2);
    },
    setCameraPreset(preset, duration) {
      if (camera && isCameraPreset(preset)) updateCamera(computeCameraPreset(preset, { canvasWidth, canvasHeight, face: anchors.face }), duration);
    },
    setCameraView(view, duration = 0) {
      updateCamera(view, duration);
    },
    getViewTransform() { return { offsetX: viewOffsetX, offsetY: viewOffsetY, scale: viewScale }; },
    setDragMotion(velocityX: number, velocityY: number, active: boolean) {
      dragInertia.active = active;
      dragInertia.targetX = active ? -clamp(velocityX, -1, 1) : 0;
      dragInertia.targetY = active ? -clamp(velocityY, -1, 1) : 0;
    },
    resetDragMotion() {
      dragInertia.x = 0;
      dragInertia.y = 0;
      dragInertia.vx = 0;
      dragInertia.vy = 0;
      dragInertia.targetX = 0;
      dragInertia.targetY = 0;
      dragInertia.active = false;
    },
    getDragMotion() {
      return { x: dragInertia.x, y: dragInertia.y };
    },
    setMotionEnabled(value: boolean) {
      motionEnabled = value;
      if (!value) {
        blinkT = -1;
        motion?.cancelExpressionReaction();
        motion?.resetOrganicIdle();
        if (actingBlink) actingBlink.pending = 0;
        randomTarget.ax = 0;
        randomTarget.ay = 0;
        randomTarget.az = 0;
        randomTarget.bd = 0;
        randomTarget.ex = 0;
        randomTarget.ey = 0;
        idle = createIdleChoreography();
      }
    },
    setMotionProfile(profile: PsdMotionProfile) {
      if (voiceMouth === null && !profile.parameters.conversationMotion && profileRuntime.getProfile().parameters.conversationMotion) {
        motion?.resetConversation();
      }
      const wasBlinkEnabled = profileRuntime.getProfile().automation.blink;
      profileRuntime.setMotionProfile(profile);
      nextRandom = 0;
      if (!profile.automation.blink) blinkT = -1;
      else if (!wasBlinkEnabled) nextBlink = performance.now() + 650;
    },
    getEyeOpen() {
      return { left: current.eyeOpenL, right: current.eyeOpenR };
    },
    setEyeExpressionTarget(values) {
      for(const side of ['L','R'] as const) {
        if(!values){eyeSlots[side].clearTarget();continue;}
        const wink=(side==='L'?values.eyeWinkL:values.eyeWinkR)??0;
        const smile=hasEyeSmile[side]?Math.max(values.eyeSmile??0,(side==='L'?values.eyeSmileL:values.eyeSmileR)??0,wink):0;
        eyeSlots[side].requestFrame({...drawnShape(values,side),smile,wink:hasEyeSmile[side]?0:wink});
      }
    },
    setActiveExpression(id) {
      motion?.setExpression(id);
      if (!motionEnabled) motion?.cancelExpressionReaction();
      if (regionOptions) regionOptions.activeExpression = id;
    },
    triggerRegionImpulse(regionId, impulse) {
      if (disposed || !regionImpulses || !regionIds?.has(regionId) || !Number.isFinite(impulse)) return false;
      const pending = regionImpulses.get(regionId) ?? 0;
      regionImpulses.set(regionId, clampRegionImpulse(pending + clampRegionImpulse(impulse)));
      return true;
    },
    getDrawingState() { return { eyes: {L:{...eyeFrames.L,drawing:eyeDrawings.L,open:current.eyeOpenL},R:{...eyeFrames.R,drawing:eyeDrawings.R,open:current.eyeOpenR}}, layers: drawingLayers.map(layer => ({ ...layer })) }; },
    getAverageFps() {
      return averageFps;
    },
    setLayerFocus(name) {
      focusedLayer = name;
    },
    getLayerFocus() {
      return focusedLayer;
    },
    pickLayersAt(canvasX, canvasY) {
      const modelX =
        (canvasX - renderWidth * 0.5 - viewOffsetX) / viewScale + canvasWidth * 0.5;
      const modelY =
        (canvasY - renderHeight * 0.5 - viewOffsetY) / viewScale + canvasHeight * 0.5;
      const matches: string[] = [];
      for (let index = layers.length - 1; index >= 0; index -= 1) {
        const layer = layers[index]!;
        if (fadeAlpha(layer, current, hasEyeClose, hasEyeSmile, mouthFrame.drawing, hasEyeAngry, eyeDrawings, eyeFrames) < 0.08) continue;
        if (!layerContainsPoint(layer, modelX, modelY)) continue;
        if (!matches.includes(layer.bn)) matches.push(layer.bn);
      }
      return matches;
    },
    getAnimationState() {
      const regionStates = new Map(layers.filter(l => l.surface).map(l => [l.name, l.surface!.regions.map(b => structuredClone(b.state))]));
      return { ...motion?.snapshot(), regionStates,
        ...(camera ? { cameraState: structuredClone(camera) } : {}),
        ...(actingBlink ? { actingBlink: { ...actingBlink }, organicBlink } : {}),
        ...(regionOptions ? { activeExpression: regionOptions.activeExpression } : {}),
        ...(regionImpulses?.size ? { regionImpulses: new Map(regionImpulses) } : {}),
        shoulderState: { ...shoulderState }, mountStates: mounts.map(mount => structuredClone(mount.state)), speechWidth, current: { ...current }, breezePhase, blinkT, nextBlink, nextRandom, mouthSelection:mouthController.getState(), eyeDrawings: { ...eyeDrawings },
        eyeSlots:{L:eyeSlots.L.getSnapshot(),R:eyeSlots.R.getSnapshot()},
        randomTarget: { ...randomTarget }, bounce: { ...bounce }, idle: structuredClone(idle),
        armSprings: new Map(layers.filter(l => l.arm).map(l => [l.name, { ...l.arm!.spring }])), armPose: { ...armPose },
        springs: new Map(layers.map(layer => [layer.name, structuredClone(layer.spr ?? [])])) };
    },
    setAnimationState(state) {
      motion?.restore(state);
      if (camera && state.cameraState) {
        camera = structuredClone(state.cameraState);
        applyCamera(camera.view);
      }
      Object.assign(shoulderState, state.shoulderState ?? { turn: 0, velocity: 0 });
      mounts.forEach((mount, i) => { mount.state = structuredClone(state.mountStates?.[i] ?? createDetailState()); });
      for (const layer of layers) {
        const saved = state.regionStates?.get(layer.name);
        layer.surface?.regions.forEach((b, i) => { if (saved?.[i]) b.state = structuredClone(saved[i]); });
      }
      if (regionOptions && state.activeExpression !== undefined) regionOptions.activeExpression = state.activeExpression;
      regionImpulses?.clear();
      for (const [id, impulse] of state.regionImpulses ?? []) {
        if (regionIds?.has(id)) regionImpulses?.set(id, impulse);
      }
      breezePhase = state.breezePhase ?? breezePhase;
      if(state.mouthSelection)mouthController.setState(state.mouthSelection);
      speechWidth = motion ? state.speechWidth ?? 0 : 0;
      if(state.eyeSlots)for(const side of ['L','R'] as const)eyeSlots[side].restore(state.eyeSlots[side]);
      else if(state.eyeDrawings)for(const side of ['L','R'] as const)eyeSlots[side].setState(state.eyeDrawings[side]);
      Object.assign(current, state.current); Object.assign(randomTarget, state.randomTarget); Object.assign(bounce, state.bounce);
      if (state.idle) idle = structuredClone(state.idle);
      if (actingBlink) Object.assign(actingBlink, state.actingBlink ?? { pending: 0, fast: false, readyAt: 0 });
      organicBlink = Boolean(motion && state.organicBlink);
      for (const layer of layers) if (layer.arm) Object.assign(layer.arm.spring, state.armSprings?.get(layer.name) ?? { angle: 0, velocity: 0 });
      Object.assign(armPose, state.armPose ?? { front: false, leaving: false, started: 0 });
      for (const layer of layers) if (layer.arm) layer.arm.visible = hasFrontArms ? layer.arm.front === armPose.front : !layer.arm.front;
      blinkT = state.blinkT; nextBlink = state.nextBlink; nextRandom = state.nextRandom;
      for (const layer of layers) {
        const springs = state.springs.get(layer.name);
        if (layer.spr && springs?.length === layer.spr.length) layer.spr.forEach((spring, i) => {
          const saved = springs[i];
          Object.assign(spring.stiff, saved.stiff);
          Object.assign(spring.soft, saved.soft);
          spring.phase = saved.phase;
          if (spring.follower && saved.follower) Object.assign(spring.follower, saved.follower);
          if (spring.tipFollower) Object.assign(spring.tipFollower, saved.tipFollower ?? createHairFollower());
          if (spring.liftFollower && saved.liftFollower) Object.assign(spring.liftFollower, saved.liftFollower);
        });
      }
      // Draw the replacement before it becomes visible; keep the current pose at dt=0.
      cancelAnimationFrame(animationFrame); last = performance.now(); tick(last);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(animationFrame);
      gl.deleteTexture(eyeMaskTexture);gl.deleteFramebuffer(eyeMaskFramebuffer);
      if (faceInspection) { gl.deleteTexture(faceInspection.texture); gl.deleteFramebuffer(faceInspection.framebuffer); }
      for (const layer of layers) gl.deleteTexture(layer.tex);
      const meshes = new Set([...layers, ...headwearMeshes.flatMap(({ original, articulated }) => [original, articulated])]);
      for (const layer of meshes) {
        gl.deleteBuffer(layer.vboPos);
        gl.deleteBuffer(layer.vboUV);
        gl.deleteBuffer(layer.vboInk);
        gl.deleteBuffer(layer.vboShade);
        gl.deleteBuffer(layer.ibo);
      }
      gl.deleteProgram(program);
      gl.deleteTexture(mouthTexture);gl.deleteFramebuffer(mouthFramebuffer);
      mouthQuad.forEach(buffer=>gl.deleteBuffer(buffer));
    },
  };
}
