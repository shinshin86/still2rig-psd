import { gesturePulse } from './expressionReaction';

export const neutralSpeechArticulation = { form: 0, widthScale: 1 };

export function createSpeechArticulation() {
  return { fast: 0, slow: 0, phase: 0 };
}

export function advanceSpeechArticulation(state: ReturnType<typeof createSpeechArticulation>, dt: number, speech: number) {
  const input = speech > .02 ? speech : 0;
  // The difference between two exact envelope followers tracks a rising or
  // falling syllable without depending on the size of the frame step.
  state.fast += (input - state.fast) * -Math.expm1(-18 * dt);
  state.slow += (input - state.slow) * -Math.expm1(-6 * dt);
  if (input > .08) state.phase = (state.phase + 2 * Math.PI * 3.6 * dt) % (2 * Math.PI);
  if (!input && state.fast < .0001 && state.slow < .0001) {
    state.fast = state.slow = state.phase = 0;
    return neutralSpeechArticulation;
  }
  const presence = Math.min(1, state.slow / .20);
  const vowel = presence * Math.tanh(2.5 * (state.fast - state.slow) + .92 * (state.fast - .45) + .20 * Math.sin(state.phase));
  return { form: .35 * vowel, widthScale: 1 + .12 * vowel };
}

export function createConversationState() {
  return { glance: 0, shoulders: 0, quietSeconds: 1, beatSeconds: 1, accent: 0, talking: false,
    side: -1, slowEnergy: 0, lastSpeech: 0, accentSeconds: 1, accentEnergy: 0, tilt: 0 };
}

export function advanceConversation(state: ReturnType<typeof createConversationState>, dt: number,
  direction: number, speech: number) {
  // Exact response of the shoulders following the damped glance.
  const glanceDecay = Math.exp(-dt / .16), shoulderDecay = Math.exp(-dt / .29);
  state.shoulders = direction + (state.shoulders - direction) * shoulderDecay +
    (state.glance - direction) * (.16 / (.16 - .29)) * (glanceDecay - shoulderDecay);
  state.glance = direction + (state.glance - direction) * glanceDecay;
  state.beatSeconds += dt;
  state.accentSeconds += dt;
  let endBlink = false;
  if (speech <= .08) {
    state.quietSeconds += dt;
    if (state.talking && state.quietSeconds >= .17 - 1e-8) {
      state.talking = false;
      endBlink = true;
    }
  } else if (speech > .18) {
    const begins = state.quietSeconds >= .35 - 1e-8;
    if (begins) {
      state.talking = true;
      state.side = -state.side;
      state.beatSeconds = 0;
      state.accent = .6;
      state.accentSeconds = 0;
      state.accentEnergy = 0;
    } else if (state.talking && state.accentSeconds >= .35 - 1e-8 && speech - state.slowEnergy > .17 && speech > state.lastSpeech + .008) {
      state.accentSeconds = 0;
      state.accentEnergy = Math.min(1, 1.5 * (speech - state.slowEnergy));
    }
    state.talking = true;
    state.quietSeconds = 0;
  } else if (state.talking) state.quietSeconds = 0;
  state.slowEnergy += (speech - state.slowEnergy) * -Math.expm1(-dt / .24);
  state.lastSpeech = speech;
  if (state.beatSeconds < .12) state.accent = Math.max(state.accent, speech);
  const t = state.beatSeconds;
  const accent = state.accentEnergy * gesturePulse(state.accentSeconds, 0, .085, .29);
  const gaze = gesturePulse(t, .015, .15, .58);
  const tiltTarget = state.talking ? .052 * state.side : 0;
  state.tilt += (tiltTarget - state.tilt) * -Math.expm1(-dt / .17);
  if (!tiltTarget && Math.abs(state.tilt) < 1e-6) state.tilt = 0;
  return { glance: state.glance, shoulders: state.shoulders,
    nod: state.accent * gesturePulse(t, 0, .23, .48) + .27 * accent,
    lift: 2.6 * gesturePulse(t, .015, .14, .42), brow: .115 * accent, tilt: state.tilt,
    gazeX: .22 * state.side * gaze, gazeY: -.08 * gaze, endBlink };
}

// Modulate both peak depth and the instantaneous breathing rate over 26 s.
export function breathingWave(seconds: number, variation: number, offset = 0) {
  const cycle = 2 * Math.PI / 3.4, slow = 2 * Math.PI / 26;
  const phase = seconds * cycle + .12 * variation * cycle / slow * Math.sin(seconds * slow);
  const depth = 1 + variation * (.10 * Math.sin(seconds * slow - 1.1) +
    .13 * Math.max(0, Math.cos(seconds * slow + 1.8)) ** 12);
  return (.5 + .5 * Math.sin(phase + offset)) * depth;
}
