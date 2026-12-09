import { detailLayers } from './rig/detailMotion';
import { expressionPresets, expressionParameterNames, expressionPresetValues, expressionPresetAvailability, isExpressionId } from '../../src/expressionPresets.mjs';
import type { ExpressionId } from '../../src/motionRegions.mjs';
import { expressionRequestGroups, expressionGroupState, selectedExpressionArtwork, expressionFlowRequest, expressionArtworkLabel } from '../../src/expressionFlow.mjs';
import { requestedExpressions } from '../../src/expressions.mjs';
import { expressionShortcut } from './expressionShortcuts.mjs';
import { installVoiceControls } from './voice/controls';
import { createLivePublisher } from './live/publisher';
import { installStreamControls } from './live/controls';
import { installExpressionRemoteControls } from './live/expressionRemote';
import { createExpressionTransition } from './expressionTransition.mjs';
import { installCameraControls } from './tracking/controls';
import { detectAnime25RigFromBuffer, type Anime25RigResult } from './rig/anime25Rig';
import { createAvatarRuntime, type AvatarRuntimeKind } from './rig/avatarRuntime';
import { builtinActions } from './rig/actionLoop';
import { isCameraPreset, type CameraPreset } from './rig/cameraFraming';
import { installPointerLook } from './pointerLook';
import {
  DEFAULT_ANIME25_MOTION_TUNING,
  type Anime25MotionTuning,
  type Anime25RigAvatar,
  type AvatarTrackingInput,
} from './rig/anime25Renderer';
import {
  createDefaultPsdMotionProfile,
  DEFAULT_AVATAR_RUNTIME,
  isExtendedMotionGroup,
  readStoredPsdMotionProfile, saveStoredPsdMotionProfile, sha256Hex,
  DEFAULT_PSD_MOTION_PARAMETERS,
  PSD_MOTION_PARAMETER_DEFINITIONS,
  type PsdMotionParameterDefinition,
  type PsdMotionParameterGroup,
  type PsdMotionParameterName,
  type PsdMotionParameters,
  type PsdMotionProfile,
} from './psdMotionProfile';
import {
  buildReorderedPsd,
  editedPsdFileName,
  inspectEditablePsd,
  layerLabel,
  type EditablePsdLayer,
} from './psdLayerEditor';

type QaMode = 'static' | 'physics' | 'idle-physics';
type MotionPreset = 'calm' | 'standard' | 'active' | 'custom';
type WorkspaceMode = 'motion' | 'layers' | 'camera';
type UiMotionTuning = Anime25MotionTuning & { intensity: number };

interface GeneratedPsd {
  id: string;
  name: string;
  url: string;
  createdAt: string;
  state: string;
  productionReady: boolean | null;
  bytes: number;
  jobId: string | null;
}

interface RigQaApi {
  setRuntimeKind: (kind: AvatarRuntimeKind) => void;
  getRuntimeKind: () => AvatarRuntimeKind | null;
  setFaceInspectionCapture: (enabled: boolean) => void;
  getFaceInspectionFrame: () => ReturnType<Anime25RigAvatar['getFaceInspectionFrame']>;
  getDrawingState: () => ReturnType<Anime25RigAvatar['getDrawingState']> | null;
  setVoiceMouth: (value: number | null) => void;
  getMouthState: () => ReturnType<Anime25RigAvatar['getMouthState']> | null;
  getVoiceState: () => { state: string; active: boolean; liveTracks: number };
  setLiveEnabled: (enabled: boolean) => void;
  setTrackingInput: (input: AvatarTrackingInput | null, weight: number) => void;
  getCameraState: () => { state: string; active: boolean; liveTracks: number };
  ready: boolean;
  error: string | null;
  summary: unknown;
  anchors: Record<string, unknown>;
  setState: (eyeOpen: number, mouthOpen: number, expressions?: Partial<PsdMotionParameters>) => void;
  setExpression: (id: string) => void;
  setMode: (mode: QaMode) => void;
  setAutoBlink: (enabled: boolean) => void;
  getAutoBlink: () => boolean;
  getEyeOpen: () => { left: number; right: number };
  setLabel: (phase: string, detail?: string, progress?: number) => void;
  setBackground: (mode: 'checker' | 'solid') => void;
  setViewTransform: (offsetX: number, offsetY: number, scale: number) => void;
  getViewTransform: () => { offsetX: number; offsetY: number; scale: number };
  getDragMotion: () => { x: number; y: number };
  setMotionTuning: (value: Partial<UiMotionTuning>) => void;
  getMotionTuning: () => UiMotionTuning;
  setProfileParameter: (name: PsdMotionParameterName, value: number) => void;
  getProfileParameters: () => PsdMotionParameters;
  resetProfileParameters: () => void;
  getAverageFps: () => number;
  setWorkspaceMode: (mode: WorkspaceMode) => void;
  setLayerProcessingPreview: (active: boolean) => Promise<void>;
  getLayerEditorState: () => {
    mode: WorkspaceMode;
    originalOrder: string[];
    currentOrder: string[];
    selectedLayer: string | null;
    layerFocus: string | null;
    dirty: boolean;
    showingOriginal: boolean;
  };
}

declare global {
  interface Window { rigQa: RigQaApi; }
}

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`QA harness DOM is missing ${selector}.`);
  return element;
}

const canvas = requireElement<HTMLCanvasElement>('#rig-canvas');
const stage = requireElement<HTMLElement>('.stage');
const controlPanel = requireElement<HTMLElement>('.control-panel');
const modelNode = requireElement<HTMLElement>('#model-name');
const phaseNode = requireElement<HTMLElement>('#phase');
const detailNode = requireElement<HTMLElement>('#detail');
const progressNode = requireElement<HTMLElement>('#progress');
const progressTrack = requireElement<HTMLElement>('.track');
const statusNode = requireElement<HTMLElement>('#status');
const reportNode = requireElement<HTMLElement>('#report');
const generatedPsdSelect = requireElement<HTMLSelectElement>('#generated-psd-select');
const generatedPsdRefresh = requireElement<HTMLButtonElement>('#generated-psd-refresh');
const generatedPsdOpenFolder = requireElement<HTMLButtonElement>('#generated-psd-open-folder');
const generatedPsdNote = requireElement<HTMLElement>('#generated-psd-note');
const expressionRequestControl = requireElement<HTMLDetailsElement>('#expression-request-control');
const expressionRequestCopy = requireElement<HTMLButtonElement>('#expression-request-copy');
const expressionRequestStatus = requireElement<HTMLElement>('#expression-request-status');
const expressionRequestSummary = requireElement<HTMLElement>('#expression-request-summary');
const expressionRequestBody = requireElement<HTMLElement>('#expression-request-body');
const expressionRequestDisclosure = requireElement<HTMLElement>('#expression-request-disclosure');
const expressionRecipientButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-recipient]')];
const expressionChoicesContainer = requireElement<HTMLElement>('#expression-choices');
const expressionChoicesControl = requireElement<HTMLDetailsElement>('#expression-choices-control');
const expressionChoicesSummary = requireElement<HTMLElement>('#expression-choices-summary');
for (const group of expressionRequestGroups) {
  const row=document.createElement('div');row.className='expression-request-choice';
  const title=document.createElement('strong'),description=document.createElement('small'),status=document.createElement('small');
  title.textContent=group.label;description.textContent=group.parts.map(expressionArtworkLabel).join('・');
  status.dataset.expressionGroupStatus=group.id;status.className='expression-group-status';
  const choiceLabel=document.createElement('label'),choice=document.createElement('input');choiceLabel.className='camera-check';
  choice.type='checkbox';choice.dataset.expressionChoice=group.id;choiceLabel.append(choice,'足りない絵を作ってもらう');
  const redrawLabel=document.createElement('label'),redraw=document.createElement('input');redrawLabel.className='camera-check';
  redraw.type='checkbox';redraw.dataset.expressionRedraw=group.id;redrawLabel.append(redraw,'作り直す');
  const noteLabel=document.createElement('label'),note=document.createElement('input');noteLabel.className='expression-redraw-note';
  note.type='text';note.maxLength=300;note.dataset.expressionNote=group.id;note.placeholder='例：もう少し静かな怒りに';
  noteLabel.append('作り直すときの希望（任意）',note);
  row.append(title,description,status,choiceLabel,redrawLabel,noteLabel);expressionChoicesContainer.append(row);
}
const expressionChoices = [...document.querySelectorAll<HTMLInputElement>('[data-expression-choice]')];
const expressionRedrawChoices = [...document.querySelectorAll<HTMLInputElement>('[data-expression-redraw]')];
const expressionNotes = [...document.querySelectorAll<HTMLInputElement>('[data-expression-note]')];
const selectedGroupIds = () => expressionChoices.filter(choice=>choice.checked && !choice.disabled).map(choice=>choice.dataset.expressionChoice!);
const redrawGroupIds = () => expressionRedrawChoices.filter(choice=>choice.checked && !choice.disabled).map(choice=>choice.dataset.expressionRedraw!);
const selectedExpressions = () => selectedExpressionArtwork(selectedGroupIds(),avatarParts,redrawGroupIds());
let expressionChoicesSource = '';
const expressionRecipientSteps = [...document.querySelectorAll<HTMLElement>('[data-recipient-steps]')];
const startRequestCopy = requireElement<HTMLButtonElement>('#start-request-copy');
const startRequestStatus = requireElement<HTMLElement>('#start-request-status');
const startRecipientButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-start-recipient]')];
const startRecipientNames = [...document.querySelectorAll<HTMLElement>('[data-start-recipient-name]')];
type ExpressionRecipient = 'codex' | 'claude';
// One saved choice serves both the new-conversion request and the expression request.
const EXPRESSION_RECIPIENT_KEY = 'still2rig-psd-expression-recipient';
let expressionRequestSource: 'none' | 'local' | 'generated' = 'none';
let expressionRecipient: ExpressionRecipient = readExpressionRecipient();

const psdFileInput = requireElement<HTMLInputElement>('#psd-file-input');
const dropOverlay = requireElement<HTMLElement>('#drop-overlay');
const motionTab = requireElement<HTMLButtonElement>('#motion-tab');
const layerEditTab = requireElement<HTMLButtonElement>('#layer-edit-tab');
const cameraTab = requireElement<HTMLButtonElement>('#camera-tab');
const cameraPanel = requireElement<HTMLElement>('#camera-panel');
const cameraActiveIndicator = requireElement<HTMLElement>('#camera-active-indicator');
const motionCameraConflict = requireElement<HTMLElement>('#motion-camera-conflict');
const motionPanel = requireElement<HTMLElement>('#motion-panel');
const actionButtons = requireElement<HTMLElement>('#action-buttons');
const actionSpeedInput = requireElement<HTMLInputElement>('#action-speed');
const actionSpeedValue = requireElement<HTMLOutputElement>('#action-speed-value');
let selectedAction = 'none', actionSpeed = 1;
const layerEditPanel = requireElement<HTMLElement>('#layer-edit-panel');
const layerEditorUnavailable = requireElement<HTMLElement>('#layer-editor-unavailable');
const layerEditorContent = requireElement<HTMLElement>('#layer-editor-content');
const commonFixes = requireElement<HTMLElement>('#common-fixes');
const commonFixesList = requireElement<HTMLElement>('#common-fixes-list');
const selectedLayerCard = requireElement<HTMLElement>('#selected-layer-card');
const selectedLayerName = requireElement<HTMLElement>('#selected-layer-name');
const selectedLayerHelp = requireElement<HTMLElement>('#selected-layer-help');
const moveLayerFront = requireElement<HTMLButtonElement>('#move-layer-front');
const moveLayerBack = requireElement<HTMLButtonElement>('#move-layer-back');
const openLayerList = requireElement<HTMLButtonElement>('#open-layer-list');
const beforeAfterToggle = requireElement<HTMLButtonElement>('#before-after-toggle');
const layerOrderDetails = requireElement<HTMLDetailsElement>('#layer-order-details');
const layerOrderList = requireElement<HTMLOListElement>('#layer-order-list');
const layerOrderCount = requireElement<HTMLElement>('#layer-order-count');
const layerOrderTouchNotice = requireElement<HTMLElement>('#layer-order-touch-notice');
const undoLayerEdit = requireElement<HTMLButtonElement>('#undo-layer-edit');
const resetLayerEdit = requireElement<HTMLButtonElement>('#reset-layer-edit');
const layerWarning = requireElement<HTMLElement>('#layer-warning');
const layerSaveFile = requireElement<HTMLElement>('#layer-save-file');
const saveLayerEdit = requireElement<HTMLButtonElement>('#save-layer-edit');
const layerEditStatus = requireElement<HTMLElement>('#layer-edit-status');
const layerEditLiveRegion = requireElement<HTMLElement>('#layer-edit-live-region');
const previewModeBadge = requireElement<HTMLElement>('#preview-mode-badge');
const selectedPartBadge = requireElement<HTMLElement>('#selected-part-badge');
const canvasSelectionMarker = requireElement<HTMLElement>('#canvas-selection-marker');
const canvasPickMenu = requireElement<HTMLElement>('#canvas-pick-menu');
const canvasPickTitle = requireElement<HTMLElement>('#canvas-pick-title');
const canvasPickCopy = requireElement<HTMLElement>('#canvas-pick-copy');
const canvasPickOptions = requireElement<HTMLElement>('#canvas-pick-options');
const layerProcessingOverlay = requireElement<HTMLElement>('#layer-processing-overlay');
const layerProcessingTitle = requireElement<HTMLElement>('#layer-processing-title');
const layerProcessingDetail = requireElement<HTMLElement>('#layer-processing-detail');
const eyeControl = requireElement<HTMLInputElement>('#eye-control');
const mouthControl = requireElement<HTMLInputElement>('#mouth-control');
const eyeValue = requireElement<HTMLOutputElement>('#eye-value');
const mouthValue = requireElement<HTMLOutputElement>('#mouth-value');
const blinkToggle = requireElement<HTMLButtonElement>('#blink-toggle');
const blinkValue = requireElement<HTMLOutputElement>('#blink-value');
const zoomControl = requireElement<HTMLInputElement>('#zoom-control');
const zoomValue = requireElement<HTMLOutputElement>('#zoom-value');
const viewReset = requireElement<HTMLButtonElement>('#view-reset');
const cameraButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-camera-preset]')];
const moodButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-mood-effect]')];
const modeButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-mode]')];
const hairModeButton = requireElement<HTMLButtonElement>('[data-mode="physics"]');
const hairPreviewNote = requireElement<HTMLElement>('#hair-preview-note');
const presetButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-motion-preset]')];
const lookButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-look]')];
const pointerLook = requireElement<HTMLInputElement>('#pointer-look');
const conversationToggle = requireElement<HTMLButtonElement>('#conversation-motion-toggle');
const detailToggle = requireElement<HTMLButtonElement>('#detail-motion-toggle');
const runtimeSelect = requireElement<HTMLSelectElement>('#avatar-runtime');
const saveDetail = requireElement<HTMLButtonElement>('#save-detail-motion');
const detailStatus = requireElement<HTMLElement>('#detail-motion-status');
const extendedDefinitions = PSD_MOTION_PARAMETER_DEFINITIONS.filter(definition => isExtendedMotionGroup(definition.group));
let detailModelHash = '';
function detailStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
const tuningPresetValue = requireElement<HTMLOutputElement>('#tuning-preset-value');
const tuningInputIds = [
  'motion-intensity',
  'idle-scale',
  'idle-head-scale',
  'breath-scale',
  'hair-wind-scale',
  'hair-amplitude-scale',
  'hair-softness-scale',
  'drag-scale',
] as const;
type TuningInputId = (typeof tuningInputIds)[number];
const tuningInputs = Object.fromEntries(
  tuningInputIds.map((id) => [id, requireElement<HTMLInputElement>(`#${id}`)]),
) as Record<TuningInputId, HTMLInputElement>;
const tuningOutputs = Object.fromEntries(
  tuningInputIds.map((id) => [id, requireElement<HTMLOutputElement>(`#${id}-value`)]),
) as Record<TuningInputId, HTMLOutputElement>;
const demoStart = requireElement<HTMLButtonElement>('#demo-start');
const demoStop = requireElement<HTMLButtonElement>('#demo-stop');
const advancedParameterGroups = requireElement<HTMLElement>('#advanced-parameter-groups');
const advancedReset = requireElement<HTMLButtonElement>('#advanced-reset');

