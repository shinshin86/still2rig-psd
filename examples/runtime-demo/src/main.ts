import { loadAvatar, type PsdAvatar } from 'still2rig-psd-runtime';
import { bindCameraGestures } from './cameraGestures';
import {
  buildSnippet,
  type CameraPresetId,
  type DemoCodeState,
  type ExpressionId,
  type SnippetTab,
} from './codeSnippets';
import { createVoiceController } from './voiceDemo';

interface ShowcaseModel {
  id: 'starry' | 'gothic';
  label: string;
  fileName: string;
}

const MODELS: Record<'starry' | 'gothic', ShowcaseModel> = {
  starry: {
    id: 'starry',
    label: 'ミコ（アイドル衣装）',
    fileName: 'miko-starry-idol.psd',
  },
  gothic: {
    id: 'gothic',
    label: 'ミコ（ゴスロリ衣装）',
    fileName: 'miko-gothic-lolita.psd',
  },
};

const EXPRESSION_IDS: ExpressionId[] = [
  'neutral',
  'joy',
  'shy',
  'angry',
  'sad',
  'surprised',
  'flustered',
  'unamused',
  'wink',
];

const MODEL_BASE_URL = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_MODEL_BASE_URL || './models')
  .replace(/\/+$/, '');
const VOICE_BASE_URL = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_VOICE_BASE_URL || './voice')
  .replace(/\/+$/, '');
const VOICE_LINES = [
  { file: 'miko-hello.wav', text: 'こんにちは、ミコだよ！今日も一緒に楽しもうね。' },
  { file: 'miko-one-picture.wav', text: 'この動き、ぜんぶ一枚の絵から作ってるんだよ。' },
  { file: 'miko-lipsync.wav', text: '声に合わせて、口もちゃんと動くでしょ？' },
];
let nextVoiceLine = 0;

const canvas = document.querySelector<HTMLCanvasElement>('#avatar-canvas')!;
const stageViewport = document.querySelector<HTMLDivElement>('#stage-viewport')!;
const stageOverlay = document.querySelector<HTMLDivElement>('#stage-overlay')!;
const overlayTitle = document.querySelector<HTMLHeadingElement>('#overlay-title')!;
const overlayMessage = document.querySelector<HTMLParagraphElement>('#overlay-message')!;
const overlayOpenBtn = document.querySelector<HTMLButtonElement>('#overlay-open-btn')!;
const statusDot = document.querySelector<HTMLSpanElement>('#status-dot')!;
const statusText = document.querySelector<HTMLSpanElement>('#status-text')!;
const openFileBtn = document.querySelector<HTMLButtonElement>('#open-file-btn')!;
const psdFileInput = document.querySelector<HTMLInputElement>('#psd-file-input')!;
const lookToggle = document.querySelector<HTMLButtonElement>('#look-toggle')!;
const actionGrid = document.querySelector<HTMLDivElement>('#action-grid')!;
const actionSpeedInput = document.querySelector<HTMLInputElement>('#action-speed')!;
const actionSpeedOutput = document.querySelector<HTMLOutputElement>('#action-speed-output')!;
const actionSpeedLabel = document.querySelector<HTMLSpanElement>('#action-speed-label')!;
const foreheadShadowInput = document.querySelector<HTMLInputElement>('#forehead-shadow')!;
const foreheadShadowOutput = document.querySelector<HTMLOutputElement>('#forehead-shadow-output')!;
const eyeDimInput = document.querySelector<HTMLInputElement>('#eye-dim')!;
const eyeDimOutput = document.querySelector<HTMLOutputElement>('#eye-dim-output')!;
const poseStrengthInput = document.querySelector<HTMLInputElement>('#pose-strength')!;
const poseStrengthOutput = document.querySelector<HTMLOutputElement>('#pose-strength-output')!;
const hairWindInput = document.querySelector<HTMLInputElement>('#hair-wind')!;
const hairWindOutput = document.querySelector<HTMLOutputElement>('#hair-wind-output')!;
const resetTuningBtn = document.querySelector<HTMLButtonElement>('#reset-tuning-btn')!;
const resetCameraBtn = document.querySelector<HTMLButtonElement>('#reset-camera-btn')!;
const sampleVoiceBtn = document.querySelector<HTMLButtonElement>('#sample-voice-btn')!;
const micVoiceBtn = document.querySelector<HTMLButtonElement>('#mic-voice-btn')!;
const voiceMeterFill = document.querySelector<HTMLDivElement>('#voice-meter-fill')!;
const voiceMeterLabel = document.querySelector<HTMLSpanElement>('#voice-meter-label')!;
const voiceNote = document.querySelector<HTMLParagraphElement>('#voice-note')!;
const codeDesc = document.querySelector<HTMLParagraphElement>('#code-desc')!;
const codeOutput = document.querySelector<HTMLElement>('#code-output')!;
const copyCodeBtn = document.querySelector<HTMLButtonElement>('#copy-code-btn')!;

const modelButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-model]'));
const bgButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-bg]'));
const exprButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-expr]'));
const cameraButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-camera]'));
const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tab]'));

const voice = createVoiceController();
let avatar: PsdAvatar | null = null;
let loadSequence = 0;
let activeTab: SnippetTab = 'live';
let currentSnippetCode = '';

const state: DemoCodeState = {
  modelFileName: MODELS.starry.fileName,
  expression: 'neutral',
  action: null,
  actionSpeed: 1,
  cameraPreset: 'full',
  manualCamera: null,
  lookFollow: true,
  foreheadShadow: 0,
  eyeDim: 0,
  poseStrength: 1,
  hairWind: 1,
  voiceActive: false,
  lastCommand: null,
};

function setStatus(kind: 'ready' | 'loading' | 'error', text: string) {
  statusDot.className = `status-dot${kind === 'ready' ? '' : ` ${kind}`}`;
  statusText.textContent = text;
}

function showOverlay(title: string, message: string, showPicker = false) {
  overlayTitle.textContent = title;
  overlayMessage.textContent = message;
  overlayOpenBtn.hidden = !showPicker;
  stageOverlay.hidden = false;
}

function hideOverlay() {
  stageOverlay.hidden = true;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function highlightLineTokens(rawLine: string): string {
  const commentIndex = rawLine.indexOf('//');
  const codePart = commentIndex >= 0 ? rawLine.slice(0, commentIndex) : rawLine;
  const commentPart = commentIndex >= 0 ? rawLine.slice(commentIndex) : '';

  const tokenRegex = /('[^']*'|"[^"]*"|\b(?:import|from|const|let|await|function|return|new|null|true|false)\b|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_]\w*(?=\())/g;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(codePart)) !== null) {
    result += escapeHtml(codePart.slice(lastIndex, match.index));
    const tok = match[0];
    if (tok.startsWith("'") || tok.startsWith('"')) {
      result += `<span class="tok-str">${escapeHtml(tok)}</span>`;
    } else if (/^\d/.test(tok)) {
      result += `<span class="tok-num">${escapeHtml(tok)}</span>`;
    } else if (/^(import|from|const|let|await|function|return|new|null|true|false)$/.test(tok)) {
      result += `<span class="tok-kw">${escapeHtml(tok)}</span>`;
    } else {
      result += `<span class="tok-fn">${escapeHtml(tok)}</span>`;
    }
    lastIndex = match.index + tok.length;
  }
  result += escapeHtml(codePart.slice(lastIndex));
  if (commentPart) {
    result += `<span class="tok-com">${escapeHtml(commentPart)}</span>`;
  }
  return result || ' ';
}

function renderCodePanel() {
  const snippet = buildSnippet(activeTab, state);
  currentSnippetCode = snippet.code;
  codeDesc.textContent = snippet.description;
  const lines = snippet.code.split('\n');
  codeOutput.innerHTML = lines
    .map((line, idx) => {
      const isHighlighted = snippet.highlightLine === idx + 1;
      return `<span class="code-line${isHighlighted ? ' highlighted' : ''}">${highlightLineTokens(line)}</span>`;
    })
    .join('');
}

