import rigger from '../../webui/public/rigger.js';
import { createDefaultPsdMotionProfile } from '../../webui/src/psdMotionProfile';
import { detectAnime25RigFromBuffer } from '../../webui/src/rig/anime25Rig';
import { createAvatarRuntime } from '../../webui/src/rig/avatarRuntime';
import type { loadAvatar as LoadAvatar } from '../index';

export const loadAvatar: typeof LoadAvatar = async (canvas, psd) => {
  const detection = await detectAnime25RigFromBuffer(psd, null, rigger);
  if (!detection.usable || !detection.rig) throw new Error(detection.reason);

  const profile = createDefaultPsdMotionProfile();
  profile.automation.randomMotion = false;
  const avatar = createAvatarRuntime(profile.runtimeKind, canvas, detection.rig);
  avatar.setMotionProfile(profile);
  return {
    setLookTarget: avatar.setLookTarget,
    setTrackingInput: avatar.setTrackingInput,
    setVoiceMouth: avatar.setVoiceMouth,
    dispose: avatar.dispose,
  };
};