if (presetButtons.length !== 3) {
  throw new Error('QA harness DOM is incomplete.');
}

let avatar: Anime25RigAvatar | null = null;
let activeRig: Anime25RigResult | null = null;
let avatarParts = new Set<string>();
let cameraControls: ReturnType<typeof installCameraControls> | null = null;
let cameraActive = false;
let voiceControls: ReturnType<typeof installVoiceControls> | null = null;
let voiceActive = false;
let voiceMouth: number | null = null;
let liveInput: AvatarTrackingInput | null = null;
let liveWeight = 0;
let liveLookTarget: { x: number; y: number } | null = null;
let livePublisher: ReturnType<typeof createLivePublisher> | null = null;
let expressionRemote: ReturnType<typeof installExpressionRemoteControls> | null = null;
let streamControls: ReturnType<typeof installStreamControls> | null = null;
let generatedPsds: GeneratedPsd[] = [];
let eyeOpen = 1;
let mouthOpen = 0;
let autoBlinkEnabled = true;
let demoToken = 0;
let loadToken = 0;
let currentMode: QaMode = 'static';
let currentPreset: MotionPreset = 'standard';
let motionTuning: UiMotionTuning = {
  intensity: 1,
  ...DEFAULT_ANIME25_MOTION_TUNING,
};
let profileParameters: PsdMotionParameters = createDefaultPsdMotionProfile().parameters;
let viewOffsetX = 0;
let viewOffsetY = 0;
const DEFAULT_VIEW_SCALE = 0.9;
let viewScale = DEFAULT_VIEW_SCALE;
let cameraPreset: CameraPreset | null = 'full';
let cameraFrame = 0;
let dragState: {
  pointerId: number;
  pointerType: string;
  startClientX: number;
  startClientY: number;
  clientX: number;
  clientY: number;
  time: number;
  moved: boolean;
} | null = null;
let workspaceMode: WorkspaceMode = 'motion';
let sourcePsdBuffer: ArrayBuffer | null = null;
let sourcePsdFileName = '';
let editableLayers: EditablePsdLayer[] = [];
let originalLayerOrder: string[] = [];
let currentLayerOrder: string[] = [];
let savedLayerOrderSignature = '';
let selectedLayerId: string | null = null;
let layerEditHistory: string[][] = [];
let editedPreviewBuffer: ArrayBuffer | null = null;
let showingOriginal = false;
let layerEditBusy = false;
let layerFocusTimer: number | null = null;
let layerProcessingActive = false;
let layerProcessingStartedAt = 0;
let draggedLayerId: string | null = null;
let layerTouchNoticeTimer: number | null = null;
let activeGeneratedPsdId = '';

const layerDropIndicator = document.createElement('li');
layerDropIndicator.className = 'layer-drop-indicator';
layerDropIndicator.setAttribute('aria-hidden', 'true');
const layerDropIndicatorLabel = document.createElement('span');
layerDropIndicatorLabel.textContent = 'ここに移動';
layerDropIndicator.append(layerDropIndicatorLabel);

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

const MOTION_PRESETS: Record<Exclude<MotionPreset, 'custom'>, UiMotionTuning> = {
  calm: {
    intensity: 0.65,
    idleScale: 0.6,
    idleHeadScale: 0.6,
    breathScale: 0.75,
    hairWindScale: 0.5,
    hairAmplitudeScale: 0.65,
    hairSoftnessScale: 0.7,
    dragScale: 0.7,
  },
  standard: {
    intensity: 1,
    ...DEFAULT_ANIME25_MOTION_TUNING,
  },
  active: {
    intensity: 1.15,
    idleScale: 1.35,
    idleHeadScale: 1.35,
    breathScale: 1.3,
    hairWindScale: .75,
    hairAmplitudeScale: 1.25,
    hairSoftnessScale: 1,
    dragScale: 1.25,
  },
};

const ORIGINAL_ACTIVE_TUNING: UiMotionTuning = {
  intensity: 1.15, idleScale: 1.15, idleHeadScale: 1.15, breathScale: 1.1, hairWindScale: 1.2,
  hairAmplitudeScale: 1.15, hairSoftnessScale: 1.05, dragScale: 1.15,
};
const PRESET_POSE_STRENGTH = { calm: .75, standard: 1, active: 1.5 };

function motionPresetTuning(preset: keyof typeof MOTION_PRESETS, kind?: AvatarRuntimeKind): UiMotionTuning {
  return preset === 'active' && kind === 'original' ? ORIGINAL_ACTIVE_TUNING : MOTION_PRESETS[preset];
}

const PRESET_LABELS: Record<MotionPreset, string> = {
  calm: 'おだやか',
  standard: '標準',
  active: 'よく動く',
  custom: 'カスタム',
};

const tuningKeys: Record<TuningInputId, keyof UiMotionTuning> = {
  'motion-intensity': 'intensity',
  'idle-scale': 'idleScale',
  'idle-head-scale': 'idleHeadScale',
  'breath-scale': 'breathScale',
  'hair-wind-scale': 'hairWindScale',
  'hair-amplitude-scale': 'hairAmplitudeScale',
  'hair-softness-scale': 'hairSoftnessScale',
  'drag-scale': 'dragScale',
};

const PARAMETER_GROUP_LABELS: Record<PsdMotionParameterGroup, string> = {
  style: 'キャラクターの動き方',
  pose: '重心',
  face: '姿勢・上半身',
  eyes: '目・眉',
  mouth: '口',
  physics: '髪・胸元',
  detail: '髪・服・体の細かな揺れ',
};

const PARAMETER_LABELS: Partial<Record<PsdMotionParameterName, string>> = {
  angleX: '顔の左右向き',
  angleY: '顔の上下向き',
  angleZ: '顔の傾き',
  body: '上半身の傾き',
  armY: '腕の上げ下げ',
  armFront: '手を体の前で重ねる',
  armPos: '腕の位置',
  eyeSmile: '笑い目',
  eyeSmileL: '左目の笑い目',
  eyeSmileR: '右目の笑い目',
  browWorry: '困り眉',
  browAngry: '怒り眉',
  browFlat: '眉を平らにする',
  upperLid: '上まぶたを下げる',
  lidTilt: 'まぶたの傾き',
  eyeWide: '目を見開く',
  eyeNarrow: '下まぶたを上げる',
  eyeAngry: '怒った目元',
  eyeSad: '悲しい目元',
  eyeSurprised: '驚いた目元',
  eyeShy: '照れた目元',
  eyeFlustered: '焦った目元',
  eyeHalf: 'ジト目',
  mouthFrown: '口角を下げた閉じ口',
  eyeWinkL: '左目を閉じる',
  eyeWinkR: '右目を閉じる',
  blush: '頬の赤らみ',
  tears: '涙',
  sweat: '汗',
  angerMark: '怒りマーク',
  eyeOpenL: '左目の開き',
  eyeOpenR: '右目の開き',
  eyeX: '視線の左右',
  eyeY: '視線の上下',
  irisScale: '瞳の大きさ',
  eyeEase: '目の変形の滑らかさ',
  eyeCY: '目の中心位置',
  eyeCAng: '目の傾き',
  eyeScaleL: '左目の大きさ',
  eyeScaleR: '右目の大きさ',
  brow: '眉の高さ',
  browAngL: '左眉の角度',
  browAngR: '右眉の角度',
  browAngSym: '眉の対称角度',
  mouthOpen: '口の開き',
  mouthForm: '口角',
  mouthLaugh: '笑った口',
  mouthRound: '丸く開いた口',
  mouthCY: '口の中心位置',
  mouthEase: '口の変形の滑らかさ',
  mouthCAng: '口の傾き',
  mouthScale: '口の大きさ',
  physAmp: '髪全体の揺れ幅',
  soft: '髪全体の柔らかさ',
  fhAmp: '前髪の揺れ幅',
  fhSoft: '前髪の柔らかさ',
  bangL: '左前髪の位置',
  bangC: '中央前髪の位置',
  bangR: '右前髪の位置',
  bust: '胸元の揺れ幅',
  bustY: '胸元の中心位置',
};

const BASIC_PARAMETER_KEYS = new Set<PsdMotionParameterName>([
  'eyeOpenL',
  'eyeOpenR',
  'mouthOpen',
]);

interface AdvancedParameterControl {
  definition: PsdMotionParameterDefinition;
  range: HTMLInputElement;
  number: HTMLInputElement;
  unavailable: HTMLElement;
}

const advancedControls = new Map<PsdMotionParameterName, AdvancedParameterControl>();

function formatParameterValue(value: number, step: number): string {
  const decimals = String(step).split('.')[1]?.length ?? 0;
  return value.toFixed(decimals);
}

function normalizeParameterValue(
  definition: PsdMotionParameterDefinition,
  value: number,
): number {
  const clamped = clampValue(
    Number.isFinite(value) ? value : DEFAULT_PSD_MOTION_PARAMETERS[definition.key],
    definition.min,
    definition.max,
  );
  const steps = Math.round((clamped - definition.min) / definition.step);
  return Number((definition.min + steps * definition.step).toFixed(6));
}

function syncAdvancedParameterControl(name: PsdMotionParameterName): void {
  const control = advancedControls.get(name);
  if (!control) return;
  const formatted = formatParameterValue(
    profileParameters[name],
    control.definition.step,
  );
  control.range.value = formatted;
  control.number.value = formatted;
  if (name === 'foreheadShadow' || name === 'eyeDim') {
    moodButtons.find(button => button.dataset.moodEffect === name)?.setAttribute('aria-pressed', String(profileParameters[name] > 0));
  }
}

let expressionAnimation = 0;
const expressionTransition = createExpressionTransition(expressionParameterNames);
let selectedExpressionId: ExpressionId | null = 'neutral';
function stopExpressionTransition(): void {
  cancelAnimationFrame(expressionAnimation);
  expressionTransition.cancel();
}
function advanceExpression(now: number): void {
  const values = expressionTransition.sample(now);
  if (!values) return;
  for (const name of expressionParameterNames) {
    const key = name as PsdMotionParameterName;
    profileParameters[key] = values[key];
    syncAdvancedParameterControl(key);
  }
  applyAvatarMotionMode(currentMode);
}
function syncExpressionSelection(id: ExpressionId | null): void {
  selectedExpressionId = id;
  avatar?.setActiveExpression(id ?? 'neutral');
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-expression-preset]')) {
    button.setAttribute('aria-pressed', String(button.dataset.expressionPreset === id));
  }
  requireElement<HTMLElement>('#expression-status').textContent =
    expressionPresets.find(item => item.id === id)?.label ?? '自分で調整中';
}

function selectExpression(id: string): void {
  if (!isExpressionId(id) || !expressionPresetAvailability(id, avatarParts).available || selectedExpressionId === id) return;
  const began = performance.now();
  // Retarget from the current wall-clock value, even if no animation frame ran.
  advanceExpression(began);
  cancelAnimationFrame(expressionAnimation);
  const values = expressionPresetValues(id, avatarParts);
  avatar?.setEyeExpressionTarget(values);
  expressionTransition.start({ ...profileParameters }, values, began);
  syncExpressionSelection(id);
  void livePublisher?.orderChanged();
  const advance = (now: number) => {
    advanceExpression(now);
    if (expressionTransition.active()) expressionAnimation = requestAnimationFrame(advance);
  };
  expressionAnimation = requestAnimationFrame(advance);
}

function applyProfileParameter(
  definition: PsdMotionParameterDefinition,
  value: number,
  announce = true,
): void {
  if (expressionParameterNames.includes(definition.key)) {
    stopExpressionTransition();
    avatar?.setEyeExpressionTarget(null);
    syncExpressionSelection(null);
  }
  profileParameters = {
    ...profileParameters,
    [definition.key]: normalizeParameterValue(definition, value),
  };
  syncAdvancedParameterControl(definition.key);
  applyAvatarMotionMode(currentMode);
  if (definition.key === 'foreheadShadow' || definition.key === 'eyeDim') void livePublisher?.orderChanged();
  if (announce) {
    api.setLabel(
      '細かい設定を変更',
      `${PARAMETER_LABELS[definition.key] ?? definition.label}を${formatParameterValue(profileParameters[definition.key], definition.step)}に設定しました。`,
      0,
    );
  }
}

function resetAdvancedProfileParameters(): void {
  stopExpressionTransition();
  avatar?.setEyeExpressionTarget(null);
  syncExpressionSelection('neutral');
  profileParameters = createDefaultPsdMotionProfile(avatar?.runtimeKind).parameters;
  for (const name of advancedControls.keys()) syncAdvancedParameterControl(name);
  applyAvatarMotionMode(currentMode);
  void livePublisher?.orderChanged();
  api.setLabel('細かい設定を元に戻しました', 'すべて最初の値に戻しました。', 0);
}

