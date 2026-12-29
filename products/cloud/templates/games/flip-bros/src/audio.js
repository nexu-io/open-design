// Two pitched voices follow the teal and amber pilots through every maneuver.
export class FlightAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.master.gain.value = this.muted ? 0 : 0.58;
        this.master.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // A silent flight still works when audio is unavailable.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.58, this.context.currentTime, 0.025);
  }

  voice(from, to, start, duration, volume, wave = 'sine', pan = 0) {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    const stereo = ctx.createStereoPanner();
    const end = start + duration;
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, end);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, end);
    stereo.pan.value = pan;
    oscillator.connect(envelope).connect(stereo).connect(this.master);
    oscillator.start(start);
    oscillator.stop(end + 0.015);
  }

  play(type, formation = 1, combo = 0) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    switch (type) {
      case 'flip': {
        const [low, high] = formation === 1 ? [220, 590] : [590, 220];
        this.voice(low, high, now, 0.16, 0.16, 'triangle', -0.36);
        this.voice(high * 0.69, low * 0.69, now + 0.016, 0.17, 0.11, 'sine', 0.36);
        break;
      }
      case 'ring':
        this.voice(740, 970, now, 0.13, 0.12, 'sine', -0.25);
        this.voice(988, 1180, now + 0.038, 0.17, 0.09, 'sine', 0.25);
        break;
      case 'clear': {
        const note = 330 * 2 ** (Math.min(combo, 9) / 12);
        this.voice(note, note * 1.5, now, 0.12, 0.13, 'triangle', -0.25);
        this.voice(note * 1.5, note * 2, now + 0.04, 0.18, 0.1, 'sine', 0.25);
        break;
      }
      case 'hit':
        this.voice(175, 42, now, 0.24, 0.18, 'sawtooth');
        this.voice(108, 36, now + 0.01, 0.25, 0.23);
        break;
      case 'win':
        [392, 494, 587, 784].forEach((note, i) => this.voice(note, note, now + i * 0.085, 0.32, 0.15, 'triangle', i % 2 ? 0.25 : -0.25));
        break;
      case 'loss':
        this.voice(260, 132, now + 0.09, 0.27, 0.12, 'triangle');
        this.voice(190, 76, now + 0.22, 0.37, 0.15, 'sine');
        break;
      case 'start':
        this.voice(196, 392, now, 0.24, 0.14, 'triangle', -0.25);
        this.voice(294, 587, now + 0.045, 0.24, 0.15, 'sine', 0.25);
        break;
    }
  }
}
