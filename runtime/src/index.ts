import { expressionPresets, expressionPresetAvailability, expressionPresetValues } from '../../src/expressionPresets.mjs';
import { AdaptivePosture } from '../../webui/src/tracking/pose.mjs';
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
  const posture = new AdaptivePosture();
  const parts = detection.summary?.partsFound ?? [];
  return {
    setCameraPreset(preset, options) {
      avatar.setCameraPreset(preset, options?.duration);
    },
    setCamera({ x, y, scale, duration, allowExtendedOffsets }) {
      const limit = allowExtendedOffsets ? 2 : 1;
      const pixels = (value: number | undefined, extent: number) =>
        value !== undefined && Number.isFinite(value) ? Math.max(-limit, Math.min(limit, value)) * extent : undefined;
      avatar.setCameraView({ offsetX: pixels(x, canvas.width), offsetY: pixels(y, canvas.height), scale },
        Number.isFinite(duration) ? duration : 0);
    },
    getCamera() {
      const { offsetX, offsetY, scale } = avatar.getViewTransform();
      return { x: offsetX / canvas.width, y: offsetY / canvas.height, scale };
    },
    setMoodEffects(effects) {
      for (const key of ['foreheadShadow', 'eyeDim'] as const) {
        const value = effects[key];
        if (value !== undefined && Number.isFinite(value)) profile.parameters[key] = Math.max(0, Math.min(1, value));
      }
      avatar.setMotionProfile(profile);
    },
    setExpression(id) {
      if (!expressionPresets.some(item => item.id === id) || !expressionPresetAvailability(id, parts).available) return false;
      const values = expressionPresetValues(id, parts);
      Object.assign(profile.parameters, values);
      avatar.setActiveExpression(id);
      avatar.setEyeExpressionTarget(values);
      avatar.setMotionProfile(profile);
      return true;
    },
    triggerRegionImpulse: avatar.triggerRegionImpulse,
    setAction: avatar.setAction,
    getAvailableActions: avatar.getAvailableActions,
    setMotionStyle(settings) {
      for (const key of ['poseResponse', 'poseStrength', 'secondarySettling', 'expressiveMotion'] as const) {
        const value = settings[key];
        if (typeof value === 'number' && Number.isFinite(value)) profile.parameters[key] = value;
      }
      avatar.setMotionProfile(profile);
    },
    setClothMotion({ skirt, accessories, lag }) {
      const settings = { detailSkirt: skirt, detailAccessory: accessories, detailClothLag: lag };
      for (const key of ['detailSkirt', 'detailAccessory', 'detailClothLag'] as const) {
        const value = settings[key];
        if (typeof value === 'number' && Number.isFinite(value)) profile.parameters[key] = Math.max(0, Math.min(1, value));
      }
      avatar.setMotionProfile(profile);
    },
    setHairMotion({ amplitude, periodSeconds, afterMotion, wind }) {
      if (periodSeconds !== undefined && Number.isFinite(periodSeconds)) profile.parameters.hairPeriodSeconds = periodSeconds;
      if (afterMotion !== undefined && Number.isFinite(afterMotion)) profile.parameters.hairAfterMotion = afterMotion;
      avatar.setMotionProfile(profile);
      avatar.setMotionTuning({
        hairAmplitudeScale: Number.isFinite(amplitude) ? amplitude : undefined,
        hairWindScale: Number.isFinite(wind) ? wind : undefined,
      });
    },
    setLookTarget: avatar.setLookTarget,
    setTrackingInput(pose, weight, smoothing = 0) {
      if (pose && weight > 0 && Number.isFinite(smoothing) && smoothing > 0) {
        avatar.setTrackingInput({ ...pose, ...posture.sample(pose, performance.now(), smoothing) }, weight);
      } else {
        posture.reset();
        avatar.setTrackingInput(pose, weight);
      }
    },
    setVoiceMouth: avatar.setVoiceMouth,
    dispose: avatar.dispose,
  };
};