function createAdvancedParameterControls(): void {
  const hairTiming = requireElement<HTMLElement>('#hair-timing-controls');
  const defaults = createDefaultPsdMotionProfile('extended').parameters;
  const definitions = PSD_MOTION_PARAMETER_DEFINITIONS.filter(
    (definition) => !BASIC_PARAMETER_KEYS.has(definition.key) && !definition.hidden,
  );
  for (const group of ['style', 'pose', 'detail', 'face', 'eyes', 'mouth', 'physics'] as const) {
    const groupDefinitions = definitions.filter((definition) => definition.group === group);
    const details = document.createElement('details');
    details.className = 'parameter-group';
    if (isExtendedMotionGroup(group)) {
      details.dataset.extendedOnly = '';
      details.hidden = true;
    }
    details.dataset.parameterGroup = group;
    const summary = document.createElement('summary');
    const label = document.createElement('span');
    label.textContent = PARAMETER_GROUP_LABELS[group];
    const count = document.createElement('span');
    count.className = 'parameter-count';
    summary.append(label, count);
    const grid = document.createElement('div');
    grid.className = 'parameter-grid';
    for (const definition of groupDefinitions) {
      const item = document.createElement('label');
      item.className = 'advanced-item';
      if (definition.key === 'armY' || definition.key === 'armPos' || definition.key === 'armFront') item.dataset.originalOnly = definition.key;
      const heading = document.createElement('span');
      heading.className = 'field-head';
      const name = document.createElement('span');
      name.textContent = PARAMETER_LABELS[definition.key] ?? definition.label;
      const defaultValue = document.createElement('span');
      defaultValue.className = 'parameter-default';
      defaultValue.textContent = `最初の値 ${formatParameterValue(defaults[definition.key], definition.step)}`;
      heading.append(name, defaultValue);
      const inputRow = document.createElement('span');
      inputRow.className = 'parameter-input-row';
      const range = document.createElement('input');
      range.type = 'range';
      range.id = `parameter-${definition.key}`;
      range.min = String(definition.min);
      range.max = String(definition.max);
      range.step = String(definition.step);
      const number = document.createElement('input');
      number.type = 'number';
      number.id = `parameter-${definition.key}-number`;
      number.className = 'parameter-number';
      number.min = String(definition.min);
      number.max = String(definition.max);
      number.step = String(definition.step);
      number.setAttribute('aria-label', `${name.textContent}の数値`);
      const unavailable = document.createElement('span');
      unavailable.className = 'tuning-note';
      unavailable.id = `parameter-${definition.key}-reason`;
      unavailable.hidden = true;
      range.setAttribute('aria-describedby', unavailable.id);
      number.setAttribute('aria-describedby', unavailable.id);
      advancedControls.set(definition.key, { definition, range, number, unavailable });
      syncAdvancedParameterControl(definition.key);
      const update = (input: HTMLInputElement) => {
        cancelDemo();
        applyProfileParameter(definition, Number(input.value));
      };
      range.addEventListener('input', () => update(range));
      number.addEventListener('change', () => update(number));
      inputRow.append(range, number);
      item.htmlFor = range.id;
      item.append(heading, inputRow, unavailable);
      if (definition.key === 'lidTilt') {
        const help = document.createElement('span'); help.className = 'tuning-note';
        help.textContent = '＋で目頭、−で目尻を下げます。'; item.append(help);
      }
      if (definition.key === 'hairPeriodSeconds' || definition.key === 'hairAfterMotion') hairTiming.append(item);
      else grid.append(item);
    }
    details.append(summary, grid);
    advancedParameterGroups.append(details);
  }
  syncRuntimeControls(DEFAULT_AVATAR_RUNTIME);
}

function clampValue(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function layerOrderSignature(order: readonly string[]): string {
  return order.join('\n');
}

function hasUnsavedLayerChanges(): boolean {
  return (
    currentLayerOrder.length > 0 &&
    layerOrderSignature(currentLayerOrder) !== savedLayerOrderSignature
  );
}

function selectedEditableLayer(): EditablePsdLayer | null {
  return editableLayers.find((layer) => layer.id === selectedLayerId) ?? null;
}

function editableLayerByName(name: string): EditablePsdLayer | null {
  const normalized = name.toLowerCase();
  return (
    editableLayers.find((layer) => layer.name.toLowerCase() === normalized) ?? null
  );
}

function layerSymbol(name: string): string {
  const normalized = name.toLowerCase();
  if (normalized.includes('hair')) return '⌁';
  if (normalized.includes('eye') || normalized === 'irides') return '◉';
  if (normalized.includes('mouth')) return '◡';
  if (normalized === 'handwear') return '✦';
  if (normalized.includes('wear')) return '◇';
  if (normalized === 'face') return '○';
  return '◆';
}

function announceLayerEdit(message: string): void {
  layerEditStatus.dataset.state = '';
  layerEditStatus.textContent = message;
  layerEditLiveRegion.textContent = '';
  window.setTimeout(() => {
    layerEditLiveRegion.textContent = message;
  }, 20);
}

function waitForAnimationFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

function syncLayerProcessingBounds(): void {
  const canvasRect = canvas.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  layerProcessingOverlay.style.left = `${canvasRect.left - stageRect.left}px`;
  layerProcessingOverlay.style.top = `${canvasRect.top - stageRect.top}px`;
  layerProcessingOverlay.style.width = `${canvasRect.width}px`;
  layerProcessingOverlay.style.height = `${canvasRect.height}px`;
}

async function beginLayerProcessing(title: string, detail: string): Promise<void> {
  layerProcessingActive = true;
  layerProcessingStartedAt = performance.now();
  layerProcessingTitle.textContent = title;
  layerProcessingDetail.textContent = detail;
  syncLayerProcessingBounds();
  document.body.dataset.layerProcessing = 'true';
  layerProcessingOverlay.setAttribute('aria-hidden', 'false');
  canvas.setAttribute('aria-busy', 'true');
  stage.setAttribute('aria-busy', 'true');
  await waitForAnimationFrame();
  await waitForAnimationFrame();
}

async function updateLayerProcessing(title: string, detail: string): Promise<void> {
  if (!layerProcessingActive) return;
  layerProcessingTitle.textContent = title;
  layerProcessingDetail.textContent = detail;
  await waitForAnimationFrame();
}

async function finishLayerProcessing(): Promise<void> {
  if (!layerProcessingActive) return;
  const wasLongEnoughToShow = performance.now() - layerProcessingStartedAt >= 180;
  if (wasLongEnoughToShow) {
    await waitForAnimationFrame();
    await delay(140);
  }
  layerProcessingActive = false;
  document.body.dataset.layerProcessing = 'false';
  layerProcessingOverlay.setAttribute('aria-hidden', 'true');
  canvas.setAttribute('aria-busy', 'false');
  stage.setAttribute('aria-busy', 'false');
}

function clearLayerFocus(): void {
  if (layerFocusTimer !== null) {
    window.clearTimeout(layerFocusTimer);
    layerFocusTimer = null;
  }
  avatar?.setLayerFocus(null);
}

function flashLayerFocus(name: string): void {
  clearLayerFocus();
  const focusedAvatar = avatar;
  if (!focusedAvatar) return;
  focusedAvatar.setLayerFocus(name);
  layerFocusTimer = window.setTimeout(() => {
    focusedAvatar.setLayerFocus(null);
    layerFocusTimer = null;
  }, 800);
}

function hideCanvasPickMenu(hideMarker = false): void {
  canvasPickMenu.hidden = true;
  canvasPickOptions.replaceChildren();
  if (hideMarker) canvasSelectionMarker.hidden = true;
}

function positionCanvasFeedback(clientX: number, clientY: number): void {
  const stageRect = stage.getBoundingClientRect();
  const canvasRect = canvas.getBoundingClientRect();
  const markerX = clampValue(clientX - stageRect.left, canvasRect.left - stageRect.left, canvasRect.right - stageRect.left);
  const markerY = clampValue(clientY - stageRect.top, canvasRect.top - stageRect.top, canvasRect.bottom - stageRect.top);
  canvasSelectionMarker.style.left = `${markerX}px`;
  canvasSelectionMarker.style.top = `${markerY}px`;
  canvasSelectionMarker.hidden = false;

  canvasPickMenu.style.left = '0px';
  canvasPickMenu.style.top = '0px';
  const menuWidth = canvasPickMenu.offsetWidth;
  const menuHeight = canvasPickMenu.offsetHeight;
  const left = clampValue(markerX + 18, 12, Math.max(12, stageRect.width - menuWidth - 12));
  const preferredTop = markerY + 24;
  const top = preferredTop + menuHeight <= stageRect.height - 12
    ? preferredTop
    : Math.max(12, markerY - menuHeight - 24);
  canvasPickMenu.style.left = `${left}px`;
  canvasPickMenu.style.top = `${top}px`;
}

function setSelectedLayer(
  id: string,
  point?: { clientX: number; clientY: number },
): void {
  selectedLayerId = id;
  const selected = selectedEditableLayer();
  if (!selected) return;
  if (point) positionCanvasFeedback(point.clientX, point.clientY);
  else canvasSelectionMarker.hidden = true;
  renderLayerEditor();
  selectedPartBadge.textContent = `選択中：${selected.label}`;
  selectedPartBadge.hidden = workspaceMode !== 'layers';
  avatar?.setMotionEnabled(false);
  const selectedProfile = createDefaultPsdMotionProfile();
  const part = selected.name.toLowerCase();
  const openMouth = ['mouth_open', 'mouth_laugh', 'mouth_round', 'mouth_frown_open'].includes(part) ? 1 : 0;
  selectedProfile.parameters.eyeSmileL = selectedProfile.parameters.eyeSmileR = 0;
  selectedProfile.parameters.eyeSmile = part === 'eye_smile' ? 1 : 0;
  selectedProfile.parameters.blush = part === 'blush' ? 1 : 0;
  selectedProfile.parameters.mouthLaugh = ['mouth_laugh','mouth_smile_close'].includes(part) ? 1 : 0;
  selectedProfile.parameters.mouthFrown = ['mouth_frown','mouth_frown_open'].includes(part) ? 1 : 0;
  selectedProfile.parameters.mouthRound = part === 'mouth_round' ? 1 : 0;
  selectedProfile.parameters.tears = part === 'tears' ? 1 : 0;
  selectedProfile.parameters.sweat = part === 'sweat' ? 1 : 0;
  selectedProfile.parameters.angerMark = part === 'anger_mark' ? 1 : 0;
  selectedProfile.parameters.expressionMouthOpen = openMouth;
  avatar?.setMotionProfile(selectedProfile);
  avatar?.setMouthOpen(openMouth);
  avatar?.setEyeOpen(part === requestedExpressions.find(item => item.registration === 'eyes')?.name ? 0 : 1);
  flashLayerFocus(part);
  announceLayerEdit(`${selected.label}を選びました。水色の印と、明るく表示された部分を確認してください。`);
  if (layerOrderDetails.open) {
    window.requestAnimationFrame(() => {
      layerOrderList
        .querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(selected.id)}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    });
  }
}

function editableHitCandidates(names: readonly string[]): EditablePsdLayer[] {
  const matches: EditablePsdLayer[] = [];
  for (const name of names) {
    const match = editableLayerByName(name);
    if (match && !matches.some((candidate) => candidate.id === match.id)) matches.push(match);
  }
  return matches;
}

function pickLayerFromCanvas(clientX: number, clientY: number): void {
  if (!avatar || workspaceMode !== 'layers' || layerEditBusy) return;
  if (showingOriginal) {
    announceLayerEdit('変更前を表示中です。「修正後に戻す」を押すと、部分を選べます。');
    return;
  }
  const point = canvasPoint(clientX, clientY);
  const candidates = editableHitCandidates(avatar.pickLayersAt(point.x, point.y));
  canvasPickOptions.replaceChildren();
  canvasPickMenu.hidden = false;
  if (candidates.length === 0) {
    canvasSelectionMarker.hidden = true;
    canvasPickTitle.textContent = 'ここには選べる部分がありません';
    canvasPickCopy.textContent = '人物の色がある場所をクリックするか、右側の「一覧から選ぶ」を使ってください。';
    positionCanvasFeedback(clientX, clientY);
    canvasSelectionMarker.hidden = true;
    announceLayerEdit('ここには選べる部分がありません。人物の色がある場所か、一覧から選んでください。');
    return;
  }

  const first = candidates[0]!;
  setSelectedLayer(first.id, { clientX, clientY });
  if (candidates.length === 1) {
    canvasPickMenu.hidden = true;
    return;
  }

  canvasPickTitle.textContent = `この場所には${candidates.length}個の部分があります`;
  canvasPickCopy.textContent = '明るくしたい部分を選んでください。手前にある順です。';
  for (const candidate of candidates) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = candidate.label;
    button.setAttribute('aria-pressed', String(candidate.id === first.id));
    button.addEventListener('click', () => {
      setSelectedLayer(candidate.id, { clientX, clientY });
      hideCanvasPickMenu();
    });
    canvasPickOptions.append(button);
  }
  positionCanvasFeedback(clientX, clientY);
}

function renderCommonFixes(): void {
  commonFixesList.replaceChildren();
  const fixes = [
    {
      subject: 'handwear',
      reference: 'topwear',
      label: '腕・手',
      front: '服の手前にする',
      back: '服の奥にする',
    },
    {
      subject: 'front hair',
      reference: 'face',
      label: '前髪',
      front: '顔の手前にする',
      back: '顔の奥にする',
    },
  ];
  for (const fix of fixes) {
    const subject = editableLayerByName(fix.subject);
    const reference = editableLayerByName(fix.reference);
    if (!subject || !reference) continue;
    const subjectIndex = currentLayerOrder.indexOf(subject.id);
    const referenceIndex = currentLayerOrder.indexOf(reference.id);
    const row = document.createElement('div');
    row.className = 'common-fix-row';
    const label = document.createElement('div');
    label.className = 'common-fix-label';
    label.textContent = fix.label;
    const actions = document.createElement('div');
    actions.className = 'common-fix-actions';
    for (const option of [
      { text: fix.front, front: true },
      { text: fix.back, front: false },
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = option.text;
      button.setAttribute(
        'aria-pressed',
        String(option.front ? subjectIndex > referenceIndex : subjectIndex < referenceIndex),
      );
      button.disabled = layerEditBusy || showingOriginal;
      button.addEventListener('click', () => {
        hideCanvasPickMenu(true);
        void moveLayerRelative(subject.id, reference.id, option.front);
      });
      actions.append(button);
    }
    row.append(label, actions);
    commonFixesList.append(row);
  }
  commonFixes.hidden = commonFixesList.childElementCount === 0;
}

function clearLayerOrderDragUi(): void {
  draggedLayerId = null;
  layerDropIndicator.remove();
  document.body.dataset.layerOrderDragging = 'false';
  for (const row of layerOrderList.querySelectorAll<HTMLElement>('.layer-order-item')) {
    row.setAttribute('aria-grabbed', 'false');
  }
}

function showLayerOrderTouchNotice(): void {
  layerOrderTouchNotice.hidden = false;
  if (layerTouchNoticeTimer !== null) window.clearTimeout(layerTouchNoticeTimer);
  layerTouchNoticeTimer = window.setTimeout(() => {
    layerOrderTouchNotice.hidden = true;
    layerTouchNoticeTimer = null;
  }, 6000);
}

function updateLayerDropIndicator(clientY: number): void {
  if (!draggedLayerId) return;
  layerDropIndicator.remove();
  const rows = [...layerOrderList.querySelectorAll<HTMLElement>('.layer-order-item')]
    .filter((row) => row.dataset.layerId !== draggedLayerId);
  const nextRow = rows.find((row) => {
    const rect = row.getBoundingClientRect();
    return clientY < rect.top + rect.height / 2;
  });
  if (nextRow) layerOrderList.insertBefore(layerDropIndicator, nextRow);
  else layerOrderList.append(layerDropIndicator);
}

function droppedLayerDisplayOrder(): string[] | null {
  if (!draggedLayerId || !layerDropIndicator.isConnected) return null;
  const nextDisplayOrder: string[] = [];
  for (const child of layerOrderList.children) {
    if (child === layerDropIndicator) nextDisplayOrder.push(draggedLayerId);
    else if (child instanceof HTMLElement && child.dataset.layerId !== draggedLayerId) {
      const id = child.dataset.layerId;
      if (id) nextDisplayOrder.push(id);
    }
  }
  return nextDisplayOrder;
}

function renderLayerOrder(): void {
  clearLayerOrderDragUi();
  layerOrderList.replaceChildren();
  const displayOrder = [...currentLayerOrder].reverse();
  for (const id of displayOrder) {
    const layer = editableLayers.find((candidate) => candidate.id === id);
    if (!layer) continue;
    const item = document.createElement('li');
    item.className = 'layer-order-item';
    item.tabIndex = 0;
    item.draggable = false;
    item.dataset.layerId = layer.id;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(layer.id === selectedLayerId));
    item.setAttribute('aria-grabbed', 'false');
    item.setAttribute('aria-label', `${layer.label}。選択して手前または奥へ移動できます。`);

    const symbol = document.createElement('span');
    symbol.className = 'layer-symbol';
    symbol.textContent = layerSymbol(layer.name);
    const copy = document.createElement('span');
    copy.className = 'layer-item-copy';
    const label = document.createElement('strong');
    label.textContent = layer.label;
    const position = document.createElement('span');
    position.textContent = `手前から${displayOrder.indexOf(id) + 1}番目`;
    copy.append(label, position);
    const handle = document.createElement('span');
    handle.className = 'layer-drag-handle';
    handle.draggable = !layerEditBusy && !showingOriginal;
    handle.title = 'ドラッグして並べ替える（PCのみ）';
    handle.setAttribute('aria-label', `${layer.label}をドラッグして並べ替える（PCのみ）`);
    handle.textContent = '⠿';
    item.append(symbol, copy, handle);

    const select = () => {
      hideCanvasPickMenu(true);
      setSelectedLayer(layer.id);
    };
    item.addEventListener('click', select);
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        select();
      }
    });
    handle.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'touch') return;
      event.stopPropagation();
      showLayerOrderTouchNotice();
    });
    handle.addEventListener('dragstart', (event) => {
      if (layerEditBusy || showingOriginal) {
        event.preventDefault();
        return;
      }
      if (!event.dataTransfer) return;
      hideCanvasPickMenu(true);
      selectedLayerId = layer.id;
      for (const row of layerOrderList.querySelectorAll<HTMLElement>('.layer-order-item')) {
        row.setAttribute('aria-selected', String(row === item));
      }
      selectedLayerCard.dataset.hasSelection = 'true';
      selectedLayerName.textContent = layer.label;
      selectedLayerHelp.textContent = '移動中です。水色の線が表示された場所で離してください。';
      selectedPartBadge.textContent = `選択中：${layer.label}`;
      selectedPartBadge.hidden = workspaceMode !== 'layers';
      draggedLayerId = layer.id;
      document.body.dataset.layerOrderDragging = 'true';
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', layer.id);
      const preview = item.cloneNode(true) as HTMLElement;
      preview.classList.add('layer-order-drag-preview');
      preview.setAttribute('aria-grabbed', 'false');
      preview.style.width = `${item.getBoundingClientRect().width}px`;
      document.body.append(preview);
      event.dataTransfer.setDragImage(preview, 32, 26);
      window.setTimeout(() => preview.remove(), 0);
      item.setAttribute('aria-grabbed', 'true');
      announceLayerEdit(`${layer.label}を移動中です。水色の線が表示された場所で離してください。`);
    });
    handle.addEventListener('dragend', () => {
      const wasDragging = draggedLayerId !== null;
      clearLayerOrderDragUi();
      if (wasDragging && !layerEditBusy) renderLayerEditor();
    });
    layerOrderList.append(item);
  }
}

