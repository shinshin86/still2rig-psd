export type ExpressionId =
  | 'neutral'
  | 'joy'
  | 'shy'
  | 'angry'
  | 'sad'
  | 'surprised'
  | 'flustered'
  | 'unamused'
  | 'wink';

export type CameraPresetId = 'full' | 'bust' | 'face';
export type SnippetTab = 'live' | 'quickstart' | 'voice' | 'actions';
export interface CameraPosition {
  x: number;
  y: number;
  scale: number;
}

export interface DemoCodeState {
  modelFileName: string;
  expression: ExpressionId;
  action: string | null;
  actionSpeed: number;
  cameraPreset: CameraPresetId;
  manualCamera: CameraPosition | null;
  lookFollow: boolean;
  foreheadShadow: number;
  eyeDim: number;
  poseStrength: number;
  hairWind: number;
  voiceActive: boolean;
  lastCommand: string | null;
}

export interface GeneratedSnippet {
  title: string;
  description: string;
  code: string;
  highlightLine: number | null;
}

function formatNum(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0$/, '');
}

function safeModelUrl(fileName: string): string {
  const clean = fileName.replace(/[^a-zA-Z0-9._-]/g, '-');
  return `./models/${clean || 'character.psd'}`;
}

export function buildSnippet(tab: SnippetTab, state: DemoCodeState): GeneratedSnippet {
  const modelUrl = safeModelUrl(state.modelFileName);

  if (tab === 'quickstart') {
    return {
      title: '基本の読み込み',
      description: 'PSD ファイルを読み込むだけで、まばたき・呼吸・自然な待機モーションが自動で始まります。',
      highlightLine: 5,
      code: [
        "import { loadAvatar } from 'still2rig-psd-runtime';",
        '',
        "const canvas = document.querySelector<HTMLCanvasElement>('#avatar')!;",
        `const response = await fetch('${modelUrl}');`,
        'const avatar = await loadAvatar(canvas, await response.arrayBuffer());',
        '',
        '// ページを離れるときに後片付けする',
        "window.addEventListener('pagehide', () => avatar.dispose());",
      ].join('\n'),
    };
  }

  if (tab === 'voice') {
    return {
      title: '音声で口を動かす（Web Audio API）',
      description: '音声の音量と声の明るさ（母音の形）を毎フレーム渡すだけで、自然なリップシンクが動きます。',
      highlightLine: 18,
      code: [
        "import { loadAvatar } from 'still2rig-psd-runtime';",
        '',
        `const res = await fetch('${modelUrl}');`,
        "const avatar = await loadAvatar(document.querySelector('#avatar')!, await res.arrayBuffer());",
        '',
        '// <audio> またはマイク入力を AnalyserNode につなぐ',
        'const ctx = new AudioContext();',
        'const analyser = ctx.createAnalyser();',
        'analyser.fftSize = 512;',
        'const timeData = new Uint8Array(analyser.fftSize);',
        'const freqData = new Uint8Array(analyser.frequencyBinCount);',
        '',
        'function tickVoice() {',
        '  analyser.getByteTimeDomainData(timeData);',
        '  analyser.getByteFrequencyData(freqData);',
        '  const rms = Math.sqrt(timeData.reduce((s, v) => s + ((v - 128) / 128) ** 2, 0) / timeData.length);',
        '  const openness = Math.min(1, Math.max(0, (rms - 0.015) * 4.5));',
        '  // 高域が多いと横に広がり(-1)、低域中心だと丸い口(+1)に近づける',
        '  const low = freqData.slice(2, 16).reduce((a, b) => a + b, 0);',
        '  const high = freqData.slice(16, 48).reduce((a, b) => a + b, 0);',
        '  const form = Math.max(-1, Math.min(1, (low - high) / Math.max(low + high, 1) * 1.4));',
        '  avatar.setVoiceMouth(openness > 0.03 ? openness : 0, form);',
        '  requestAnimationFrame(tickVoice);',
        '}',
        'tickVoice();',
      ].join('\n'),
    };
  }

  if (tab === 'actions') {
    return {
      title: '表情としぐさの組み合わせ',
      description: '表情の切り替え・くり返しのしぐさ・映す範囲・視線の向きをすべてコードから制御できます。',
      highlightLine: 6,
      code: [
        "import { loadAvatar } from 'still2rig-psd-runtime';",
        '',
        `const res = await fetch('${modelUrl}');`,
        "const avatar = await loadAvatar(document.querySelector('#avatar')!, await res.arrayBuffer());",
        '',
        "// うれしい表情にして「ぴょんぴょん」を少し速めに再生",
        "avatar.setExpression('joy');",
        "avatar.setAction('hop', { speed: 1.15 });",
        '',
        '// 上半身にゆっくり寄る（0.45 秒で移動）',
        "avatar.setCameraPreset('bust', { duration: 0.45 });",
        '',
        '// 動きや風の強さも好みに調整できる',
        'avatar.setMotionStyle({ poseStrength: 1.2 });',
        'avatar.setHairMotion({ wind: 1.1 });',
        '',
        '// 終了時はアクションを止めて自然な待機へ戻す',
        'setTimeout(() => avatar.setAction(null), 4000);',
      ].join('\n'),
    };
  }

  // Live tab: reflects current interactive controls + highlights the exact last command
  const lines: string[] = [
    "import { loadAvatar } from 'still2rig-psd-runtime';",
    '',
    `const response = await fetch('${modelUrl}');`,
    "const avatar = await loadAvatar(document.querySelector('#avatar')!, await response.arrayBuffer());",
    '',
  ];

  const pushCommand = (line: string, key: string) => {
    lines.push(line);
    if (state.lastCommand === key) {
      highlight = lines.length;
    }
  };

  let highlight: number | null = null;

  pushCommand(`avatar.setExpression('${state.expression}');`, 'expression');

  if (state.action) {
    const speedPart = Math.abs(state.actionSpeed - 1) > 0.01 ? `, { speed: ${formatNum(state.actionSpeed)} }` : '';
    pushCommand(`avatar.setAction('${state.action}'${speedPart});`, 'action');
  } else {
    pushCommand('avatar.setAction(null);', 'action');
  }

  if (state.manualCamera) {
    const { x, y, scale } = state.manualCamera;
    const [offsetX, offsetY, zoom] = [x, y, scale].map(value => Number(value.toFixed(4)));
    pushCommand(
      `avatar.setCamera({ x: ${offsetX}, y: ${offsetY}, scale: ${zoom}, duration: 0, allowExtendedOffsets: true });`,
      'camera',
    );
  } else {
    pushCommand(`avatar.setCameraPreset('${state.cameraPreset}', { duration: 0.45 });`, 'camera');
  }

  if (state.lookFollow) {
    pushCommand('avatar.setLookTarget({ x: pointerX, y: pointerY }); // 画面上のカーソルを追従', 'look');
  } else {
    pushCommand('avatar.setLookTarget(null);', 'look');
  }

  if (state.foreheadShadow > 0.01 || state.eyeDim > 0.01 || state.lastCommand === 'mood') {
    pushCommand(
      `avatar.setMoodEffects({ foreheadShadow: ${formatNum(state.foreheadShadow)}, eyeDim: ${formatNum(state.eyeDim)} });`,
      'mood',
    );
  }

  if (Math.abs(state.poseStrength - 1) > 0.01 || state.lastCommand === 'pose') {
    pushCommand(`avatar.setMotionStyle({ poseStrength: ${formatNum(state.poseStrength)} });`, 'pose');
  }

  if (Math.abs(state.hairWind - 1) > 0.01 || state.lastCommand === 'wind') {
    pushCommand(`avatar.setHairMotion({ wind: ${formatNum(state.hairWind)} });`, 'wind');
  }

  if (state.voiceActive || state.lastCommand === 'voice') {
    if (state.voiceActive) {
      pushCommand('avatar.setVoiceMouth(openness, vowelForm); // 音声解析から毎フレーム更新中', 'voice');
    } else {
      pushCommand('avatar.setVoiceMouth(null);', 'voice');
    }
  }

  return {
    title: 'いまの操作のコード',
    description: 'キャラクターを動かしたり、ボタンやスライダーを操作したりすると、対応するコードが表示されます。',
    code: lines.join('\n'),
    highlightLine: highlight ?? 6,
  };
}
