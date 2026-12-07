const duration = .45;
const lag = .055;
const cap = 1.8;
const quiet = { scaleX: 0, scaleY: 0, offsetX: 0, offsetY: 0 };
const quietLash = { ...quiet, lashFlex: 0 };
const noGazeFollow = { upperLid: 0, lidLift: 0, brow: 0 };

export function sampleOrganicBlink(elapsed: number) {
  if (elapsed < .065) return { eyeOpen: 1 - (Math.max(0, elapsed) / .065) ** 2, done: false };
  if (elapsed < .110) return { eyeOpen: 0, done: false };
  if (elapsed < .255) return { eyeOpen: 1 - (1 - (elapsed - .110) / .145) ** 3, done: false };
  return { eyeOpen: 1, done: true };
}

type IrisFrame = typeof quiet & { lashFlex?: number };

interface GazeFollowGuards {
  eyeOpen: number;
  activeDrawing: boolean;
  smileProgress: number;
  blinking: boolean;
  authoredUpperLid: number;
  authoredEyeWide: number;
  authoredBrow: number;
  trackingHasBrow: boolean;
  trackingHasEyeOpen: boolean;
}

export function computeGazeLidBrowFollow(eyeY: number, gazeStrength: number, guards: GazeFollowGuards) {
  if (!eyeY || gazeStrength <= 0 || guards.eyeOpen <= .5 || guards.activeDrawing ||
      guards.smileProgress > .05 || guards.blinking) return noGazeFollow;
  const opening = Math.min(1, (guards.eyeOpen - .5) / .35);
  const weight = Math.min(1, Math.abs(eyeY)) * gazeStrength * opening * opening * (3 - 2 * opening);
  const allowLid = !guards.authoredUpperLid && !guards.authoredEyeWide && !guards.trackingHasEyeOpen;
  const allowBrow = !guards.authoredBrow && !guards.trackingHasBrow;
  return {
    upperLid: allowLid && eyeY > 0 ? .14 * weight : 0,
    lidLift: allowLid && eyeY < 0 ? .18 * weight : 0,
    brow: allowBrow ? (eyeY > 0 ? -.10 : .14) * weight : 0,
  };
}

export function createIrisSettle() {
  const eye = () => ({ armed: false, age: null as number | null, offsetX: 0, offsetY: 0 });
  return { L: eye(), R: eye(), lastX: 0, lastY: 0, ready: false };
}

export type IrisSettle = ReturnType<typeof createIrisSettle>;

function follow(offset: number, travel: number, dt: number) {
  const fraction = -Math.expm1(-dt / lag);
  const velocity = travel / dt;
  const driving = Math.sign(velocity) * Math.max(0, Math.abs(velocity) - 1.2);
  const next = offset * (1 - fraction) - fraction * driving * 3 * lag;
  return Math.abs(next) < .001 ? 0 : Math.max(-cap, Math.min(cap, next));
}

export function advanceIrisSettle(state: IrisSettle, dt: number, openL: number, openR: number,
  gazeX: number, gazeY: number, enabled: boolean, flexLash = false) {
  // The follower converts normalized gaze travel to face-relative pixels.
  const dx = state.ready ? gazeX - state.lastX : 0, dy = state.ready ? gazeY - state.lastY : 0;
  if (dt > 0 || !state.ready || !enabled) {
    state.lastX = gazeX;
    state.lastY = gazeY;
  }
  state.ready = enabled;
  function advanceEye(eye: IrisSettle['L'], openness: number, delay: number): IrisFrame {
    if (!enabled) {
      eye.armed = false;
      eye.age = null;
      eye.offsetX = eye.offsetY = 0;
      return flexLash ? quietLash : quiet;
    }
    if (dt > 0) {
      if (openness < .35) {
        eye.armed = true;
        eye.age = null;
        eye.offsetX = eye.offsetY = 0;
      } else if (eye.armed && openness >= .90) {
        eye.armed = false;
        eye.age = -delay;
      } else if (eye.age !== null) {
        eye.age += dt;
        if (eye.age >= duration - 1e-8) eye.age = null;
      }
      if (openness >= .9) {
        eye.offsetX = follow(eye.offsetX, dx, dt);
        eye.offsetY = follow(eye.offsetY, dy, dt);
      }
    }
    if (openness < .9) return flexLash ? quietLash : quiet;
    const t = eye.age;
    const pulse = t === null || t <= 0 ? 0 : Math.sin(t * 26) * Math.exp(-6.5 * t) * Math.min(1, (duration - t) / .08);
    const frame: IrisFrame = { scaleX: pulse ? -.025 * pulse : 0, scaleY: .045 * pulse, offsetX: eye.offsetX, offsetY: eye.offsetY };
    if (flexLash) frame.lashFlex = t === null || t <= 0 || t >= .22 - 1e-8 ? 0
      : 1.9 * Math.sin(t * 30) * Math.exp(-15 * t) * Math.min(1, (.22 - t) / .04);
    return frame;
  }
  return { L: advanceEye(state.L, openL, 0), R: advanceEye(state.R, openR, .022) };
}