function renderLayerWarning(): void {
  const hand = editableLayerByName('handwear');
  const top = editableLayerByName('topwear');
  if (
    hand &&
    top &&
    currentLayerOrder.indexOf(hand.id) > currentLayerOrder.indexOf(top.id)
  ) {
    layerWarning.textContent =
      '腕・手を服より手前にしています。手先は直っても、肩まわりまで手前に出ることがあります。プレビューで確認してください。';
    layerWarning.hidden = false;
    return;
  }
  layerWarning.hidden = true;
}

function renderLayerEditor(): void {
  const selected = selectedEditableLayer();
  const selectedIndex = selected ? currentLayerOrder.indexOf(selected.id) : -1;
  const changed = hasUnsavedLayerChanges();
  selectedLayerCard.dataset.hasSelection = String(Boolean(selected));
  selectedLayerName.textContent = selected?.label ?? 'まだ選んでいません';
  selectedLayerHelp.textContent = selected
    ? '水色の印で選んだ部分です。下のボタンで重なりを調整できます。'
    : '左の人物をクリックすると、ここに部分の名前が表示されます。';
  moveLayerFront.disabled =
    layerEditBusy || showingOriginal || selectedIndex < 0 || selectedIndex >= currentLayerOrder.length - 1;
  moveLayerBack.disabled = layerEditBusy || showingOriginal || selectedIndex <= 0;
  undoLayerEdit.disabled = layerEditBusy || showingOriginal || layerEditHistory.length === 0;
  resetLayerEdit.disabled =
    layerEditBusy ||
    showingOriginal ||
    layerOrderSignature(currentLayerOrder) === layerOrderSignature(originalLayerOrder);
  beforeAfterToggle.disabled = layerEditBusy || !editedPreviewBuffer;
  beforeAfterToggle.setAttribute('aria-pressed', String(showingOriginal));
  beforeAfterToggle.textContent = !editedPreviewBuffer
    ? '重なりを変更すると比較できます'
    : showingOriginal
      ? '修正後に戻す'
      : '元の見た目を表示';
  saveLayerEdit.disabled = layerEditBusy || showingOriginal || !changed;
  saveLayerEdit.textContent = changed
    ? '修正版を保存'
    : '重なりを変更すると保存できます';
  layerSaveFile.textContent = sourcePsdFileName
    ? `保存名：${editedPsdFileName(sourcePsdFileName)}`
    : '';
  previewModeBadge.textContent = showingOriginal ? '変更前' : '修正後';
  document.body.dataset.comparisonView = showingOriginal ? 'original' : 'edited';
  layerEditTab.textContent = changed
    ? '重なりを直す・未保存'
    : '重なりを直す';
  layerOrderCount.textContent = String(currentLayerOrder.length);
  openLayerList.setAttribute('aria-expanded', String(layerOrderDetails.open));
  previewModeBadge.hidden = workspaceMode !== 'layers';
  selectedPartBadge.hidden = workspaceMode !== 'layers' || !selected;
  if (selected) selectedPartBadge.textContent = `選択中：${selected.label}`;
  renderCommonFixes();
  renderLayerOrder();
  renderLayerWarning();
}

function initializeLayerEditor(buffer: ArrayBuffer, fileName: string): void {
  sourcePsdBuffer = buffer.slice(0);
  sourcePsdFileName = fileName;
  editedPreviewBuffer = null;
  showingOriginal = false;
  layerEditBusy = false;
  layerEditHistory = [];
  try {
    const summary = inspectEditablePsd(sourcePsdBuffer);
    editableLayers = summary.layers;
    originalLayerOrder = summary.layers.map((layer) => layer.id);
    currentLayerOrder = [...originalLayerOrder];
    savedLayerOrderSignature = layerOrderSignature(originalLayerOrder);
    selectedLayerId = null;
    layerEditTab.disabled = false;
    layerEditorUnavailable.hidden = summary.editable;
    layerEditorContent.hidden = !summary.editable;
    layerEditorUnavailable.textContent = summary.reason ?? '';
  } catch (error) {
    editableLayers = [];
    originalLayerOrder = [];
    currentLayerOrder = [];
    savedLayerOrderSignature = '';
    selectedLayerId = null;
    layerEditTab.disabled = false;
    layerEditorUnavailable.hidden = false;
    layerEditorContent.hidden = true;
    layerEditorUnavailable.textContent =
      error instanceof Error ? error.message : '重なりの情報を読み込めませんでした。';
  }
  hideCanvasPickMenu(true);
  renderLayerEditor();
}

async function refreshEditedPreview(message: string): Promise<void> {
  if (!sourcePsdBuffer) return;
  layerEditBusy = true;
  renderLayerEditor();
  announceLayerEdit('修正後の見た目を準備しています…');
  await beginLayerProcessing(
    '重なりを変更しています',
    'PSDを組み直しています。数秒かかることがあります。',
  );
  try {
    clearLayerFocus();
    const result = buildReorderedPsd(sourcePsdBuffer, currentLayerOrder);
    editedPreviewBuffer = result.buffer;
    showingOriginal = false;
    await updateLayerProcessing(
      '表示を更新しています',
      '修正後のPSDを読み込み、プレビューを整えています。',
    );
    await activatePsd(editedPreviewBuffer, sourcePsdFileName, {
      editorRefresh: true,
      preserveView: true,
    });
    statusNode.textContent = '未保存';
    phaseNode.textContent = '未保存の変更があります';
    detailNode.textContent = message;
    announceLayerEdit(message);
    livePublisher?.orderChanged();
  } finally {
    await finishLayerProcessing();
    layerEditBusy = false;
    renderLayerEditor();
  }
}

async function commitLayerOrder(nextOrder: string[], message: string): Promise<void> {
  if (layerEditBusy || showingOriginal) return;
  if (layerOrderSignature(nextOrder) === layerOrderSignature(currentLayerOrder)) return;
  const previousOrder = [...currentLayerOrder];
  layerEditHistory.push(previousOrder);
  currentLayerOrder = nextOrder;
  try {
    await refreshEditedPreview(message);
  } catch (error) {
    currentLayerOrder = previousOrder;
    layerEditHistory.pop();
    announceLayerEdit(error instanceof Error ? error.message : String(error));
    showLoadError(error);
    renderLayerEditor();
  }
}

async function moveSelectedLayer(direction: 'front' | 'back'): Promise<void> {
  const selected = selectedEditableLayer();
  if (!selected) return;
  const index = currentLayerOrder.indexOf(selected.id);
  const target = direction === 'front' ? index + 1 : index - 1;
  if (target < 0 || target >= currentLayerOrder.length) return;
  const reference = editableLayers.find(
    (layer) => layer.id === currentLayerOrder[target],
  );
  const next = [...currentLayerOrder];
  [next[index], next[target]] = [next[target]!, next[index]!];
  await commitLayerOrder(
    next,
    `${selected.label}を、${reference?.label ?? '隣の部分'}より${direction === 'front' ? '手前へ' : '奥へ'}移動しました。`,
  );
}

async function moveLayerRelative(
  subjectId: string,
  referenceId: string,
  front: boolean,
): Promise<void> {
  const subject = editableLayers.find((layer) => layer.id === subjectId);
  const reference = editableLayers.find((layer) => layer.id === referenceId);
  if (!subject || !reference) return;
  const next = currentLayerOrder.filter((id) => id !== subjectId);
  const referenceIndex = next.indexOf(referenceId);
  next.splice(referenceIndex + (front ? 1 : 0), 0, subjectId);
  selectedLayerId = subjectId;
  await commitLayerOrder(
    next,
    `${subject.label}を、${reference.label}より${front ? '手前へ' : '奥へ'}移動しました。`,
  );
}

async function undoLastLayerEdit(): Promise<void> {
  const previous = layerEditHistory.pop();
  if (!previous) return;
  currentLayerOrder = previous;
  try {
    await refreshEditedPreview('1つ前の重なりに戻しました。');
  } catch (error) {
    announceLayerEdit(error instanceof Error ? error.message : String(error));
  }
}

async function resetLayerEdits(): Promise<void> {
  if (layerOrderSignature(currentLayerOrder) === layerOrderSignature(originalLayerOrder)) return;
  layerEditHistory.push([...currentLayerOrder]);
  currentLayerOrder = [...originalLayerOrder];
  await refreshEditedPreview('今回の変更をすべて取り消しました。');
}

async function toggleOriginalPreview(): Promise<void> {
  if (!sourcePsdBuffer || !editedPreviewBuffer || layerEditBusy) return;
  showingOriginal = !showingOriginal;
  layerEditBusy = true;
  renderLayerEditor();
  await beginLayerProcessing(
    showingOriginal ? '変更前を表示しています' : '修正後を表示しています',
    'PSDを読み込み、プレビューを切り替えています。',
  );
  try {
    await activatePsd(
      showingOriginal ? sourcePsdBuffer : editedPreviewBuffer,
      sourcePsdFileName,
      { editorRefresh: true, preserveView: true },
    );
    announceLayerEdit(
      showingOriginal
        ? '変更前の見た目を表示しています。修正を続けるには「修正後に戻す」を押してください。'
        : '修正後の見た目に戻りました。',
    );
  } finally {
    await finishLayerProcessing();
    layerEditBusy = false;
    renderLayerEditor();
  }
}