function syncPressedButtons(buttons: HTMLButtonElement[], matchValue: string | null, attr: string) {
  for (const btn of buttons) {
    btn.setAttribute('aria-pressed', String((btn.getAttribute(attr) ?? '') === (matchValue ?? '')));
  }
}

function rebuildActionButtons(loaded: PsdAvatar) {
  const items = loaded.getAvailableActions();
  const labelMap: Record<string, string> = {
    hop: 'ぴょんぴょん',
    groove: 'リズムに乗る',
    wave: '手を振る',
  };
  actionGrid.innerHTML = '';

  const noneBtn = document.createElement('button');
  noneBtn.type = 'button';
  noneBtn.className = 'ctrl-btn';
  noneBtn.dataset.action = '';
  noneBtn.textContent = 'なし';
  noneBtn.setAttribute('aria-pressed', String(state.action === null));
  actionGrid.appendChild(noneBtn);

  for (const item of items) {
    if (item.id === 'none') continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ctrl-btn';
    btn.dataset.action = item.id;
    btn.textContent = labelMap[item.id] ?? item.label;
    btn.setAttribute('aria-pressed', String(state.action === item.id));
    actionGrid.appendChild(btn);
  }
}

function probeExpressionAvailability(loaded: PsdAvatar) {
  const current = state.expression;
  for (const id of EXPRESSION_IDS) {
    const btn = exprButtons.find(b => b.dataset.expr === id);
    if (!btn) continue;
    const ok = loaded.setExpression(id);
    btn.disabled = !ok;
  }
  const restored = loaded.setExpression(current) ? current : 'neutral';
  if (restored === 'neutral') loaded.setExpression('neutral');
  state.expression = restored;
  syncPressedButtons(exprButtons, state.expression, 'data-expr');
}

function applyCurrentControls(loaded: PsdAvatar) {
  loaded.setExpression(state.expression);
  loaded.setAction(state.action, { speed: state.actionSpeed });
  loaded.setCameraPreset(state.cameraPreset, { duration: 0 });
  loaded.setMoodEffects({ foreheadShadow: state.foreheadShadow, eyeDim: state.eyeDim });
  loaded.setMotionStyle({ poseStrength: state.poseStrength });
  loaded.setHairMotion({ wind: state.hairWind });
  if (!state.lookFollow) loaded.setLookTarget(null);
}

async function mountPsdBuffer(buffer: ArrayBuffer, displayLabel: string, fileName: string) {
  const seq = ++loadSequence;
  setStatus('loading', `${displayLabel} を読み込んでいます...`);
  showOverlay('読み込み中...', `${displayLabel} を準備しています。`);
  resetCameraGestures();
  canvas.classList.remove('camera-ready');

  if (avatar) {
    avatar.dispose();
    avatar = null;
  }

  try {
    const loaded = await loadAvatar(canvas, buffer);
    if (seq !== loadSequence) {
      loaded.dispose();
      return;
    }
    avatar = loaded;
    state.modelFileName = fileName;
    probeExpressionAvailability(loaded);
    rebuildActionButtons(loaded);
    applyCurrentControls(loaded);
    state.manualCamera = null;
    syncPressedButtons(cameraButtons, state.cameraPreset, 'data-camera');
    canvas.classList.add('camera-ready');
    hideOverlay();
    setStatus('ready', `表示中：${displayLabel}`);
    renderCodePanel();
  } catch (err) {
    if (seq !== loadSequence) return;
    const reason = err instanceof Error ? err.message : 'PSD の読み込みに失敗しました。';
    setStatus('error', '読み込みできませんでした');
    showOverlay('PSD を表示できませんでした', reason, true);
  }
}

