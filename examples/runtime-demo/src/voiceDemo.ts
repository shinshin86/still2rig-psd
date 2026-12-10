import type { MessageKey } from './i18n';

type VoiceErrorKey = Extract<MessageKey, 'voiceUnavailable' | 'voiceFileMissing' | 'micUnavailable' | 'micAnalysisUnavailable'>;

export class VoiceDemoError extends Error {
  constructor(readonly key: VoiceErrorKey) {
    super(key);
  }
}

export interface VoiceSampleFrame {
  openness: number;
  form: number;
  level: number;
}

export interface VoiceController {
  startClip(url: string, onFrame: (frame: VoiceSampleFrame) => void, onStop: () => void): Promise<void>;
  startMic(onFrame: (frame: VoiceSampleFrame) => void, onStop: () => void): Promise<void>;
  stop(): void;
  isActive(): 'none' | 'sample' | 'mic';
}

export function createVoiceController(): VoiceController {
  let mode: 'none' | 'sample' | 'mic' = 'none';
  let ctx: AudioContext | null = null;
  let rafId = 0;
  let mediaStream: MediaStream | null = null;
  let stopCallback: (() => void) | null = null;
  let smoothedOpenness = 0;
  let smoothedForm = 0;

  function cleanup(notify: boolean) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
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

      let low = 0;
      let high = 0;
      for (let i = 2; i < Math.min(16, freqData.length); i += 1) low += freqData[i];
      for (let i = 16; i < Math.min(52, freqData.length); i += 1) high += freqData[i];
      const targetForm = Math.max(-1, Math.min(1, ((low - high) / Math.max(low + high, 1)) * 1.45));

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
    async startClip(url, onFrame, onStop) {
      cleanup(false);
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) throw new VoiceDemoError('voiceUnavailable');
      const response = await fetch(url);
      if (!response.ok) throw new VoiceDemoError('voiceFileMissing');
      const encoded = await response.arrayBuffer();
      ctx = new AudioCtx();
      if (ctx.state === 'suspended') await ctx.resume();
      const buffer = await ctx.decodeAudioData(encoded);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.55;
      source.connect(analyser);
      analyser.connect(ctx.destination);

      mode = 'sample';
      stopCallback = onStop;
      source.onended = () => {
        if (mode === 'sample') cleanup(true);
      };
      source.start();
      startAnalyserLoop(analyser, onFrame);
    },

    async startMic(onFrame, onStop) {
      cleanup(false);
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new VoiceDemoError('micUnavailable');
      }
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) throw new VoiceDemoError('micAnalysisUnavailable');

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