async function saveEditedPsd(): Promise<void> {
  if (!sourcePsdBuffer || !hasUnsavedLayerChanges() || layerEditBusy) return;
  layerEditBusy = true;
  renderLayerEditor();
  announceLayerEdit('修正版を作成し、保存後も開けることを確認しています…');
  await beginLayerProcessing(
    '修正版を準備しています',
    'PSDを組み直し、保存後も開けることを確認しています。',
  );
  try {
    const result = buildReorderedPsd(sourcePsdBuffer, currentLayerOrder);
    const fileName = editedPsdFileName(sourcePsdFileName);
    await updateLayerProcessing(
      '保存を開始しています',
      '確認済みの修正版をダウンロードします。',
    );
    const url = URL.createObjectURL(
      new Blob([result.buffer], { type: 'image/vnd.adobe.photoshop' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    savedLayerOrderSignature = layerOrderSignature(currentLayerOrder);
    announceLayerEdit(
      `修正版を保存しました。元のPSDはそのまま残っています。通常はダウンロードフォルダに「${fileName}」があります。`,
    );
    layerEditStatus.dataset.state = 'success';
    statusNode.textContent = '保存済み';
    phaseNode.textContent = '修正版を保存しました';
    detailNode.textContent = '元のPSDは変更されていません。';
  } catch (error) {
    announceLayerEdit(
      `保存できませんでした。元のPSDは変更されていません。${error instanceof Error ? ` ${error.message}` : ''}`,
    );
  } finally {
    await finishLayerProcessing();
    layerEditBusy = false;
    renderLayerEditor();
  }
}

function confirmDiscardLayerChanges(): boolean {
  if (!hasUnsavedLayerChanges()) return true;
  return window.confirm(
    'まだ保存していない変更があります。\n\n「キャンセル」で編集に戻ります。「OK」で変更を破棄して別のPSDを開きます。',
  );
}

function setWorkspaceMode(mode: WorkspaceMode): void {
  if ((mode === 'layers' && layerEditTab.disabled) || (mode === 'camera' && cameraTab.disabled)) return;
  workspaceMode = mode;
  if (mode !== 'motion') setLookTarget(null);
  document.body.dataset.workspaceMode = mode;
  motionTab.setAttribute('aria-selected', String(mode === 'motion'));
  layerEditTab.setAttribute('aria-selected', String(mode === 'layers'));
  cameraTab.setAttribute('aria-selected', String(mode === 'camera'));
  cameraPanel.hidden = mode !== 'camera';
  motionPanel.hidden = mode !== 'motion';
  layerEditPanel.hidden = mode !== 'layers';
  previewModeBadge.hidden = mode !== 'layers';
  selectedPartBadge.hidden = mode !== 'layers' || !selectedEditableLayer();
  cancelDemo();
  if (mode === 'layers') {
    cameraControls?.stop();
    voiceControls?.stop();
    avatar?.setMotionEnabled(false);
    avatar?.setMotionProfile(createDefaultPsdMotionProfile());
    avatar?.setEyeOpen(1);
    avatar?.setMouthOpen(0);
    clearLayerFocus();
    statusNode.textContent = hasUnsavedLayerChanges() ? '未保存' : '変更なし';
    phaseNode.textContent = hasUnsavedLayerChanges()
      ? '未保存の変更があります'
      : '重なりを修正できます';
    detailNode.textContent = '人物の直したい部分をクリックし、「手前へ」「奥へ」で調整してください。';
  } else {
    hideCanvasPickMenu(true);
    clearLayerFocus();
    selectMode(currentMode);
    statusNode.textContent = '準備完了';
    if (mode === 'camera') {
      phaseNode.textContent = 'カメラで動かす';
      detailNode.textContent = 'カメラを開始すると、顔の動きに合わせて動かせます。';
    }
  }
  renderLayerEditor();
}

function syncMotionTuningControls(): void {
  for (const id of tuningInputIds) {
    const key = tuningKeys[id];
    const percent = Math.round(motionTuning[key] * 100);
    tuningInputs[id]!.value = String(percent);
    tuningOutputs[id]!.value = `${percent}%`;
  }
  tuningPresetValue.value = PRESET_LABELS[currentPreset];
  for (const button of presetButtons) {
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.motionPreset === currentPreset),
    );
  }
}

function applyMotionTuning(
  value: Partial<UiMotionTuning>,
  preset: MotionPreset = 'custom',
): void {
  motionTuning = {
    intensity: clampValue(value.intensity ?? motionTuning.intensity, 0, 2),
    idleScale: clampValue(value.idleScale ?? motionTuning.idleScale, 0, 2),
    idleHeadScale: clampValue(value.idleHeadScale ?? value.idleScale ?? motionTuning.idleHeadScale, 0, 2),
    breathScale: clampValue(value.breathScale ?? motionTuning.breathScale, 0, 2),
    hairWindScale: clampValue(value.hairWindScale ?? motionTuning.hairWindScale, 0, 2),
    hairAmplitudeScale: clampValue(
      value.hairAmplitudeScale ?? motionTuning.hairAmplitudeScale,
      0,
      2,
    ),
    hairSoftnessScale: clampValue(
      value.hairSoftnessScale ?? motionTuning.hairSoftnessScale,
      0,
      1.2,
    ),
    dragScale: clampValue(value.dragScale ?? motionTuning.dragScale, 0, 2),
  };
  currentPreset = preset;
  avatar?.setIntensity(motionTuning.intensity);
  avatar?.setMotionTuning(motionTuning);
  syncMotionTuningControls();
}

function syncControls(): void {
  eyeControl.value = String(Math.round(eyeOpen * 100));
  mouthControl.value = String(Math.round(mouthOpen * 100));
  eyeValue.value = `${eyeControl.value}%`;
  mouthValue.value = `${mouthControl.value}%`;
  zoomControl.value = String(Math.round(viewScale * 100));
  zoomValue.value = `${zoomControl.value}%`;
}

function syncBlinkControls(): void {
  const label = autoBlinkEnabled ? 'ON' : 'OFF';
  blinkToggle.textContent = label;
  blinkToggle.setAttribute('aria-pressed', String(autoBlinkEnabled));
  blinkValue.value = label;
}

function syncViewTransform(): void {
  cancelAnimationFrame(cameraFrame);
  avatar?.setViewTransform(viewOffsetX, viewOffsetY, viewScale);
  if (avatar?.runtimeKind === 'extended') readCameraView();
  syncViewControls();
}

function syncViewControls(): void {
  zoomControl.value = String(Math.round(viewScale * 100));
  zoomValue.value = `${zoomControl.value}%`;
}

function readCameraView(): boolean {
  if (avatar?.runtimeKind !== 'extended') return false;
  const { offsetX, offsetY, scale } = avatar.getViewTransform();
  const changed = offsetX !== viewOffsetX || offsetY !== viewOffsetY || scale !== viewScale;
  viewOffsetX = offsetX;
  viewOffsetY = offsetY;
  viewScale = scale;
  return changed;
}

function setCameraSelection(preset: CameraPreset | null): void {
  cameraPreset = preset;
  for (const button of cameraButtons) button.setAttribute('aria-pressed', String(button.dataset.cameraPreset === preset));
}

function chooseCameraPreset(preset: CameraPreset): void {
  if (avatar?.runtimeKind !== 'extended') return;
  setCameraSelection(preset);
  avatar.setCameraPreset(preset);
  cancelAnimationFrame(cameraFrame);
  const sync = () => {
    const moving = readCameraView();
    syncViewControls();
    if (moving) cameraFrame = requestAnimationFrame(sync);
  };
  cameraFrame = requestAnimationFrame(sync);
  void livePublisher?.orderChanged();
}

function setProgress(progress: number): void {
  const normalized = Math.max(0, Math.min(1, progress));
  progressNode.style.width = `${normalized * 100}%`;
  progressTrack.setAttribute('aria-valuenow', String(Math.round(normalized * 100)));
}

function setViewScale(nextScale: number, origin?: { x: number; y: number }): void {
  readCameraView();
  if (avatar?.runtimeKind === 'extended') setCameraSelection(null);
  const scale = Math.max(0.5, Math.min(avatar?.runtimeKind === 'extended' ? 3 : 2, nextScale));
  if (origin && Math.abs(scale - viewScale) > 1e-6) {
    const ratio = scale / viewScale;
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    viewOffsetX = origin.x - centerX - (origin.x - centerX - viewOffsetX) * ratio;
    viewOffsetY = origin.y - centerY - (origin.y - centerY - viewOffsetY) * ratio;
  }
  viewScale = scale;
  syncViewTransform();
  if (avatar?.runtimeKind === 'extended') void livePublisher?.orderChanged();
}

function canvasPoint(clientX: number, clientY: number): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((clientX - rect.left) / rect.width) * canvas.width,
    y: ((clientY - rect.top) / rect.height) * canvas.height,
  };
}

function applyAvatarMotionMode(mode: QaMode): void {
  const conversationOn = profileParameters.conversationMotion > 0;
  conversationToggle.setAttribute('aria-pressed', String(conversationOn));
  conversationToggle.textContent = conversationOn ? 'ON' : 'OFF';
  const detailOn = profileParameters.detailMotion > 0;
  detailToggle.setAttribute('aria-pressed', String(detailOn));
  detailToggle.textContent = detailOn ? 'ON' : 'OFF';
  if (!avatar) return;
  const profile: PsdMotionProfile = createDefaultPsdMotionProfile();
  profile.runtimeKind = avatar.runtimeKind;
  profile.parameters = {
    ...profileParameters,
    eyeOpenL: eyeOpen,
    eyeOpenR: eyeOpen,
    mouthOpen: 0,
  };
  profile.automation = {
    idle: mode === 'idle-physics',
    randomMotion: false,
    blink: autoBlinkEnabled,
    physics: mode !== 'static',
  };
  avatar.setMotionEnabled(true);
  avatar.setActionPaused(mode === 'static');
  avatar.setIntensity(motionTuning.intensity);
  avatar.setMotionTuning(motionTuning);
  avatar.setMotionProfile(profile);
  avatar.setEyeOpen(autoBlinkEnabled ? null : eyeOpen);
  avatar.setMouthOpen(mouthOpen);
}

function refreshActionControls() {
  const actions = avatar?.runtimeKind === 'extended' ? avatar.getAvailableActions() : builtinActions;
  if (avatar?.runtimeKind === 'extended' && !actions.some(({ id }) => id === selectedAction)) selectedAction = 'none';
  const disabled = !avatar || avatar.runtimeKind !== 'extended' || !api.ready;
  actionButtons.replaceChildren(...actions.map(({ id, label }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = id;
    button.textContent = label;
    button.disabled = disabled;
    button.setAttribute('aria-pressed', String(id === selectedAction));
    return button;
  }));
  actionSpeedInput.disabled = disabled;
  avatar?.setAction(selectedAction, { speed: actionSpeed });
}

function syncRuntimeControls(kind: AvatarRuntimeKind): void {
  runtimeSelect.value = kind;
  if (currentPreset === 'active') applyMotionTuning(motionPresetTuning('active', kind), 'active');
  zoomControl.max = kind === 'extended' ? '300' : '200';
  zoomControl.step = kind === 'extended' ? '1' : '5';
  for (const element of document.querySelectorAll<HTMLElement>('[data-extended-only]')) {
    element.hidden = kind !== 'extended';
  }
  // A PSD with separate arm layers can raise its arms in either motion style.
  const arms = avatar?.hasArms() ?? false, frontArms = avatar?.hasFrontArms() ?? false;
  for (const element of advancedParameterGroups.querySelectorAll<HTMLElement>('[data-original-only]')) {
    const key = element.dataset.originalOnly;
    element.hidden = key === 'armFront' ? !frontArms
      : kind !== 'original' && !(arms && key === 'armY');
  }
  let total = 0;
  for (const group of advancedParameterGroups.querySelectorAll<HTMLElement>('.parameter-group')) {
    const count = group.querySelectorAll('.advanced-item:not([hidden])').length;
    group.querySelector('.parameter-count')!.textContent = `${count}項目`;
    if (!group.hidden) total += count;
  }
  requireElement<HTMLElement>('#advanced-count').textContent = `${total}項目`;
}

function selectRuntime(kind: AvatarRuntimeKind): void {
  if (!activeRig || !avatar || avatar.runtimeKind === kind) return;
  readCameraView();
  setLookTarget(null);
  const previous = avatar;
  const pose = previous.getAnimationState();
  const next = createAvatarRuntime(kind, canvas, activeRig);
  const psdAspect = activeRig.canvas.w / activeRig.canvas.h;
  canvas.style.setProperty(
    '--canvas-aspect',
    String(kind === 'extended' && document.body.dataset.qaBackground !== 'solid' ? Math.max(psdAspect, 1) : psdAspect),
  );
  avatar = next;
  previous.dispose();
  profileParameters.detailMotion = kind === 'extended' ? 1 : 0;
  syncRuntimeControls(kind);
  if (kind === 'original') {
    viewScale = Math.min(2, viewScale);
    if (cameraPreset !== 'full') setCameraSelection(null);
  }
  syncViewTransform();
  applyAvatarMotionMode(currentMode);
  next.setTrackingInput(liveInput, liveWeight);
  next.setVoiceMouth(voiceMouth);
  if (selectedExpressionId) next.setEyeExpressionTarget(expressionPresetValues(selectedExpressionId, avatarParts));
  next.setActiveExpression(selectedExpressionId ?? 'neutral');
  next.setAnimationState(pose);
  refreshActionControls();
  setCameraConflicts(cameraActive);
  detailStatus.textContent = '';
  void livePublisher?.orderChanged();
}

function selectMode(mode: QaMode): void {
  currentMode = mode;
  applyAvatarMotionMode(mode);
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  const labels: Record<QaMode, string> = { static: '動きを停止', physics: '髪の揺れを再生中', 'idle-physics': '全身の動きを再生中' };
  const details: Record<QaMode, string> = {
    static: '自動まばたきは、目の設定に従います。',
    physics: '髪の揺れを繰り返し再生します。',
    'idle-physics': '体の揺れ、顔の向き、呼吸の大きさを調整できます。',
  };
  api.setLabel(labels[mode], details[mode], 0);
}

function cancelDemo(): void {
  demoToken += 1;
  demoStop.hidden = true;
}

async function runDemo(): Promise<void> {
  const token = ++demoToken;
  demoStop.hidden = false;
  selectMode('static');
  api.setLabel('動きを自動チェック', '口の開閉を確認中', 0.05);
  for (let cycle = 0; cycle < 2 && token === demoToken; cycle += 1) {
    for (let step = 0; step <= 10 && token === demoToken; step += 1) { api.setState(1, step / 10); syncControls(); await delay(55); }
    for (let step = 9; step >= 0 && token === demoToken; step -= 1) { api.setState(1, step / 10); syncControls(); await delay(55); }
  }
  if (token !== demoToken) return;
  api.setLabel('動きを自動チェック', 'まばたきを確認中', 0.35);
  for (let cycle = 0; cycle < 2 && token === demoToken; cycle += 1) {
    for (let step = 10; step >= 0 && token === demoToken; step -= 1) { api.setState(step / 10, 0); syncControls(); await delay(42); }
    await delay(160);
    for (let step = 1; step <= 10 && token === demoToken; step += 1) { api.setState(step / 10, 0); syncControls(); await delay(42); }
  }
  if (token !== demoToken) return;
  api.setState(1, 0);
  syncControls();
  if (!hairModeButton.disabled) {
    selectMode('physics');
    api.setLabel('動きを自動チェック', '髪揺れを確認中', 0.62);
    await delay(3500);
    if (token !== demoToken) return;
  }
  selectMode('idle-physics'); api.setLabel('動きを自動チェック', '全身の動きを確認中', 0.82); await delay(5000);
  if (token !== demoToken) return;
  demoStop.hidden = true;
  selectMode('static'); api.setLabel('自動チェック完了', '続けて個別の操作を試せます。', 1);
}

function setVoiceMouth(value: number | null): void {
  voiceMouth = value === null || !Number.isFinite(value) ? null : Math.max(0, Math.min(1, value));
  avatar?.setVoiceMouth(voiceMouth);
  if (voiceMouth !== null) livePublisher?.enable();
}

function setLookTarget(target: { x: number; y: number } | null): void {
  liveLookTarget = target;
  avatar?.setLookTarget(target);
}