async function loadPresetModel(id: 'starry' | 'gothic') {
  const spec = MODELS[id];
  syncPressedButtons(modelButtons, id, 'data-model');
  const url = `${MODEL_BASE_URL}/${spec.fileName}`;
  const seq = ++loadSequence;
  setStatus('loading', `${spec.label} を取得しています...`);
  showOverlay('読み込み中...', `${spec.label} の PSD を読み込んでいます。`);

  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `見本の PSD（${spec.fileName}）が見つかりませんでした。手元の PSD ファイルをここにドラッグして開いてください。`,
      );
    }
    const buffer = await response.arrayBuffer();
    if (seq !== loadSequence) return;
    // Reset sequence back one so mountPsdBuffer's increment matches cleanly
    loadSequence -= 1;
    await mountPsdBuffer(buffer, spec.label, spec.fileName);
  } catch (err) {
    if (seq !== loadSequence) return;
    const msg = err instanceof Error ? err.message : '見本の PSD を読み込めませんでした。';
    setStatus('error', '見本の PSD がありません');
    showOverlay('見本の PSD が見つかりません', msg, true);
  }
}

async function handleLocalFile(file: File) {
  syncPressedButtons(modelButtons, null, 'data-model');
  const buffer = await file.arrayBuffer();
  await mountPsdBuffer(buffer, file.name, file.name);
}

function updateVoiceButtons() {
  const active = voice.isActive();
  state.voiceActive = active !== 'none';
  sampleVoiceBtn.setAttribute('aria-pressed', String(active === 'sample'));
  sampleVoiceBtn.classList.toggle('recording', active === 'sample');
  sampleVoiceBtn.textContent = active === 'sample' ? '話すのを止める' : 'ミコの声で話す';

  micVoiceBtn.setAttribute('aria-pressed', String(active === 'mic'));
  micVoiceBtn.classList.toggle('recording', active === 'mic');
  micVoiceBtn.textContent = active === 'mic' ? 'マイクを止める' : '自分の声で口を動かす';

  if (active === 'none') {
    voiceMeterFill.style.width = '0%';
    voiceMeterLabel.textContent = '待機中';
    avatar?.setVoiceMouth(null);
  }
  renderCodePanel();
}

function onVoiceFrame(frame: { openness: number; form: number; level: number }) {
  avatar?.setVoiceMouth(frame.openness, frame.form);
  voiceMeterFill.style.width = `${Math.round(frame.level * 100)}%`;
  const shape = frame.form > 0.25 ? '丸め（う・お）' : frame.form < -0.25 ? '横開き（い・え）' : 'あけ（あ）';
  voiceMeterLabel.textContent = frame.openness > 0.03 ? shape : '無音';
}

// Event bindings
for (const btn of modelButtons) {
  btn.addEventListener('click', () => {
    const id = btn.dataset.model as 'starry' | 'gothic';
    void loadPresetModel(id);
  });
}

openFileBtn.addEventListener('click', () => psdFileInput.click());
overlayOpenBtn.addEventListener('click', () => psdFileInput.click());
psdFileInput.addEventListener('change', () => {
  const file = psdFileInput.files?.[0];
  psdFileInput.value = '';
  if (file) void handleLocalFile(file);
});

stageViewport.addEventListener('dragover', event => {
  event.preventDefault();
  stageViewport.classList.add('drag-over');
});
stageViewport.addEventListener('dragleave', () => {
  stageViewport.classList.remove('drag-over');
});
stageViewport.addEventListener('drop', event => {
  event.preventDefault();
  stageViewport.classList.remove('drag-over');
  const file = event.dataTransfer?.files?.[0];
  if (file && /\.psd$/i.test(file.name)) {
    void handleLocalFile(file);
  }
});

const resetCameraGestures = bindCameraGestures(canvas, () => avatar, camera => {
  state.manualCamera = camera;
  state.lastCommand = 'camera';
  syncPressedButtons(cameraButtons, null, 'data-camera');
  renderCodePanel();
});

