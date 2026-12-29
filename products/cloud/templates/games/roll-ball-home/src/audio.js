const notes = {
  start: [330, 440, 660],
  switch: [165, 247, 494],
  checkpoint: [392, 523, 659],
  launch: [185, 370],
  respawn: [196, 294, 392],
  win: [392, 494, 587, 784, 988],
  loss: [247, 185, 123],
};

export class TrackAudio {
  constructor(enabled) {
    this.enabled = enabled;
  }

  unlock() {
    if (!this.enabled) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    try {
      if (!this.context) this.setup(new Context());
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The game also runs on devices without an available audio output.
    }
  }

  setup(context) {
    this.context = context;
    this.master = context.createGain();
    this.master.gain.value = 0.25;
    this.master.connect(context.destination);

    const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * 0.5;
    const rolling = context.createBufferSource();
    rolling.buffer = buffer;
    rolling.loop = true;
    this.filter = context.createBiquadFilter();
    this.filter.type = 'bandpass';
    this.filter.Q.value = 0.85;
    this.rollingVolume = context.createGain();
    this.rollingVolume.gain.value = 0;
    rolling.connect(this.filter).connect(this.rollingVolume).connect(this.master);
    rolling.start();
  }

  toggle() {
    this.enabled = !this.enabled;
    this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(this.enabled ? 0.25 : 0, this.context.currentTime, 0.02);
    return this.enabled;
  }

  roll(speed) {
    if (!this.context) return;
    const now = this.context.currentTime;
    this.rollingVolume.gain.setTargetAtTime(speed * 0.036, now, 0.055);
    this.filter.frequency.setTargetAtTime(125 + speed * 82, now, 0.06);
  }

  strike(frequency, end, start, duration, weight, type = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + duration * 0.85);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(weight, start + 0.013);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  play(type, combo = 1) {
    if (!this.enabled || !this.context) return;
    const now = this.context.currentTime + 0.012;
    if (type === 'land' || type === 'bump') {
      this.strike(type === 'land' ? 143 : 231, 57, now, 0.18, 0.32, 'triangle');
      this.strike(620, 118, now, 0.072, 0.065);
      return;
    }
    if (type === 'gem') {
      const pitch = 622 * 2 ** ((Math.min(combo, 4) - 1) / 6);
      this.strike(pitch, pitch, now, 0.24, 0.27);
      this.strike(pitch * 2.05, pitch * 1.98, now, 0.12, 0.12);
      this.strike(pitch * 1.5, pitch * 1.5, now + 0.065, 0.19, 0.11);
      return;
    }
    (notes[type] ?? []).forEach((pitch, i) => {
      this.strike(pitch, pitch * (type === 'launch' ? 1.42 : 0.995), now + i * 0.075, type === 'win' ? 0.38 : 0.22, 0.21, i ? 'sine' : 'triangle');
    });
  }
}
