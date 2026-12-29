const deploymentNotes = {
  basic: [523, 784, 659],
  tank: [220, 330, 294],
  ninja: [740, 988, 1109],
  archer: [440, 587, 880],
  titan: [147, 220, 330],
};

export class BattlefieldAudio {
  constructor(muted) {
    this.muted = Boolean(muted);
    this.hostMuted = false;
    this.lastImpact = -1;
  }

  get effectiveMuted() {
    return this.muted || this.hostMuted;
  }

  wake() {
    if (this.effectiveMuted) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      this.context = new Audio();
      this.bus = this.context.createGain();
      this.bus.gain.value = .62;
      this.bus.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  syncGain() {
    if (!this.effectiveMuted) this.wake();
    if (this.context && this.bus) {
      this.bus.gain.setTargetAtTime(this.effectiveMuted ? 0 : .62, this.context.currentTime, .025);
    }
  }

  mute(value) {
    this.muted = Boolean(value);
    this.syncGain();
  }

  setHostMuted(value) {
    this.hostMuted = Boolean(value);
    this.syncGain();
  }

  voice(time, from, to, length, volume, wave = 'sine') {
    const c = this.context;
    const oscillator = c.createOscillator();
    const envelope = c.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + length * .9);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .013);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    oscillator.connect(envelope).connect(this.bus);
    oscillator.start(time);
    oscillator.stop(time + length + .018);
  }

  thump(time, duration, volume, cutoff) {
    const c = this.context;
    const count = Math.ceil(c.sampleRate * duration);
    const buffer = c.createBuffer(1, count, c.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < count; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / count) ** 2;
    const noise = c.createBufferSource();
    const filter = c.createBiquadFilter();
    const gain = c.createGain();
    noise.buffer = buffer;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, cutoff / 4), time + duration);
    gain.gain.value = volume;
    noise.connect(filter).connect(gain).connect(this.bus);
    noise.start(time);
  }

  play(events) {
    if (this.effectiveMuted || this.context?.state !== 'running') return;
    const now = this.context.currentTime + .005;
    for (const event of events) {
      if (event.type === 'spawn' && event.side === 0) {
        const notes = deploymentNotes[event.id];
        this.voice(now, notes[0] * .76, notes[0], .075, .096, 'triangle');
        this.voice(now + .055, notes[1], notes[2], .14, .092, 'triangle');
      }
      if (event.type === 'hit' && now - this.lastImpact > .105) {
        this.lastImpact = now;
        this.voice(now, event.base ? 119 : 260, event.base ? 50 : 133, .102, .077, 'triangle');
        this.thump(now, .083, .105, event.base ? 480 : 1800);
      }
      if (event.type === 'shot' && event.side === 0) this.voice(now, 1260, 305, .075, .031);
      if (event.type === 'start') {
        [392, 523, 659, 784].forEach((note, index) => this.voice(now + index * .078, note, note * .99, .23, .088, 'triangle'));
      }
      if (event.type === 'upgrade') {
        [494, 622, 740, 988].forEach((note, index) => this.voice(now + index * .048, note, note * 1.02, .18, .083));
      }
      if (event.type === 'beam') {
        this.voice(now, 220, 1160, .21, .095, 'triangle');
        this.voice(now + .07, 100, 43, .49, .20);
        this.voice(now + .14, 960, 201, .36, .09, 'sawtooth');
        this.thump(now + .10, .46, .17, 2900);
      }
      if (event.type === 'collapse') {
        this.thump(now, .48, .24, 720);
        this.voice(now, 92, 35, .51, .18);
        const notes = event.side ? [523, 659, 784, 1047, 784, 1047] : [392, 330, 277, 196];
        notes.forEach((note, index) => this.voice(now + .18 + index * .107, note, note * .995, .32, .10, 'triangle'));
      }
    }
  }
}
