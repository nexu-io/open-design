import { TONES } from './config.js';

export class OrbitAudio {
  context;
  muted = false;

  async unlock() {
    if (this.muted) return;
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      if (!this.context) this.build(new Context());
      if (this.context.state === 'suspended') await this.context.resume();
    } catch {
      // Playback remains available visually when the host blocks Web Audio.
    }
  }

  build(context) {
    this.context = context;
    this.bus = context.createGain();
    this.excite = context.createGain();
    const master = context.createGain();
    const limiter = context.createDynamicsCompressor();
    const delay = context.createDelay(1);
    const feedback = context.createGain();
    const echoFilter = context.createBiquadFilter();
    const echo = context.createGain();
    const space = context.createConvolver();
    const wet = context.createGain();
    const length = Math.floor(context.sampleRate * 1.45);
    const impulse = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const samples = impulse.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
      }
    }
    space.buffer = impulse;
    echoFilter.frequency.value = 1900;
    feedback.gain.value = 0.31;
    echo.gain.value = 0.26;
    wet.gain.value = 0.20;
    master.gain.value = 0.70;
    this.bus.connect(master);
    this.bus.connect(this.excite);
    this.excite.connect(delay);
    this.excite.connect(space).connect(wet).connect(master);
    delay.connect(echoFilter).connect(feedback).connect(delay);
    echoFilter.connect(echo).connect(master);
    master.connect(limiter).connect(context.destination);
    this.master = master;
    this.delay = delay;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.70, this.context.currentTime, 0.035);
    if (!muted) this.unlock();
  }

  transport(playing) {
    if (!this.excite) return;
    this.excite.gain.setTargetAtTime(playing ? 1 : 0, this.context.currentTime, 0.04);
  }

  note(ring, step, stage, preview = false) {
    const ctx = this.context;
    if (this.muted || ctx?.state !== 'running') return;
    const time = ctx.currentTime + 0.008;
    const midi = stage.root + TONES[ring] + (ring > 1 ? 12 : 0);
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    const body = ctx.createOscillator();
    const bell = ctx.createOscillator();
    const tone = ctx.createBiquadFilter();
    const shimmer = ctx.createGain();
    const voice = ctx.createGain();
    const pan = ctx.createStereoPanner?.();
    const peak = preview ? 0.07 : 0.155;
    const decay = 0.39 + (4 - ring) * 0.055;

    this.delay.delayTime.setTargetAtTime(60 / stage.bpm * 0.75, time, 0.035);
    body.type = ring < 2 ? 'triangle' : 'sine';
    body.frequency.value = frequency;
    bell.frequency.value = frequency * (ring < 2 ? 2 : 3);
    bell.detune.value = 4;
    tone.frequency.value = 1400 + ring * 550;
    shimmer.gain.setValueAtTime(0.27, time);
    shimmer.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    voice.gain.setValueAtTime(0.0001, time);
    voice.gain.exponentialRampToValueAtTime(peak, time + 0.016);
    voice.gain.exponentialRampToValueAtTime(0.0001, time + decay);
    body.connect(tone);
    bell.connect(shimmer).connect(tone);
    tone.connect(voice);
    if (pan) {
      pan.pan.value = Math.sin(step * Math.PI / 8) * 0.55;
      voice.connect(pan).connect(this.bus);
    } else {
      voice.connect(this.bus);
    }
    body.start(time);
    bell.start(time);
    body.stop(time + decay + 0.02);
    bell.stop(time + 0.18);
    body.onended = () => {
      for (const node of [body, bell, shimmer, tone, voice, pan]) node?.disconnect();
    };
  }
}