// Pointer look follow
stageViewport.addEventListener('pointermove', event => {
  if (!state.lookFollow || !avatar || event.pointerType === 'touch') return;
  const rect = stageViewport.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
  const y = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));
  avatar.setLookTarget({ x, y });
});

stageViewport.addEventListener('pointerleave', () => {
  if (!avatar) return;
  avatar.setLookTarget(null);
});

lookToggle.addEventListener('click', () => {
  state.lookFollow = !state.lookFollow;
  lookToggle.setAttribute('aria-pressed', String(state.lookFollow));
  if (!state.lookFollow) avatar?.setLookTarget(null);
  state.lastCommand = 'look';
  renderCodePanel();
});

for (const btn of bgButtons) {
  btn.addEventListener('click', () => {
    const bg = btn.dataset.bg || 'dark';
    syncPressedButtons(bgButtons, bg, 'data-bg');
    stageViewport.classList.remove('bg-dark', 'bg-light', 'bg-chroma');
    stageViewport.classList.add(`bg-${bg}`);
  });
}

for (const btn of exprButtons) {
  btn.addEventListener('click', () => {
    const id = btn.dataset.expr as ExpressionId;
    if (!avatar || !avatar.setExpression(id)) return;
    state.expression = id;
    state.lastCommand = 'expression';
    syncPressedButtons(exprButtons, id, 'data-expr');
    renderCodePanel();
  });
}

actionGrid.addEventListener('click', event => {
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-action]');
  if (!btn || !avatar) return;
  const raw = btn.dataset.action ?? '';
  const next = raw || null;
  if (next && !avatar.setAction(next, { speed: state.actionSpeed })) return;
  if (!next) avatar.setAction(null);
  state.action = next;
  state.lastCommand = 'action';
  const buttons = Array.from(actionGrid.querySelectorAll<HTMLButtonElement>('[data-action]'));
  syncPressedButtons(buttons, raw, 'data-action');
  renderCodePanel();
});

actionSpeedInput.addEventListener('input', () => {
  const speed = Number(actionSpeedInput.value);
  state.actionSpeed = speed;
  const pct = `${Math.round(speed * 100)}%`;
  actionSpeedOutput.textContent = pct;
  actionSpeedLabel.textContent = `速さ ${pct}`;
  if (avatar && state.action) {
    avatar.setAction(state.action, { speed });
  }
  state.lastCommand = 'action';
  renderCodePanel();
});

function selectCameraPreset(preset: CameraPresetId) {
  resetCameraGestures();
  state.cameraPreset = preset;
  state.manualCamera = null;
  state.lastCommand = 'camera';
  syncPressedButtons(cameraButtons, preset, 'data-camera');
  avatar?.setCameraPreset(preset, { duration: 0.45 });
  renderCodePanel();
}

for (const btn of cameraButtons) {
  btn.addEventListener('click', () => selectCameraPreset(btn.dataset.camera as CameraPresetId));
}
resetCameraBtn.addEventListener('click', () => selectCameraPreset('full'));

foreheadShadowInput.addEventListener('input', () => {
  const v = Number(foreheadShadowInput.value);
  state.foreheadShadow = v;
  foreheadShadowOutput.textContent = `${Math.round(v * 100)}%`;
  avatar?.setMoodEffects({ foreheadShadow: v, eyeDim: state.eyeDim });
  state.lastCommand = 'mood';
  renderCodePanel();
});

eyeDimInput.addEventListener('input', () => {
  const v = Number(eyeDimInput.value);
  state.eyeDim = v;
  eyeDimOutput.textContent = `${Math.round(v * 100)}%`;
  avatar?.setMoodEffects({ foreheadShadow: state.foreheadShadow, eyeDim: v });
  state.lastCommand = 'mood';
  renderCodePanel();
});

poseStrengthInput.addEventListener('input', () => {
  const v = Number(poseStrengthInput.value);
  state.poseStrength = v;
  poseStrengthOutput.textContent = `${Math.round(v * 100)}%`;
  avatar?.setMotionStyle({ poseStrength: v });
  state.lastCommand = 'pose';
  renderCodePanel();
});

