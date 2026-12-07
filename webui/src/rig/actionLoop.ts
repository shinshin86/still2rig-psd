export const builtinActions = [
  { id: 'none', label: 'なし', custom: false },
  { id: 'hop', label: 'ぴょんぴょん', custom: false },
  { id: 'groove', label: 'リズム', custom: false },
  { id: 'wave', label: 'てふり', custom: false },
] as const;

export function createActionLoopState() {
  return { id: 'none', activeId: 'none', speed: 1, phase: 0, envelope: 0, customAction: false };
}
export type ActionLoopState = ReturnType<typeof createActionLoopState>;

export function setActionLoop(state: ActionLoopState, id: string | null, speed?: number) {
  if (speed !== undefined && !Number.isFinite(speed)) return false;
  state.id = id ?? 'none';
  if (speed !== undefined) state.speed = Math.max(.5, Math.min(2, speed));
  return true;
}

const release = .28;
const tau = 2 * Math.PI;
const smooth = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
const rest = {
  envelope: 0, phase: 0, jumpY: 0, shiftX: 0, scaleX: 1, scaleY: 1,
  angleX: 0, angleY: 0, angleZ: 0, body: 0, weightShift: 0,
  armLiftL: 0, armLiftR: 0, liftFeed: 0, airborne: 0, activeId: 'none',
};
export type ActionFrame = typeof rest;

export function advanceActionLoop(state: ActionLoopState, dt: number, enabled: boolean,
  hasCustomAction: (id: string) => boolean = () => false): ActionFrame {
  if (enabled || state.id === 'none') {
    if (state.id !== state.activeId) {
      const fade = Math.min(dt, state.envelope * release);
      if (enabled) state.phase += fade * state.speed;
      state.envelope = Math.max(0, state.envelope - fade / release);
      dt -= fade;
      if (state.envelope < 1e-12) {
        state.activeId = state.id;
        state.phase = state.envelope = 0;
      }
    }
    if (state.id === state.activeId && state.activeId !== 'none') {
      state.phase += dt * state.speed;
      state.envelope = Math.min(1, state.envelope + dt / release);
      if (state.envelope > 1 - 1e-12) state.envelope = 1;
    }
  }
  const { activeId, phase } = state;
  state.customAction = hasCustomAction(activeId);
  if (!state.envelope) return rest;
  const envelope = smooth(state.envelope);
  const frame = { ...rest, envelope, activeId, phase };
  if (activeId === 'hop') {
    const turns = phase / .82;
    const beat = turns % 1;
    const flight = beat > .24 && beat < .79 ? Math.sin(Math.PI * ((beat - .24) / .55)) : 0;
    const anticipation = Math.sin(Math.PI * Math.min(1, beat / .24)) ** 2;
    const launch = Math.sin(Math.PI * Math.max(0, Math.min(1, (beat - .16) / .27))) ** 2;
    const landing = Math.sin(Math.PI * Math.max(0, Math.min(1, (beat - .75) / .25))) ** 2;
    frame.jumpY = .042 * flight ** 1.4;
    frame.liftFeed = frame.jumpY - .005 * (anticipation + landing);
    frame.airborne = smooth(flight / .30);
    frame.scaleY = 1 - .038 * anticipation + .032 * launch - .032 * landing;
    frame.scaleX = 1 - .56 * (frame.scaleY - 1);
    frame.angleZ = .16 * Math.sin(Math.PI * turns);
    frame.angleY = .11 * Math.sin(tau * (turns - .19));
    frame.body = -.08 * Math.sin(Math.PI * turns);
    frame.armLiftL = 12 * (.5 - .5 * Math.cos(tau * (turns + .08)));
    frame.armLiftR = 14 * (.5 - .5 * Math.cos(tau * (turns + .03)));
  } else if (activeId === 'groove') {
    const turns = phase * 1.55;
    const side = Math.sin(Math.PI * turns), beat = Math.cos(tau * turns);
    frame.scaleY = .995 + .017 * beat;
    frame.scaleX = 1 - .46 * (frame.scaleY - 1);
    frame.jumpY = -.002 * (.5 - .5 * beat);
    frame.shiftX = .005 * side;
    frame.liftFeed = .008 * beat;
    frame.body = .12 * side;
    frame.weightShift = .18 * side;
    frame.angleY = -.12 * Math.sin(tau * turns);
    frame.angleZ = -.16 * side;
    frame.armLiftL = 4 + 5 * side;
    frame.armLiftR = 4 - 5 * side;
  } else if (activeId === 'wave') {
    const beat = tau * phase * 1.35;
    frame.armLiftR = 25 + 7 * Math.sin(beat);
    frame.armLiftL = 3 - 2 * Math.sin(beat);
    frame.scaleY = 1 + .015 * Math.sin(beat);
    frame.scaleX = 1 - .45 * (frame.scaleY - 1);
    frame.angleZ = .12 + .06 * Math.cos(beat);
    frame.angleY = .07 * Math.sin(beat - .5);
    frame.body = -.045 * Math.cos(beat);
    frame.liftFeed = .005 * Math.sin(beat);
  }
  return frame;
}
