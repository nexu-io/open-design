import { PALETTE } from './config.js';

export function createAudio() {
  const whistlePitch = { amber: 311, mint: 392, rose: 466 };
  let context;
  let output;
  let noise;
  let muted = false;

  function unlock() {
    if (muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!context) {
      try {
        context = new Context();
      } catch {
        return;
      }
      output = context.createGain();
      output.gain.value = 0.48;
      output.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate / 2, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(at, length, start, end, volume, shape) {
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(start, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + Math.min(length * 0.25, 0.025));
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    voice.connect(envelope).connect(output);
    voice.start(at);
    voice.stop(at + length);
  }

  function puff(at, length, frequency, volume) {
    const source = context.createBufferSource();
    const band = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    band.type = 'bandpass';
    band.frequency.value = frequency;
    band.Q.value = 0.9;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    source.connect(band).connect(envelope).connect(output);
    source.start(at);
    source.stop(at + length);
  }

  function play(event) {
    if (muted || context?.state !== 'running') return;
    const now = context.currentTime;
    const pitch = whistlePitch[event.color] ?? whistlePitch.amber;
    switch (event.type) {
      case 'depart':
        tone(now, 0.21, pitch * 0.93, pitch * 1.04, 0.13, 'triangle');
        tone(now + 0.025, 0.17, pitch * 1.91, pitch * 2, 0.028, 'sine');
        puff(now + 0.13, 0.21, 1090, 0.17);
        puff(now + 0.35, 0.13, 830, 0.09);
        break;
      case 'switch':
        puff(now, 0.065, 1700, 0.21);
        tone(now + 0.025, 0.085, 181, 110, 0.12, 'triangle');
        break;
      case 'arrival':
        puff(now, 0.25, 2400, 0.10);
        for (const [index, ratio] of [2, 2.5, 3].entries()) {
          const at = now + 0.075 * index;
          tone(at, 0.36, pitch * ratio, pitch * ratio * 0.997, 0.085, 'sine');
          tone(at, 0.10, pitch * ratio * 2.72, pitch * ratio * 2.71, 0.025, 'sine');
        }
        break;
      case 'loss':
        puff(now, 0.31, 430, 0.39);
        tone(now, 0.44, 166, 64, 0.15, 'triangle');
        break;
      case 'win':
        Object.keys(PALETTE).forEach((color, i) =>
          tone(now + 0.22 + i * 0.11, 0.49, whistlePitch[color] * 2, whistlePitch[color] * 2.01, 0.095, 'triangle'));
        break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (output) output.gain.setTargetAtTime(muted ? 0 : 0.48, context.currentTime, 0.025);
    if (!muted) unlock();
  }

  return { unlock, play, setMuted };
}
