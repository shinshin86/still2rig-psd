const still = { angleX: 0, angleY: 0, angleZ: 0, body: 0, eyeX: 0, eyeY: 0 };
export type IdleFluidPose = typeof still;

export function createIdleFluid() {
  return { phase: 0 };
}

const wave = (phase: number, period: number, shift: number) => Math.sin(2 * Math.PI * phase / period + shift);

export function advanceIdleFluid(state: ReturnType<typeof createIdleFluid>, dt: number,
  idleIntensity: number, expressiveMotion: number, tempo: number, swayScale: number,
  idleHeadScale: number, idleScale: number): IdleFluidPose {
  const strength = idleIntensity * expressiveMotion * swayScale;
  if (!strength) return still;
  const phase = state.phase += dt * tempo;
  const head = strength * idleHeadScale;
  return {
    angleX: head * (.062 * wave(phase, 6.3, .2) + .028 * wave(phase, 10.7, 1.3)),
    angleY: head * (.037 * wave(phase, 4.6, 1.6) + .018 * wave(phase, 7.7, 3.1)),
    angleZ: head * (.073 * wave(phase, 5.4, .3) + .037 * wave(phase, 8.9, 2.3)),
    body: strength * idleScale * (-.056 * wave(phase, 7.3, .7) + .029 * wave(phase, 11.9, 3.5)),
    eyeX: head * .040 * wave(phase, 5.9, 1.1),
    eyeY: head * .025 * wave(phase, 8.1, 2.7),
  };
}
