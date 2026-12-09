export interface VoiceSampleFrame {
  openness: number;
  form: number;
  level: number;
}

export interface VoiceController {
  startSample(onFrame: (frame: VoiceSampleFrame) => void, onStop: () => void): Promise<void>;
  startMic(onFrame: (frame: VoiceSampleFrame) => void, onStop: () => void): Promise<void>;
  stop(): void;
  isActive(): 'none' | 'sample' | 'mic';
}

interface SyllableSpec {
  offset: number;
  duration: number;
  pitch: number;
  f1: number;
  f2: number;
  vowelForm: number;
}

// A cheerful 3.6-second synthetic voice phrase cycling through Japanese-like vowels (a, i, u, e, o).
const SAMPLE_PHRASE: SyllableSpec[] = [
  { offset: 0.05, duration: 0.24, pitch: 440, f1: 780, f2: 1250, vowelForm: 0.15 },  // a
  { offset: 0.34, duration: 0.20, pitch: 494, f1: 360, f2: 2350, vowelForm: -0.75 }, // i
  { offset: 0.58, duration: 0.22, pitch: 523, f1: 420, f2: 920, vowelForm: 0.78 },   // u
  { offset: 0.85, duration: 0.24, pitch: 587, f1: 550, f2: 1950, vowelForm: -0.45 }, // e
  { offset: 1.14, duration: 0.34, pitch: 523, f1: 520, f2: 980, vowelForm: 0.82 },   // o
  { offset: 1.62, duration: 0.19, pitch: 587, f1: 760, f2: 1320, vowelForm: 0.10 },  // a
  { offset: 1.85, duration: 0.22, pitch: 659, f1: 390, f2: 2280, vowelForm: -0.70 }, // i
  { offset: 2.12, duration: 0.26, pitch: 587, f1: 540, f2: 1020, vowelForm: 0.65 },  // o
  { offset: 2.46, duration: 0.22, pitch: 523, f1: 560, f2: 1900, vowelForm: -0.35 }, // e
  { offset: 2.74, duration: 0.44, pitch: 659, f1: 790, f2: 1280, vowelForm: 0.20 },  // a~
];

export function createVoiceController(): VoiceController {
  let mode: 'none' | 'sample' | 'mic' = 'none';
  let ctx: AudioContext | null = null;
  let rafId = 0;
  let stopTimer = 0;
  let mediaStream: MediaStream | null = null;
  let stopCallback: (() => void) | null = null;
  let smoothedOpenness = 0;
  let smoothedForm = 0;

  function cleanup(notify: boolean) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (stopTimer) {
      window.clearTimeout(stopTimer);
      stopTimer = 0;
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) track.stop();
      mediaStream = null;
    }
    if (ctx) {
      void ctx.close().catch(() => {});
      ctx = null;
    }
    smoothedOpenness = 0;
    smoothedForm = 0;
    mode = 'none';
    const cb = stopCallback;
    stopCallback = null;
    if (notify && cb) cb();
  }

  function startAnalyserLoop(
    analyser: AnalyserNode,
    onFrame: (frame: VoiceSampleFrame) => void,
    formHint?: () => number,
  ) {
    const timeData = new Uint8Array(analyser.fftSize);
    const freqData = new Uint8Array(analyser.frequencyBinCount);
    const step = () => {
      if (mode === 'none') return;
      analyser.getByteTimeDomainData(timeData);
      analyser.getByteFrequencyData(freqData);
      let sumSq = 0;
      for (let i = 0; i < timeData.length; i += 1) {
        const centered = (timeData[i] - 128) / 128;
        sumSq += centered * centered;
      }
      const rms = Math.sqrt(sumSq / timeData.length);
      const rawOpen = Math.min(1, Math.max(0, (rms - 0.012) * 5.2));
      const targetOpen = rawOpen < 0.04 ? 0 : rawOpen;

      let targetForm = 0;
      if (formHint) {
        targetForm = formHint();
      } else {
        let low = 0;
        let high = 0;
        for (let i = 2; i < Math.min(16, freqData.length); i += 1) low += freqData[i];
        for (let i = 16; i < Math.min(52, freqData.length); i += 1) high += freqData[i];
        targetForm = Math.max(-1, Math.min(1, ((low - high) / Math.max(low + high, 1)) * 1.45));
      }

      smoothedOpenness += (targetOpen - smoothedOpenness) * 0.38;
      smoothedForm += (targetForm - smoothedForm) * 0.28;
      onFrame({
        openness: smoothedOpenness < 0.025 ? 0 : smoothedOpenness,
        form: smoothedForm,
        level: Math.min(1, rms * 6),
      });
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }

  return {
    async startSample(onFrame, onStop) {
      cleanup(false);
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) throw new Error('このブラウザでは音声再生を利用できません。');
      ctx = new AudioCtx();
      if (ctx.state === 'suspended') await ctx.resume();

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.55;

      const master = ctx.createGain();
      master.gain.value = 0.42;
      master.connect(analyser);
      analyser.connect(ctx.destination);

      const startAt = ctx.currentTime + 0.03;
      for (const syl of SAMPLE_PHRASE) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(syl.pitch, startAt + syl.offset);
        osc.frequency.exponentialRampToValueAtTime(syl.pitch * 1.03, startAt + syl.offset + syl.duration * 0.65);

        const sub = ctx.createOscillator();
        sub.type = 'triangle';
        sub.frequency.setValueAtTime(syl.pitch * 0.5, startAt + syl.offset);

        const f1 = ctx.createBiquadFilter();
        f1.type = 'bandpass';
        f1.frequency.setValueAtTime(syl.f1, startAt + syl.offset);
        f1.Q.value = 4.2;

        const f2 = ctx.createBiquadFilter();
        f2.type = 'bandpass';
        f2.frequency.setValueAtTime(syl.f2, startAt + syl.offset);
        f2.Q.value = 5.5;

        const env = ctx.createGain();
        const t0 = startAt + syl.offset;
        const t1 = t0 + syl.duration;
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(0.95, t0 + 0.035);
        env.gain.setValueAtTime(0.85, t1 - 0.05);
        env.gain.exponentialRampToValueAtTime(0.0001, t1);

        osc.connect(f1);
        osc.connect(f2);
        sub.connect(f1);
        f1.connect(env);
        f2.connect(env);
        env.connect(master);

        osc.start(t0);
        sub.start(t0);
        osc.stop(t1 + 0.02);
        sub.stop(t1 + 0.02);
      }

      mode = 'sample';
      stopCallback = onStop;
      startAnalyserLoop(analyser, onFrame, () => {
        if (!ctx) return 0;
        const elapsed = ctx.currentTime - startAt;
        const active = SAMPLE_PHRASE.find(s => elapsed >= s.offset && elapsed <= s.offset + s.duration);
        return active ? active.vowelForm : 0;
      });

      const totalMs = 3450;
      stopTimer = window.setTimeout(() => cleanup(true), totalMs);
    },

    async startMic(onFrame, onStop) {
      cleanup(false);
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('このブラウザではマイク入力を利用できません。');
      }
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) throw new Error('このブラウザでは音声解析を利用できません。');

      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      ctx = new AudioCtx();
      if (ctx.state === 'suspended') await ctx.resume();

      const source = ctx.createMediaStreamSource(mediaStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;
      source.connect(analyser);

      mode = 'mic';
      stopCallback = onStop;
      startAnalyserLoop(analyser, onFrame);
    },

    stop() {
      cleanup(true);
    },

    isActive() {
      return mode;
    },
  };
}
