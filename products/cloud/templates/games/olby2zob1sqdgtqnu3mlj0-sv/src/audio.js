export class SpiralAudio {
  constructor() {
    this.context = null;
    this.muted = false;
    this.paused = false;
    this.voices = 0;
  }

  async unlock() {
    try {
      if (!this.context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return false;
        this.context = new Audio();
        this.build();
      }
      if (this.context.state !== 'running') await this.context.resume();
      return true;
    } catch {
      return false;
    }
  }

  build() {
    const context = this.context;
    this.input = context.createGain();
    this.master = context.createGain();
    this.master.gain.value = this.muted || this.paused ? 0 : 0.74;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -20;
    limiter.ratio.value = 4;
    this.input.connect(this.master);
    this.master.connect(limiter).connect(context.destination);

    this.echo = context.createDelay(1);
    this.echo.delayTime.value = 0.24;
    const feedback = context.createGain();
    feedback.gain.value = 0.31;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1850;
    this.echo.connect(filter).connect(feedback);
    feedback.connect(this.echo);
    feedback.connect(this.master);

    const reverb = context.createConvolver();
    const length = Math.floor(context.sampleRate * 1.3);
    const impulse = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const samples = impulse.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 4;
      }
    }
    reverb.buffer = impulse;
    this.space = context.createGain();
    this.space.connect(reverb).connect(this.master);
  }

  updateVolume() {
    if (!this.master) return;
    this.master.gain.setTargetAtTime(this.muted || this.paused ? 0 : 0.74, this.context.currentTime, 0.035);
  }

  play({ midi, ratio, pace, pan }) {
    if (this.muted || this.paused || this.context?.state !== 'running' || this.voices >= 12) return;
    const context = this.context;
    const now = context.currentTime;
    const length = 0.82 - pace * 0.21;
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    const carrier = context.createOscillator();
    const modulator = context.createOscillator();
    const index = context.createGain();
    const envelope = context.createGain();
    const position = context.createStereoPanner?.() ?? context.createGain();
    const echoSend = context.createGain();
    const roomSend = context.createGain();

    carrier.frequency.value = frequency;
    modulator.frequency.value = frequency * ratio;
    index.gain.setValueAtTime(frequency * (0.18 + pace * 0.8), now);
    index.gain.exponentialRampToValueAtTime(frequency * 0.055, now + length * 0.7);
    modulator.connect(index).connect(carrier.frequency);
    envelope.gain.setValueAtTime(0.0001, now);
    envelope.gain.exponentialRampToValueAtTime(0.13 + 0.09 * pace, now + 0.035);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + length);
    if (position.pan) position.pan.value = pan * 0.72;
    echoSend.gain.value = 0.22 + pace * 0.46;
    roomSend.gain.value = 0.29 + pace * 0.15;
    carrier.connect(envelope).connect(position).connect(this.input);
    position.connect(echoSend).connect(this.echo);
    position.connect(roomSend).connect(this.space);
    this.voices++;
    carrier.onended = () => {
      this.voices--;
      for (const node of [carrier, modulator, index, envelope, position, echoSend, roomSend]) node.disconnect();
    };
    for (const source of [carrier, modulator]) {
      source.start(now);
      source.stop(now + length + 0.015);
    }
  }
}
