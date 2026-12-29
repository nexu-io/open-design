export class RaceAudio {
  constructor() {
    this.muted = false;
    this.hostMuted = false;
    this.context = null;
  }

  get effectiveMuted() {
    return this.muted || this.hostMuted;
  }

  unlock() {
    if (this.effectiveMuted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      const context = this.context = new Audio();
      this.master = context.createGain();
      this.master.gain.value = 0.56;
      this.master.connect(context.destination);

      this.engine = context.createGain();
      this.engine.gain.value = 0;
      const intake = context.createBiquadFilter();
      intake.type = 'lowpass';
      intake.frequency.value = 225;
      intake.Q.value = 0.65;
      intake.connect(this.engine).connect(this.master);
      this.motors = ['sawtooth', 'triangle'].map((type, index) => {
        const motor = context.createOscillator();
        motor.type = type;
        motor.frequency.value = 48 + index * 23;
        motor.connect(intake);
        motor.start();
        return motor;
      });
      this.intake = intake;

      const length = Math.ceil(context.sampleRate * 0.28);
      this.rubber = context.createBuffer(1, length, context.sampleRate);
      const samples = this.rubber.getChannelData(0);
      for (let index = 0; index < length; index++) samples[index] = Math.random() * 2 - 1;
    }
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  }

  syncGain() {
    if (this.context && this.master) {
      this.master.gain.setTargetAtTime(this.effectiveMuted ? 0 : 0.56, this.context.currentTime, 0.02);
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this.syncGain();
  }

  setHostMuted(muted) {
    this.hostMuted = Boolean(muted);
    this.syncGain();
  }

  update(game) {
    if (!this.context) return;
    const now = this.context.currentTime;
    const driving = game.phase === 'playing';
    const rev = 44 + game.level * 2.5 + (game.elapsed % 2.2) * 13;
    this.engine.gain.setTargetAtTime(driving && !this.effectiveMuted ? 0.046 : 0, now, 0.05);
    if (driving) {
      this.motors[0].frequency.setTargetAtTime(rev, now, 0.055);
      this.motors[1].frequency.setTargetAtTime(rev * 1.53, now, 0.065);
      this.intake.frequency.setTargetAtTime(160 + rev * 2.4, now, 0.045);
    }
  }

  envelope(amplitude, start, length, side) {
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(amplitude, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    if (side !== undefined && this.context.createStereoPanner) {
      const pan = this.context.createStereoPanner();
      pan.pan.value = side === 0 ? -0.52 : 0.52;
      gain.connect(pan).connect(this.master);
    } else {
      gain.connect(this.master);
    }
    return gain;
  }

  sweep(type, from, to, amplitude, delay, length, side) {
    const start = this.context.currentTime + delay;
    const voice = this.context.createOscillator();
    voice.type = type;
    voice.frequency.setValueAtTime(from, start);
    voice.frequency.exponentialRampToValueAtTime(to, start + length);
    voice.connect(this.envelope(amplitude, start, length, side));
    voice.start(start);
    voice.stop(start + length + 0.015);
  }

  skid(side, impact) {
    const now = this.context.currentTime;
    const length = impact ? 0.26 : 0.12;
    const noise = this.context.createBufferSource();
    noise.buffer = this.rubber;
    const band = this.context.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = impact ? 1.1 : 3.6;
    band.frequency.setValueAtTime(impact ? 590 : 1950, now);
    band.frequency.exponentialRampToValueAtTime(impact ? 105 : 920, now + length);
    noise.connect(band).connect(this.envelope(impact ? 0.30 : 0.09, now, length, side));
    noise.start(now);
    noise.stop(now + length);
  }

  react({ type, side, combo }) {
    if (this.effectiveMuted || !this.context) return;
    if (this.context.state !== 'running' && type !== 'start') return;
    switch (type) {
      case 'start':
        this.sweep('sawtooth', 54, 158, 0.11, 0, 0.45);
        this.sweep('triangle', 110, 164, 0.12, 0.12, 0.29);
        break;
      case 'shift':
        this.skid(side, false);
        break;
      case 'fuel': {
        const pitch = (side === 0 ? 560 : 680) * (1 + Math.min(combo, 12) / 30);
        this.sweep('sine', pitch, pitch * 1.08, 0.16, 0, 0.15, side);
        this.sweep('triangle', pitch * 1.5, pitch * 1.82, 0.075, 0.053, 0.21, side);
        break;
      }
      case 'barrier':
        this.skid(side, true);
        this.sweep('triangle', 122, 36, 0.23, 0, 0.46, side);
        break;
      case 'miss':
        this.sweep('triangle', 340, 160, 0.17, 0, 0.22, side);
        this.sweep('sine', 150, 78, 0.14, 0.14, 0.28, side);
        break;
      case 'win':
        [261.63, 329.63, 392, 523.25].forEach((pitch, index) => {
          this.sweep('triangle', pitch, pitch, 0.13, index * 0.09, 0.42);
        });
        break;
    }
  }
}
