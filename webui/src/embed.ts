import { createDefaultPsdMotionProfile, PSD_MOTION_PARAMETER_DEFINITIONS } from './psdMotionProfile';
import { installPointerLook } from './pointerLook';
import { detectAnime25RigFromBuffer } from './rig/anime25Rig';
import { createAvatarRuntime } from './rig/avatarRuntime';

const canvas = document.querySelector<HTMLCanvasElement>('#avatar')!;
const status = document.querySelector<HTMLElement>('#status')!;
const query = new URLSearchParams(location.search);
if (query.get('fit') === 'cover') canvas.style.objectFit = 'cover';

async function showAvatar() {
  const psd = query.get('psd');
  if (!psd?.trim()) {
    status.textContent = '表示するPSDをURLの psd= で指定してください。';
    return;
  }

  let buffer: ArrayBuffer;
  try {
    const response = await fetch(psd, { mode: 'same-origin' });
    if (!response.ok) throw new Error();
    buffer = await response.arrayBuffer();
  } catch {
    status.textContent = 'PSDを読み込めませんでした。ファイルの場所とURLを確認してください。';
    return;
  }

  const { usable, rig } = await detectAnime25RigFromBuffer(buffer);
  if (!usable || !rig) {
    status.textContent = 'このPSDを表示できません。顔のレイヤーを含むキャラクター用PSDを指定してください。';
    return;
  }

  try {
    const kind = query.get('runtime') === 'original' ? 'original' : 'extended';
    const profile = createDefaultPsdMotionProfile();
    profile.runtimeKind = kind;
    profile.parameters.detailMotion = kind === 'extended' ? 1 : 0;
    if (kind === 'extended') {
      for (const { key, group, min, max } of PSD_MOTION_PARAMETER_DEFINITIONS) {
        if (group !== 'pose') continue;
        const raw = query.get(key)?.trim();
        const value = Number(raw);
        if (raw && Number.isFinite(value)) profile.parameters[key] = Math.min(max, Math.max(min, value));
      }
    }
    profile.automation.randomMotion = false;
    const avatar = createAvatarRuntime(kind, canvas, rig);
    avatar.setMotionProfile(profile);
    const stopPointer = kind === 'extended' && query.get('look') !== 'off'
      ? installPointerLook(canvas, target => avatar.setLookTarget(target), () => ({ rig }))
      : null;
    status.hidden = true;
    window.addEventListener('pagehide', event => {
      if (!event.persisted) {
        stopPointer?.();
        avatar.dispose();
      }
    });
  } catch {
    status.textContent = 'キャラクターを描画できませんでした。ブラウザのグラフィックス設定を確認してください。';
  }
}

void showAvatar();