const api: RigQaApi = {
  setRuntimeKind: selectRuntime,
  getRuntimeKind() { return avatar?.runtimeKind ?? null; },
  setFaceInspectionCapture(enabled) { avatar?.setFaceInspectionCapture(enabled); },
  getFaceInspectionFrame() { return avatar?.getFaceInspectionFrame() ?? null; },
  getDrawingState() { return avatar?.getDrawingState() ?? null; },
  getMouthState() { return avatar?.getMouthState() ?? null; },
  setVoiceMouth,
  getVoiceState() { return voiceControls?.getState() ?? { state: 'off', active: false, liveTracks: 0 }; },
  setLiveEnabled(enabled) { livePublisher?.enable(enabled); },
  setTrackingInput(input, weight) {
    liveInput = input; liveWeight = weight;
    if (input) livePublisher?.enable();
    avatar?.setTrackingInput(input, weight);
  },
  getCameraState() { return cameraControls?.getState() ?? { state: 'off', active: false, liveTracks: 0 }; },
  ready: false,
  error: null,
  summary: null,
  anchors: {},
  setState(nextEyeOpen, nextMouthOpen, expressions) {
    if (expressions) {
      avatar?.setEyeExpressionTarget(null);
      for (const name of Object.keys(expressions) as PsdMotionParameterName[]) if (expressions[name] !== undefined) {
        const definition = PSD_MOTION_PARAMETER_DEFINITIONS.find(item => item.key === name);
        if (!definition) continue;
        profileParameters[name] = normalizeParameterValue(definition, expressions[name]!);
        syncAdvancedParameterControl(name);
      }
      applyAvatarMotionMode(currentMode);
    }
    const previousEyeOpen = eyeOpen;
    eyeOpen = Math.max(0, Math.min(1, nextEyeOpen));
    mouthOpen = Math.max(0, Math.min(1, nextMouthOpen));
    if (avatar && autoBlinkEnabled && Math.abs(previousEyeOpen - eyeOpen) > 1e-6) {
      applyAvatarMotionMode(currentMode);
    } else {
      avatar?.setEyeOpen(autoBlinkEnabled ? null : eyeOpen);
    }
    avatar?.setMouthOpen(mouthOpen);
  },
  setExpression: selectExpression,
  setMode: selectMode,
  setAutoBlink(enabled) {
    autoBlinkEnabled = enabled;
    syncBlinkControls();
    applyAvatarMotionMode(currentMode);
  },
  getAutoBlink() { return autoBlinkEnabled; },
  getEyeOpen() { return avatar?.getEyeOpen() ?? { left: eyeOpen, right: eyeOpen }; },
  setLabel(phase, detail = '', progress = 0) {
    phaseNode.textContent = phase;
    detailNode.textContent = detail;
    setProgress(progress);
  },
  setBackground(mode) {
    document.body.dataset.qaBackground = mode === 'solid' ? 'solid' : 'checker';
  },
  setViewTransform(offsetX, offsetY, scale) {
    if (avatar?.runtimeKind === 'extended') setCameraSelection(null);
    viewOffsetX = offsetX;
    viewOffsetY = offsetY;
    viewScale = Math.max(0.5, Math.min(avatar?.runtimeKind === 'extended' ? 3 : 2, scale));
    syncViewTransform();
  },
  getViewTransform() { return avatar?.runtimeKind === 'extended'
    ? avatar.getViewTransform() : { offsetX: viewOffsetX, offsetY: viewOffsetY, scale: viewScale }; },
  getDragMotion() { return avatar?.getDragMotion() ?? { x: 0, y: 0 }; },
  setMotionTuning(value) { applyMotionTuning(value); },
  getMotionTuning() { return { ...motionTuning }; },
  setProfileParameter(name, value) {
    const definition = PSD_MOTION_PARAMETER_DEFINITIONS.find(
      (candidate) => candidate.key === name,
    );
    if (!definition || BASIC_PARAMETER_KEYS.has(name)) return;
    applyProfileParameter(definition, value, false);
  },
  getProfileParameters() { return { ...profileParameters }; },
  resetProfileParameters() { resetAdvancedProfileParameters(); },
  getAverageFps() { return avatar?.getAverageFps() ?? 0; },
  setWorkspaceMode(mode) { setWorkspaceMode(mode); },
  async setLayerProcessingPreview(active) {
    if (active) {
      await beginLayerProcessing(
        '重なりを変更しています',
        'PSDを組み直しています。数秒かかることがあります。',
      );
    } else {
      await finishLayerProcessing();
    }
  },
  getLayerEditorState() {
    return {
      mode: workspaceMode,
      originalOrder: [...originalLayerOrder],
      currentOrder: [...currentLayerOrder],
      selectedLayer: selectedEditableLayer()?.name ?? null,
      layerFocus: avatar?.getLayerFocus() ?? null,
      dirty: hasUnsavedLayerChanges(),
      showingOriginal,
    };
  },
};
window.rigQa = api;

function setLoadingState(fileName: string): void {
  cancelDemo();
  api.error = null;
  statusNode.textContent = '読込中';
  phaseNode.textContent = 'PSDを読み込み中';
  detailNode.textContent = `${fileName} をブラウザ内で解析しています。`;
  setProgress(0.36);
  document.body.dataset.fileLoadState = 'loading';
}

function showLoadError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  api.error = message;
  api.ready = Boolean(avatar);
  statusNode.textContent = avatar ? '表示中・読込エラー' : '読込エラー';
  phaseNode.textContent = 'PSDを読み込めませんでした';
  detailNode.textContent = avatar
    ? `${message}（現在のモデルはそのまま操作できます）`
    : message;
  reportNode.textContent = error instanceof Error && typeof error.cause === 'string'
    ? `${message}\n${error.cause}`
    : message;
  setProgress(0);
  document.body.dataset.fileLoadState = 'error';
}

async function activatePsd(
  buffer: ArrayBuffer,
  fileName: string,
  options: { editorRefresh?: boolean; preserveView?: boolean } = {},
): Promise<void> {
  const token = ++loadToken;
  readCameraView();
  const previousView = { offsetX: viewOffsetX, offsetY: viewOffsetY, scale: viewScale };
  if (!options.editorRefresh) setLoadingState(fileName);
  const detection = await detectAnime25RigFromBuffer(buffer);
  if (token !== loadToken) return;
  if (!detection.usable || !detection.rig || !detection.summary) {
    const message = detection.summary
      ? '動きを付けるための絵が、このPSDに足りません。'
      : 'このPSDの絵を読み取れませんでした。';
    throw new Error(message, { cause: detection.reason });
  }

  let kind = avatar?.runtimeKind ?? DEFAULT_AVATAR_RUNTIME;
  if (!options.editorRefresh) {
    const hash = await sha256Hex(buffer).catch(() => '');
    if (token !== loadToken) return;
    detailModelHash = hash;
    const saved = readStoredPsdMotionProfile(detailStorage(), hash);
    kind = saved.profile.runtimeKind;
    for (const { key } of extendedDefinitions) {
      profileParameters[key] = saved.profile.parameters[key];
      syncAdvancedParameterControl(key);
    }
    detailStatus.textContent = saved.found ? 'このPSDの設定を読み込みました。' : '';
  }
  const nextAvatar = createAvatarRuntime(kind, canvas, detection.rig);
  // Give the extended preview at least a 1:1 stage aspect so bust/face zoom
  // keeps wide arms and sleeves visible instead of clipping at a narrow 2:3 edge.
  // Keep original runtime and QA captures at the exact PSD aspect ratio.
  const psdAspect = detection.rig.canvas.w / detection.rig.canvas.h;
  const stageAspect =
    kind === 'extended' && document.body.dataset.qaBackground !== 'solid'
      ? Math.max(psdAspect, 1)
      : psdAspect;
  canvas.style.setProperty('--canvas-aspect', String(stageAspect));
  if (token !== loadToken) {
    nextAvatar.dispose();
    return;
  }
  const previousAvatar = avatar;
  const previousMode = currentMode;
  const previousAction = options.editorRefresh ? previousAvatar?.getAnimationState() : undefined;
  setLookTarget(null);
  clearLayerFocus();
  cameraControls?.stop();
  voiceControls?.stop();
  avatar = nextAvatar;
  avatar.setActiveExpression(selectedExpressionId ?? 'neutral');
  activeRig = detection.rig;
  if (!builtinActions.some(({ id }) => id === selectedAction) &&
      !activeRig.rigExtensions?.actions?.some(({ id }) => id === selectedAction)) selectedAction = 'none';
  syncRuntimeControls(kind);
  avatarParts = new Set(detection.summary.partsFound);
  stopExpressionTransition();
  if (!options.editorRefresh && selectedExpressionId) {
    Object.assign(profileParameters, expressionPresetValues(selectedExpressionId, avatarParts));
    for (const key of expressionParameterNames) syncAdvancedParameterControl(key as PsdMotionParameterName);
  }
  previousAvatar?.dispose();

  viewOffsetX = options.preserveView ? previousView.offsetX : 0;
  viewOffsetY = options.preserveView ? previousView.offsetY : 0;
  viewScale = options.preserveView ? previousView.scale : DEFAULT_VIEW_SCALE;
  if (!options.preserveView) setCameraSelection('full');
  dragState = null;
  document.body.dataset.avatarDragging = 'false';
  syncViewTransform();

  api.summary = detection.summary;
  api.anchors = detection.rig.anchors;
  api.error = null;
  api.ready = true;
  modelNode.textContent = fileName;
  document.body.dataset.avatarReady = 'true';
  setAvatarControlsDisabled(false);
  hairModeButton.disabled = detection.summary.strandCount === 0;
  tuningInputs['hair-amplitude-scale'].disabled = hairModeButton.disabled;
  hairPreviewNote.textContent = hairModeButton.disabled ? 'このPSDでは、個別に揺らせる髪のパーツが見つかりませんでした。' : '';
  hairPreviewNote.hidden = !hairModeButton.disabled;
  currentMode = 'static';
  if (workspaceMode === 'layers') {
    avatar.setMotionEnabled(false);
    avatar.setEyeOpen(1);
    avatar.setMouthOpen(0);
  } else {
    // Start with the whole body moving so a new PSD is first seen alive.
    selectMode(options.editorRefresh ? previousMode : 'idle-physics');
    api.setState(eyeOpen, mouthOpen);
  }
  if (avatar.runtimeKind === 'extended' && previousAction?.actionLoop &&
      (previousAction.actionLoop.activeId !== 'none' || previousAction.actionLoop.id !== 'none')) {
    avatar.setAnimationState(previousAction);
  }
  refreshActionControls();
  syncControls();
  if (!options.editorRefresh) statusNode.textContent = '準備完了';
  reportNode.textContent = JSON.stringify({ summary: detection.summary, anchors: detection.rig.anchors }, null, 2);
  if (!options.editorRefresh) {
    api.setLabel('PSD読み込み完了', '全身の動きを再生しています。「止める」で止められます。', 1);
  }
  document.body.dataset.fileLoadState = 'ready';
}

function isPsdFile(file: File): boolean {
  return /\.psd$/i.test(file.name) || file.type === 'image/vnd.adobe.photoshop';
}

async function loadLocalPsd(file: File): Promise<void> {
  if (!isPsdFile(file)) {
    throw new Error('PSDファイル（.psd）を選択してください。');
  }
  if (!confirmDiscardLayerChanges()) return;
  voiceControls?.stop();
  generatedPsdSelect.value = '';
  activeGeneratedPsdId = '';
  expressionRemote?.connect('');
  generatedPsdOpenFolder.disabled = true;
  expressionRequestSource = 'local';
  expressionRequestControl.open = false;
  syncExpressionRequestControl();
  const buffer = await file.arrayBuffer();
  initializeLayerEditor(buffer, file.name);
  setWorkspaceMode('motion');
  await activatePsd(buffer, file.name);
}

function generatedPsdLabel(item: GeneratedPsd): string {
  const readiness = item.productionReady === true
    ? '基本チェック済み'
    : item.productionReady === false
      ? '要確認'
      : '';
  return readiness ? `${item.name} · ${readiness}` : item.name;
}

async function loadGeneratedPsd(item: GeneratedPsd): Promise<void> {
  voiceControls?.stop();
  const token = ++loadToken;
  activeGeneratedPsdId = '';
  expressionRemote?.connect('');
  expressionRequestSource = 'generated';
  syncExpressionRequestControl();
  setLoadingState(item.name);
  const response = await fetch(item.url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`生成済みPSDを読み込めませんでした（${response.status}）。`);
  const buffer = await response.arrayBuffer();
  if (token !== loadToken) return;
  initializeLayerEditor(buffer, item.name);
  setWorkspaceMode('motion');
  await activatePsd(buffer, item.name);
  generatedPsdSelect.value = item.id;
  activeGeneratedPsdId = item.id;
  expressionRemote?.connect(item.id);
  generatedPsdOpenFolder.disabled = false;
  expressionRequestControl.open = false;
  expressionChoicesControl.open = false;
  syncExpressionRequestControl();
}

function readExpressionRecipient(): ExpressionRecipient {
  try {
    return localStorage.getItem(EXPRESSION_RECIPIENT_KEY) === 'claude' ? 'claude' : 'codex';
  } catch {
    return 'codex';
  }
}

function setExpressionRecipient(recipient: ExpressionRecipient): void {
  expressionRecipient = recipient;
  try {
    localStorage.setItem(EXPRESSION_RECIPIENT_KEY, recipient);
  } catch {
    // The choice is a convenience; the panel still works without storage.
  }
  syncExpressionRequestControl();
}

function syncExpressionRequestControl(): void {
  streamControls?.sync();
  const item = generatedPsds.find((candidate) => candidate.id === activeGeneratedPsdId);
  const usable = Boolean(item?.jobId);
  const unavailable = !usable && (expressionRequestSource === 'local' || Boolean(item));
  expressionRequestControl.hidden = !usable && !unavailable;
  expressionRequestBody.hidden = !usable;
  requireElement<HTMLElement>('#expression-add-hint').hidden = !usable || expressionRequestGroups.filter(group=>group.id!=='mark').every(group=>expressionGroupState(group,avatarParts).complete);
  const choiceSource = `${activeGeneratedPsdId}:${[...avatarParts].sort().join(',')}`;
  const changedSource = expressionChoicesSource !== choiceSource;
  if(changedSource){expressionChoicesSource=choiceSource;for(const input of expressionRedrawChoices)input.checked=false;for(const note of expressionNotes)note.value='';expressionChoicesControl.open=false;expressionRequestControl.open=false;}
  let missingGroups=0;
  for(const group of expressionRequestGroups) {
    const state=expressionGroupState(group,avatarParts);
    const choice=expressionChoices.find(input=>input.dataset.expressionChoice===group.id)!;
    choice.disabled=state.complete;
    choice.parentElement!.hidden=state.complete;
    if(state.complete)choice.checked=false;
    else {
      missingGroups+=1;
      if(changedSource)choice.checked=group.id!=='mark';
    }
    const redraw=expressionRedrawChoices.find(input=>input.dataset.expressionRedraw===group.id)!;
    redraw.disabled=!state.present.length;redraw.parentElement!.hidden=!state.present.length;
    const note=expressionNotes.find(input=>input.dataset.expressionNote===group.id)!;
    note.parentElement!.hidden=!redraw.checked;note.disabled=!redraw.checked;
    const status=expressionChoicesContainer.querySelector<HTMLElement>(`[data-expression-group-status="${group.id}"]`)!;
    const labels=(names:string[])=>names.map(expressionArtworkLabel).join('・');
    status.textContent=state.complete?'入っています':state.present.length?`入っています：${labels(state.present)}\n足りない絵：${labels(state.missing)}`:'まだ入っていません';
    status.dataset.complete=String(state.complete);
  }
  expressionChoicesSummary.textContent=`作ってもらう表情（足りない絵がある表情：${missingGroups}）`;
  if (usable) {
    expressionRequestSummary.textContent = '足りない絵をまとめて作ってもらえます。入っている絵を変えたいときは、表情ごとの「作り直す」を選んでください。';
  } else if (unavailable) {
    expressionRequestSummary.textContent =
      'この機能は、このツールで変換したPSD（上の一覧から選ぶPSD）で使えます。手元から開いたPSDには、絵を組み込むための変換時のデータがありません。';
  }
  for (const button of expressionRecipientButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.recipient === expressionRecipient));
  }
  for (const steps of expressionRecipientSteps) {
    steps.hidden = steps.dataset.recipientSteps !== expressionRecipient;
  }
  expressionRequestCopy.disabled = selectedExpressions().length === 0;
  expressionRequestDisclosure.hidden = expressionRecipient !== 'codex';
  expressionRequestStatus.textContent = selectedExpressions().length ? '' : missingGroups===0 ? '必要な絵はすべて入っています。変更したい表情は「作り直す」を選べます。' : '作ってもらう表情を1つ以上選んでください。';
  for (const button of startRecipientButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.startRecipient === expressionRecipient));
  }
  for (const name of startRecipientNames) {
    name.textContent = recipientLabel(expressionRecipient);
  }
  startRequestStatus.textContent = '';
}

function recipientLabel(recipient: ExpressionRecipient): string {
  return recipient === 'codex' ? 'Codex' : 'Claude Code';
}