hairWindInput.addEventListener('input', () => {
  const v = Number(hairWindInput.value);
  state.hairWind = v;
  hairWindOutput.textContent = `${Math.round(v * 100)}%`;
  avatar?.setHairMotion({ wind: v });
  state.lastCommand = 'wind';
  renderCodePanel();
});

resetTuningBtn.addEventListener('click', () => {
  state.foreheadShadow = 0;
  state.eyeDim = 0;
  state.poseStrength = 1;
  state.hairWind = 1;
  foreheadShadowInput.value = '0';
  eyeDimInput.value = '0';
  poseStrengthInput.value = '1';
  hairWindInput.value = '1';
  foreheadShadowOutput.textContent = '0%';
  eyeDimOutput.textContent = '0%';
  poseStrengthOutput.textContent = '100%';
  hairWindOutput.textContent = '100%';
  avatar?.setMoodEffects({ foreheadShadow: 0, eyeDim: 0 });
  avatar?.setMotionStyle({ poseStrength: 1 });
  avatar?.setHairMotion({ wind: 1 });
  state.lastCommand = 'pose';
  renderCodePanel();
});

sampleVoiceBtn.addEventListener('click', async () => {
  if (voice.isActive() === 'sample') {
    voice.stop();
    state.lastCommand = 'voice';
    updateVoiceButtons();
    return;
  }
  try {
    const line = VOICE_LINES[nextVoiceLine];
    nextVoiceLine = (nextVoiceLine + 1) % VOICE_LINES.length;
    voiceNote.textContent = `「${line.text}」`;
    state.lastCommand = 'voice';
    await voice.startClip(`${VOICE_BASE_URL}/${line.file}`, onVoiceFrame, () => {
      voiceNote.textContent = 'もう一度押すと、別のセリフを話します。';
      updateVoiceButtons();
    });
    updateVoiceButtons();
  } catch (err) {
    voiceNote.textContent = err instanceof Error ? err.message : '音声を再生できませんでした。';
    updateVoiceButtons();
  }
});

micVoiceBtn.addEventListener('click', async () => {
  if (voice.isActive() === 'mic') {
    voice.stop();
    voiceNote.textContent = 'マイクを止めました。';
    state.lastCommand = 'voice';
    updateVoiceButtons();
    return;
  }
  try {
    voiceNote.textContent = 'マイクの声に合わせて口を動かしています。声はこのブラウザの中だけで使い、どこにも送りません。';
    state.lastCommand = 'voice';
    await voice.startMic(onVoiceFrame, () => {
      updateVoiceButtons();
    });
    updateVoiceButtons();
  } catch (err) {
    voiceNote.textContent =
      err instanceof Error && err.name === 'NotAllowedError'
        ? 'マイクが使えませんでした。ブラウザでこのページのマイクを許可すると試せます。'
        : err instanceof Error
          ? err.message
          : 'マイクを使い始められませんでした。';
    updateVoiceButtons();
  }
});

for (const btn of tabButtons) {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab as SnippetTab;
    for (const item of tabButtons) {
      item.setAttribute('aria-selected', String(item === btn));
    }
    renderCodePanel();
  });
}

copyCodeBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(currentSnippetCode);
    copyCodeBtn.textContent = 'コピーしました';
    copyCodeBtn.classList.add('copied');
    window.setTimeout(() => {
      copyCodeBtn.textContent = 'コードをコピー';
      copyCodeBtn.classList.remove('copied');
    }, 1600);
  } catch {
    copyCodeBtn.textContent = 'コピーできませんでした';
    window.setTimeout(() => {
      copyCodeBtn.textContent = 'コードをコピー';
    }, 1600);
  }
});

window.addEventListener('pagehide', event => {
  if (!event.persisted) {
    voice.stop();
    avatar?.dispose();
    avatar = null;
  }
});

// Boot
renderCodePanel();
void loadPresetModel('starry');