function startRequestMessage(): string {
  const common = [
    '作成方法を指定していなければ、See-throughとCodexの画像生成の違いを説明し、どちらを使うか私に確認してください。',
    'Google Colabを使う場合は私がログインしてGPU（L4）を選び、接続を承認します。Codexの画像生成を使う場合は、元画像や切り抜きを送る前に私の同意を得てください。',
    '完成したら、プレビュー画面の一覧に新しいPSDが出ることを確かめ、品質検査の結果を報告してください。',
    '閉じた目と開いた口の絵の画像生成は、私が別に依頼するまで行わないでください。',
    'コミット・pushはしないでください。',
    'チャットに貼り付けた画像は画質が落ちることがあるため、変換には次の場所にある元の画像ファイルを使ってください。',
    '画像ファイルの場所: ',
  ];
  if (expressionRecipient === 'codex') {
    return [
      '$still2rig-psd を使い、私が渡すキャラクター画像から、まばたきと口パクを確認できるPSDを作ってください。',
      'リポジトリの AGENTS.md とスキルの手順に従ってください。',
      ...common,
    ].join('\n');
  }
  return [
    'リポジトリの AGENTS.md と .agents/skills/still2rig-psd/SKILL.md を読み、その手順で、私が渡すキャラクター画像から、まばたきと口パクを確認できるPSDを作ってください。',
    ...common,
  ].join('\n');
}

async function copyStartRequest(): Promise<void> {
  try {
    await navigator.clipboard.writeText(startRequestMessage());
    startRequestStatus.textContent = `依頼文をコピーしました。${recipientLabel(expressionRecipient)}に貼り付け、最後の行に画像ファイルの場所を書き足してください。`;
  } catch {
    startRequestStatus.textContent = 'コピーできませんでした。ブラウザのクリップボード許可を確認してください。';
  }
}

function expressionRequestMessage(item: GeneratedPsd, id: string): string {
  return expressionFlowRequest({jobId:id,name:item.name,recipient:expressionRecipient,
    groupIds:selectedGroupIds(),parts:avatarParts,redrawGroupIds:redrawGroupIds(),
    notes:Object.fromEntries(expressionNotes.map(note=>[note.dataset.expressionNote!,note.value]))});
}

async function copyExpressionRequest(): Promise<void> {
  const item = generatedPsds.find((candidate) => candidate.id === activeGeneratedPsdId);
  if (!item?.jobId || selectedExpressions().length === 0) return;
  const message = expressionRequestMessage(item, item.jobId);
  try {
    await navigator.clipboard.writeText(message);
    expressionRequestStatus.textContent = `依頼文をコピーしました。${recipientLabel(expressionRecipient)}に貼り付けてください。`;
  } catch {
    expressionRequestStatus.textContent = 'コピーできませんでした。ブラウザのクリップボード許可を確認してください。';
  }
}

async function openGeneratedPsdFolder(): Promise<void> {
  const item = generatedPsds.find((candidate) => candidate.id === generatedPsdSelect.value);
  if (!item) return;
  generatedPsdOpenFolder.disabled = true;
  const previousLabel = generatedPsdOpenFolder.textContent;
  generatedPsdOpenFolder.textContent = '開いています…';
  try {
    const response = await fetch('/api/generated-psds/open-folder', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Still2Rig-Action': 'open-generated-folder',
      },
      body: JSON.stringify({ id: item.id }),
    });
    const payload = await response.json() as { ok?: boolean; error?: string };
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || `保存先を開けませんでした（${response.status}）。`);
    }
    generatedPsdNote.textContent = `${item.name} の保存先を開きました。`;
  } catch (error) {
    generatedPsdNote.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    generatedPsdOpenFolder.textContent = previousLabel;
    generatedPsdOpenFolder.disabled = !generatedPsds.some(
      (candidate) => candidate.id === generatedPsdSelect.value,
    );
  }
}

async function refreshGeneratedPsdList(autoLoad = false): Promise<void> {
  generatedPsdRefresh.disabled = true;
  generatedPsdOpenFolder.disabled = true;
  generatedPsdNote.textContent = '生成済みPSDを検索しています…';
  try {
    const response = await fetch('/api/generated-psds', { cache: 'no-store' });
    if (!response.ok) throw new Error(`一覧の取得に失敗しました（${response.status}）。`);
    const payload = await response.json() as { items?: GeneratedPsd[] };
    generatedPsds = Array.isArray(payload.items) ? payload.items : [];
    const previousValue = generatedPsdSelect.value;
    generatedPsdSelect.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = generatedPsds.length
      ? '生成済みPSDを選択'
      : '生成済みPSDはありません';
    generatedPsdSelect.append(placeholder);
    for (const item of generatedPsds) {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = generatedPsdLabel(item);
      generatedPsdSelect.append(option);
    }
    generatedPsdSelect.disabled = generatedPsds.length === 0;
    generatedPsdNote.textContent = generatedPsds.length
      ? `${generatedPsds.length}件を検出しました。新しいPSDを先頭に表示しています。`
      : '生成が完了したPSDはここへ自動的に表示されます。';
    if (generatedPsds.some((item) => item.id === previousValue)) {
      generatedPsdSelect.value = previousValue;
      generatedPsdOpenFolder.disabled = false;
    }
    if (autoLoad && generatedPsds[0]) {
      await loadGeneratedPsd(generatedPsds[0]);
    } else if (!avatar && generatedPsds.length > 0) {
      api.setLabel('生成済みPSDを選択できます', '一覧から選ぶか、手元のPSDを読み込んでください。', 0);
    }
  } catch (error) {
    generatedPsds = [];
    generatedPsdSelect.disabled = true;
    generatedPsdOpenFolder.disabled = true;
    generatedPsdSelect.replaceChildren(new Option('一覧を取得できませんでした', ''));
    generatedPsdNote.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    generatedPsdRefresh.disabled = false;
    syncExpressionRequestControl();
  }
}

function setAvatarControlsDisabled(disabled: boolean): void {
  const controls: Array<HTMLInputElement | HTMLButtonElement> = [
    eyeControl,
    mouthControl,
    blinkToggle,
    zoomControl,
    pointerLook,
    viewReset,
    ...cameraButtons, ...moodButtons,
    ...lookButtons, conversationToggle, detailToggle, saveDetail,
    ...modeButtons,
    ...actionButtons.querySelectorAll<HTMLButtonElement>('button'), actionSpeedInput,
    ...presetButtons,
    ...document.querySelectorAll<HTMLButtonElement>('[data-expression-preset]'),
    ...Object.values(tuningInputs),
    ...[...advancedControls.values()].flatMap((control) => [control.range, control.number]),
    advancedReset,
    demoStart,
    demoStop,
  ];
  for (const control of controls) control.disabled = disabled;
  runtimeSelect.disabled = disabled;
  saveDetail.disabled = disabled || !detailModelHash;
  cameraTab.disabled = disabled;
  cameraControls?.setAvatarReady(!disabled);
  voiceControls?.setAvatarReady(!disabled);
  if (!disabled) setCameraConflicts(cameraActive);
}

function setCameraConflicts(active: boolean): void {
  cameraActive = active;
  pointerLook.disabled = active || avatar?.runtimeKind !== 'extended';
  if (active) setLookTarget(null);
  for (const button of lookButtons) button.disabled = active || !avatar;
  const anyActive = active || voiceActive;
  cameraActiveIndicator.hidden = !anyActive;
  cameraTab.setAttribute('aria-label', anyActive ? 'カメラで動かす（動作中）' : 'カメラで動かす');
  motionCameraConflict.hidden = !anyActive;
  motionCameraConflict.textContent = [active ? requireElement<HTMLElement>('#camera-conflict').textContent : '', voiceActive ? requireElement<HTMLElement>('#voice-conflict').textContent : ''].filter(Boolean).join(' ');
  eyeControl.disabled = active || !avatar;
  mouthControl.disabled = anyActive || !avatar;
  blinkToggle.disabled = active || !avatar;
  demoStart.disabled = anyActive || !avatar;
  demoStop.disabled = anyActive || !avatar;
  advancedReset.disabled = anyActive || !avatar;
  let missingExpression = false;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-expression-preset]')) {
    const state = expressionPresetAvailability(button.dataset.expressionPreset!, avatarParts);
    button.disabled = !avatar || !state.available;
    button.title = state.reason;
    if (avatar && !state.available) {
      missingExpression = true;
      button.setAttribute('aria-describedby', 'expression-unavailable-note');
    } else {
      button.removeAttribute('aria-describedby');
    }
  }
  requireElement<HTMLElement>('#expression-unavailable-note').hidden = !missingExpression;
  const trackedParameters = new Set<PsdMotionParameterName>([
    'angleX', 'angleY', 'angleZ', 'body', 'eyeOpenL', 'eyeOpenR',
    'eyeX', 'eyeY', 'mouthOpen',
  ]);
  const hasHangingHeadwear = avatar?.hasHangingHeadwear() ?? false;
  const hasAuthoredHem = avatar?.hasAuthoredHem() ?? false;
  const hasBow = activeRig?.layers.some(layer => layer.motionRegions?.some(region => region.bows?.length));
  for (const [name, control] of advancedControls) {
    if (control.definition.group === 'pose') {
      const available = avatar?.hasWeightShift();
      control.range.disabled = control.number.disabled = !available;
      control.unavailable.hidden = Boolean(available);
      control.unavailable.textContent = 'このPSDでは重心を移せる範囲の胴体が見つかりませんでした。';
      continue;
    }
    const part = name === 'eyeSurprised' ? 'eyes_surprised' : name === 'eyeShy' ? 'eyes_shy' : name === 'eyeFlustered' ? 'eyes_flustered' : name === 'eyeHalf' ? 'eyes_half' : name === 'eyeSad' ? 'eyes_sad' : name === 'eyeAngry' ? 'eyes_angry' : name === 'mouthFrown' ? 'mouth_frown' : name.startsWith('eyeSmile') ? 'eye_smile' : name === 'blush' || name === 'tears' || name === 'sweat' ? name : name === 'angerMark' ? 'anger_mark' : name === 'mouthLaugh' ? 'mouth_laugh' : name === 'mouthRound' ? 'mouth_round' : null;
    const detailParts = detailLayers[name as keyof typeof detailLayers];
    const missingOrnament = name === 'detailOrnamentRoot' && !hasHangingHeadwear;
    const detailMissing = name === 'hairPeriodSeconds' || name === 'hairAfterMotion'
      ? !activeRig?.layers.some(layer => layer.strands?.length)
      : detailParts && !detailParts.some(candidate => avatarParts.has(candidate)) && !(name === 'detailAccessory' && (hasHangingHeadwear || hasBow))
        && !(name === 'detailSkirt' && hasAuthoredHem);
    const missing = Boolean(missingOrnament || detailMissing || (part && !avatarParts.has(part)));
    control.unavailable.hidden = !missing;
    control.unavailable.textContent = missingOrnament ? 'このPSDでは、揺らせる縦長の髪飾りを検出できませんでした。' :
      detailMissing ? 'この動きに使える独立したパーツがありません。' : missing ? `このPSDには${PARAMETER_LABELS[name]}の絵がありません。` : '';
    const disabled = !avatar || (isExtendedMotionGroup(control.definition.group) && avatar.runtimeKind !== 'extended') ||
      missing || (active && trackedParameters.has(name)) || (voiceActive && name === 'mouthOpen');
    control.range.disabled = disabled;
    control.number.disabled = disabled;
  }
  if (anyActive) cancelDemo();
}

function installEventListeners(): void {
  actionButtons.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]');
    if (!button || button.disabled || !avatar?.setAction(button.dataset.action!, { speed: actionSpeed })) return;
    cancelDemo();
    selectedAction = button.dataset.action!;
    if (currentMode === 'static' && selectedAction !== 'none') selectMode('physics');
    for (const item of actionButtons.querySelectorAll<HTMLButtonElement>('button')) {
      item.setAttribute('aria-pressed', String(item === button));
    }
    void livePublisher?.orderChanged();
  });
  actionSpeedInput.addEventListener('input', () => {
    actionSpeed = Number(actionSpeedInput.value) / 100;
    actionSpeedValue.value = `${actionSpeedInput.value}%`;
    avatar?.setAction(selectedAction, { speed: actionSpeed });
    void livePublisher?.orderChanged();
  });
  runtimeSelect.addEventListener('change', () => {
    try { selectRuntime(runtimeSelect.value === 'extended' ? 'extended' : 'original'); }
    catch {
      if (avatar) syncRuntimeControls(avatar.runtimeKind);
      detailStatus.textContent = '動きの方式を切り替えられませんでした。';
    }
  });
  saveDetail.addEventListener('click', () => {
    if (!detailModelHash) return;
    const storage = detailStorage();
    const saved = readStoredPsdMotionProfile(storage, detailModelHash);
    if (saved.ok) {
      saved.profile.runtimeKind = avatar?.runtimeKind ?? DEFAULT_AVATAR_RUNTIME;
      for (const { key } of extendedDefinitions) saved.profile.parameters[key] = profileParameters[key];
    }
    const ok = saved.ok && saveStoredPsdMotionProfile(storage, detailModelHash, saved.profile).ok;
    detailStatus.textContent = ok ? 'このブラウザに保存しました。次に同じPSDを開くと反映されます。' : 'このブラウザに保存できませんでした。';
  });
  for (const button of lookButtons) button.addEventListener('click', () => {
    api.setProfileParameter('eyeX', Number(button.dataset.look));
  });
  conversationToggle.addEventListener('click', () => {
    profileParameters.conversationMotion = profileParameters.conversationMotion ? 0 : 1;
    applyAvatarMotionMode(currentMode);
    void livePublisher?.orderChanged();
  });
  detailToggle.addEventListener('click', () => {
    profileParameters.detailMotion = profileParameters.detailMotion ? 0 : 1;
    applyAvatarMotionMode(currentMode);
    void livePublisher?.orderChanged();
  });
  createAdvancedParameterControls();
  const expressionButtons = requireElement<HTMLElement>('#expression-buttons');
  for (const [index, preset] of expressionPresets.entries()) {
    const button = document.createElement('button'); button.type = 'button';
    button.dataset.expressionPreset = preset.id; button.textContent = preset.label;
    const shortcut = document.createElement('kbd'); shortcut.className = 'expression-shortcut';
    shortcut.textContent = String(index + 1); shortcut.setAttribute('aria-hidden', 'true');
    button.append(shortcut); button.setAttribute('aria-keyshortcuts', String(index + 1));
    button.setAttribute('aria-pressed', String(preset.id === 'neutral'));
    button.addEventListener('click', () => selectExpression(preset.id));
    const option = document.createElement('span'); option.className = 'expression-option';
    option.append(button); expressionButtons.append(option);
  }
  cameraControls = installCameraControls({
    input(input, weight) {
      if (input && avatar?.runtimeKind === 'extended') {
        const { body, ...measured } = input;
        // Conversation motion already supplies lean. Otherwise retain the webcam
        // estimate for balance, while the shoulder turn follows the measured head.
        api.setTrackingInput(profileParameters.conversationMotion ? measured : { ...measured, estimatedBody: body }, weight);
      } else api.setTrackingInput(input, weight);
    },
    active(active) { setCameraConflicts(active); if (active) livePublisher?.enable(); },
  });
  voiceControls = installVoiceControls({
    level: setVoiceMouth,
    active(active) { voiceActive = active; setCameraConflicts(cameraActive); if (active) livePublisher?.enable(); },
  });
  streamControls = installStreamControls(() => activeGeneratedPsdId, () => livePublisher?.enable(), () => avatar?.runtimeKind ?? DEFAULT_AVATAR_RUNTIME);
  livePublisher = createLivePublisher(() => {
    advanceExpression(performance.now());
    return activeGeneratedPsdId && avatar ? {
    psd: activeGeneratedPsdId, input: liveInput, weight: liveWeight, voiceMouth, lookTarget: liveLookTarget,
    activeExpression: selectedExpressionId ?? 'neutral',
    activeAction: avatar.runtimeKind === 'extended' && selectedAction !== 'none' ? selectedAction : null,
    actionSpeed,
    ...(avatar.runtimeKind === 'extended' ? {
      cameraPreset,
      cameraView: cameraPreset === null ? {
        x: viewOffsetX / (activeRig?.canvas.w ?? canvas.width),
        y: viewOffsetY / (activeRig?.canvas.h ?? canvas.height),
        scale: viewScale,
      } : null,
    } : {}),
    layerOrder: layerOrderSignature(currentLayerOrder) === layerOrderSignature(originalLayerOrder) ? null : [...currentLayerOrder],
    settings: { runtimeKind: avatar.runtimeKind, mode: currentMode, autoBlink: autoBlinkEnabled, eyeOpen, mouthOpen,
      parameters: { ...profileParameters }, tuning: { ...motionTuning } },
    } : null;
  }, message => streamControls?.status(message));
  expressionRemote = installExpressionRemoteControls(livePublisher.source, selectExpression);
  canvas.getContext('webgl', {
    alpha: true,
    stencil: true,
    antialias: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
  });

  motionTab.addEventListener('click', () => setWorkspaceMode('motion'));
  layerEditTab.addEventListener('click', () => setWorkspaceMode('layers'));
  cameraTab.addEventListener('click', () => setWorkspaceMode('camera'));
  moveLayerFront.addEventListener('click', () => {
    hideCanvasPickMenu();
    void moveSelectedLayer('front');
  });
  moveLayerBack.addEventListener('click', () => {
    hideCanvasPickMenu();
    void moveSelectedLayer('back');
  });
  openLayerList.addEventListener('click', () => {
    hideCanvasPickMenu(true);
    layerOrderDetails.open = true;
    openLayerList.setAttribute('aria-expanded', 'true');
    const panelRect = controlPanel.getBoundingClientRect();
    const detailsRect = layerOrderDetails.getBoundingClientRect();
    controlPanel.scrollTo({
      top: controlPanel.scrollTop + detailsRect.top - panelRect.top,
      behavior: 'smooth',
    });
  });
  layerOrderDetails.addEventListener('toggle', () => {
    openLayerList.setAttribute('aria-expanded', String(layerOrderDetails.open));
  });
  layerOrderList.addEventListener('dragover', (event) => {
    if (!draggedLayerId || layerEditBusy || showingOriginal) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    updateLayerDropIndicator(event.clientY);
  });
  layerOrderList.addEventListener('drop', (event) => {
    if (!draggedLayerId || layerEditBusy || showingOriginal) return;
    event.preventDefault();
    const draggedId = draggedLayerId;
    const nextDisplayOrder = droppedLayerDisplayOrder();
    clearLayerOrderDragUi();
    if (!nextDisplayOrder) return;
    const nextOrder = nextDisplayOrder.reverse();
    if (layerOrderSignature(nextOrder) === layerOrderSignature(currentLayerOrder)) {
      announceLayerEdit('位置は変わっていません。右端の点々を別の場所まで動かしてください。');
      renderLayerEditor();
      return;
    }
    void commitLayerOrder(
      nextOrder,
      `${editableLayers.find((candidate) => candidate.id === draggedId)?.label ?? '選んだ部分'}の重なりを変更しました。`,
    );
  });
  beforeAfterToggle.addEventListener('click', () => {
    void toggleOriginalPreview();
  });
  undoLayerEdit.addEventListener('click', () => {
    void undoLastLayerEdit();
  });
  resetLayerEdit.addEventListener('click', () => {
    void resetLayerEdits();
  });
  saveLayerEdit.addEventListener('click', () => {
    void saveEditedPsd();
  });
  window.addEventListener('beforeunload', (event) => {
    if (!hasUnsavedLayerChanges()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !canvasPickMenu.hidden) hideCanvasPickMenu();
    const choices = [...document.querySelectorAll<HTMLButtonElement>('[data-expression-preset]')]
      .map(button => ({id:button.dataset.expressionPreset!,disabled:button.disabled}));
    const expression = expressionShortcut(event, choices);
    if (expression) { event.preventDefault(); selectExpression(expression); }
  });
  window.addEventListener('resize', () => {
    if (layerProcessingActive) syncLayerProcessingBounds();
  });

  psdFileInput.addEventListener('change', () => {
    const file = psdFileInput.files?.[0];
    psdFileInput.value = '';
    if (!file) return;
    void loadLocalPsd(file).catch(showLoadError);
  });

  generatedPsdSelect.addEventListener('change', () => {
    const item = generatedPsds.find((candidate) => candidate.id === generatedPsdSelect.value);
    if (!item) return;
    if (!confirmDiscardLayerChanges()) {
      generatedPsdSelect.value = activeGeneratedPsdId;
      return;
    }
    void loadGeneratedPsd(item).catch(showLoadError);
  });
  generatedPsdRefresh.addEventListener('click', () => {
    void refreshGeneratedPsdList(!avatar).catch(showLoadError);
  });
  generatedPsdOpenFolder.addEventListener('click', () => {
    void openGeneratedPsdFolder();
  });
  expressionRequestCopy.addEventListener('click', () => {
    void copyExpressionRequest();
  });
  for (const choice of expressionChoices) choice.addEventListener('change', syncExpressionRequestControl);
  for(const choice of expressionRedrawChoices)choice.addEventListener('change',syncExpressionRequestControl);
  document.querySelector<HTMLAnchorElement>('#expression-add-hint a')?.addEventListener('click',()=>{expressionRequestControl.open=true;});
  for (const button of expressionRecipientButtons) {
    button.addEventListener('click', () => {
      setExpressionRecipient(button.dataset.recipient === 'claude' ? 'claude' : 'codex');
    });
  }
  startRequestCopy.addEventListener('click', () => {
    void copyStartRequest();
  });
  for (const button of startRecipientButtons) {
    button.addEventListener('click', () => {
      setExpressionRecipient(button.dataset.startRecipient === 'claude' ? 'claude' : 'codex');
    });
  }

  let fileDragDepth = 0;
  const hasFiles = (event: DragEvent): boolean =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');
  const hideDropOverlay = (): void => {
    fileDragDepth = 0;
    document.body.dataset.fileDragging = 'false';
    dropOverlay.setAttribute('aria-hidden', 'true');
  };
  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    fileDragDepth += 1;
    document.body.dataset.fileDragging = 'true';
    dropOverlay.setAttribute('aria-hidden', 'false');
  });
  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    fileDragDepth = Math.max(0, fileDragDepth - 1);
    if (fileDragDepth === 0) hideDropOverlay();
  });
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files ?? []);
    hideDropOverlay();
    const file = files.find(isPsdFile) ?? files[0];
    if (!file) return;
    void loadLocalPsd(file).catch(showLoadError);
  });

  eyeControl.addEventListener('input', () => {
    cancelDemo();
    api.setState(Number(eyeControl.value) / 100, mouthOpen);
    syncControls();
    api.setLabel('手動操作', '目の開閉を調整中', Number(eyeControl.value) / 100);
  });
  mouthControl.addEventListener('input', () => {
    cancelDemo();
    api.setState(eyeOpen, Number(mouthControl.value) / 100);
    syncControls();
    api.setLabel('手動操作', '口の開閉を調整中', Number(mouthControl.value) / 100);
  });
  blinkToggle.addEventListener('click', () => {
    cancelDemo();
    api.setAutoBlink(!autoBlinkEnabled);
    api.setLabel(
      '自動まばたき',
      autoBlinkEnabled ? '自然な間隔で自動的にまばたきします。' : '自動まばたきを停止しました。',
      autoBlinkEnabled ? 1 : 0,
    );
  });
  zoomControl.addEventListener('input', () => {
    setViewScale(Number(zoomControl.value) / 100);
    api.setLabel('表示操作', `倍率 ${zoomControl.value}%`, Number(zoomControl.value) / 200);
  });
  for (const button of cameraButtons) button.addEventListener('click', () => {
    if (isCameraPreset(button.dataset.cameraPreset)) chooseCameraPreset(button.dataset.cameraPreset);
  });
  for (const button of moodButtons) button.addEventListener('click', () => {
    const key = button.dataset.moodEffect;
    if (avatar?.runtimeKind !== 'extended' || (key !== 'foreheadShadow' && key !== 'eyeDim')) return;
    const definition = advancedControls.get(key)?.definition;
    if (definition) applyProfileParameter(definition, profileParameters[key] > 0 ? 0 : key === 'foreheadShadow' ? .85 : .90);
  });
  viewReset.addEventListener('click', () => {
    viewOffsetX = 0;
    viewOffsetY = 0;
    viewScale = DEFAULT_VIEW_SCALE;
    setCameraSelection('full');
    avatar?.resetDragMotion();
    syncViewTransform();
    if (avatar?.runtimeKind === 'extended') void livePublisher?.orderChanged();
    api.setLabel('表示をリセット', '位置と倍率を初期状態へ戻しました。', 0);
  });
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !avatar) return;
    dragState = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startClientX: event.clientX,
      startClientY: event.clientY,
      clientX: event.clientX,
      clientY: event.clientY,
      time: performance.now(),
      moved: false,
    };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    const threshold = dragState.pointerType === 'touch' ? 10 : 5;
    if (!dragState.moved) {
      const distance = Math.hypot(
        event.clientX - dragState.startClientX,
        event.clientY - dragState.startClientY,
      );
      if (distance <= threshold) return;
      readCameraView();
      if (avatar?.runtimeKind === 'extended') {
        setCameraSelection(null);
        void livePublisher?.orderChanged();
      }
      dragState.moved = true;
      avatar?.setDragMotion(0, 0, true);
      document.body.dataset.avatarDragging = 'true';
      hideCanvasPickMenu(true);
    }
    const rect = canvas.getBoundingClientRect();
    const deltaX = ((event.clientX - dragState.clientX) / rect.width) * canvas.width;
    const deltaY = ((event.clientY - dragState.clientY) / rect.height) * canvas.height;
    const now = performance.now();
    const elapsed = Math.max(8, Math.min(50, now - dragState.time));
    viewOffsetX += deltaX;
    viewOffsetY += deltaY;
    avatar?.setDragMotion(deltaX / elapsed / 4, deltaY / elapsed / 4, true);
    dragState.clientX = event.clientX;
    dragState.clientY = event.clientY;
    dragState.time = now;
    syncViewTransform();
  });
  const endDrag = (event: PointerEvent, allowSelection: boolean) => {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    const completedGesture = dragState;
    dragState = null;
    avatar?.setDragMotion(0, 0, false);
    document.body.dataset.avatarDragging = 'false';
    if (allowSelection && !completedGesture.moved) {
      pickLayerFromCanvas(event.clientX, event.clientY);
    }
  };
  canvas.addEventListener('pointerup', (event) => endDrag(event, true));
  canvas.addEventListener('pointercancel', (event) => endDrag(event, false));
  canvas.addEventListener('lostpointercapture', (event) => endDrag(event, false));
  pointerLook.addEventListener('change', () => {
    if (pointerLook.checked) void livePublisher?.orderChanged();
    else setLookTarget(null);
  });
  installPointerLook(canvas, setLookTarget, () => {
    if (!activeRig || avatar?.runtimeKind !== 'extended' || !pointerLook.checked ||
        workspaceMode !== 'motion' || cameraActive || dragState?.moved) return null;
    return { rig: activeRig, scale: viewScale, offsetX: viewOffsetX, offsetY: viewOffsetY };
  });
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    readCameraView();
    setViewScale(viewScale * Math.exp(-event.deltaY * 0.001), canvasPoint(event.clientX, event.clientY));
    api.setLabel('表示操作', `倍率 ${Math.round(viewScale * 100)}%`, viewScale / 2);
  }, { passive: false });
  for (const button of modeButtons) button.addEventListener('click', () => {
    cancelDemo();
    selectMode((button.dataset.mode ?? 'static') as QaMode);
  });
  for (const button of presetButtons) button.addEventListener('click', () => {
    const preset = button.dataset.motionPreset as Exclude<MotionPreset, 'custom'>;
    if (!MOTION_PRESETS[preset]) return;
    cancelDemo();
    applyMotionTuning(motionPresetTuning(preset, avatar?.runtimeKind), preset);
    if (avatar?.runtimeKind === 'extended') {
      profileParameters.poseStrength = PRESET_POSE_STRENGTH[preset];
      syncAdvancedParameterControl('poseStrength');
      applyAvatarMotionMode(currentMode);
      void livePublisher?.orderChanged();
    }
    api.setLabel(
      '動きの強さを変更',
      `「${PRESET_LABELS[preset]}」に切り替えました。`,
      motionTuning.intensity / 2,
    );
  });
  for (const id of tuningInputIds) {
    tuningInputs[id]!.addEventListener('input', () => {
      cancelDemo();
      const key = tuningKeys[id];
      applyMotionTuning({ ...motionTuning, [key]: Number(tuningInputs[id]!.value) / 100 });
      api.setLabel(
        '動きの強さを調整',
        `${tuningInputs[id].labels?.[0]?.querySelector('span')?.textContent ?? '動きの強さ'}を${tuningInputs[id]!.value}%に設定しました。`,
        Number(tuningInputs[id]!.value) / Number(tuningInputs[id]!.max),
      );
    });
  }
  advancedReset.addEventListener('click', () => {
    cancelDemo();
    resetAdvancedProfileParameters();
  });
  demoStart.addEventListener('click', () => { void runDemo(); });
  demoStop.addEventListener('click', () => {
    cancelDemo();
    api.setState(1, 0); syncControls(); selectMode('static');
    api.setLabel('停止しました', '自由に操作できます。', 0);
  });
  syncControls();
  syncBlinkControls();
  syncMotionTuningControls();
  setAvatarControlsDisabled(true);
  document.body.dataset.workspaceMode = 'motion';
  layerEditorUnavailable.textContent = 'PSDを読み込むと、重なりを修正できます。';
  layerEditorUnavailable.hidden = false;
  layerEditorContent.hidden = true;
}

async function run(): Promise<void> {
  installEventListeners();
  const params = new URLSearchParams(window.location.search);
  const psdUrl = params.get('psd');
  await refreshGeneratedPsdList(!psdUrl && params.get('autoload') !== '0');
  if (!psdUrl) return;
  const selectedModel = psdUrl.split('/').pop() ?? 'avatar.psd';
  try {
    const response = await fetch(psdUrl);
    if (!response.ok) throw new Error(`PSD fetch failed: ${response.status}`);
    const buffer = await response.arrayBuffer();
    initializeLayerEditor(buffer, selectedModel);
    await activatePsd(buffer, selectedModel);
  } catch (error) {
    showLoadError(error);
  }
}

void run();
