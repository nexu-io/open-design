const CAMP_MOTIF = [196, 0, 293.66, 329.63, 0, 293.66, 246.94, 0];
const SIEGE_MOTIF = [146.83, 0, 220, 146.83, 174.61, 0, 220, 196];

export class KeepAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.context = null;
    this.pulse = 0;
    this.nextBeat = 0;
    this.lastShot = {};
  }

  unlock() {
    if (this.muted) return;
    if (!this.context) {
      if (!window.AudioContext) return;
      try {
        const context = new AudioContext();
        this.context = context;
        const master = this.master = context.createGain();
        master.gain.value = 0.5;
        master.connect(context.destination);
        this.gravel = context.createBuffer(1, Math.round(context.sampleRate * 0.38), context.sampleRate);
        const noise = this.gravel.getChannelData(0);
        for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.5, this.context.currentTime, 0.035);
    }
    if (!muted) this.unlock();
  }

  tone(start, duration, frequency, finish, volume, type = 'sine') {
    const context = this.context;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(finish, start + duration);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + Math.min(0.018, duration / 3));
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(envelope);
    envelope.connect(this.master);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.015);
  }

  noise(start, duration, frequency, finish, volume) {
    const context = this.context;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = this.gravel;
    filter.type = 'bandpass';
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(finish, start + duration);
    envelope.gain.setValueAtTime(volume, start);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(this.master);
    source.start(start);
    source.stop(start + duration);
  }

  react(events) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    for (const { type, kind, combo, boss } of events) {
      if (type === 'shot') {
        if (now - (this.lastShot[kind] ?? -1) < 0.11) continue;
        this.lastShot[kind] = now;
        if (kind === 'bolt') {
          this.noise(now, 0.11, 3000, 410, 0.12);
          this.tone(now, 0.09, 230, 104, 0.08, 'triangle');
        } else if (kind === 'mortar') {
          this.tone(now, 0.18, 94, 35, 0.22);
          this.noise(now + 0.045, 0.21, 760, 142, 0.22);
        } else {
          this.tone(now, 0.16, 1120, 338, 0.055, 'triangle');
          this.tone(now + 0.035, 0.15, 1740, 1120, 0.045);
        }
      } else if (type === 'build' || type === 'clear') {
        const notes = type === 'build' ? [261.63, 392, 523.25] : [293.66, 369.99, 440, 587.33];
        notes.forEach((pitch, index) => this.tone(now + index * 0.07, 0.23, pitch, pitch, 0.12, 'triangle'));
      } else if (type === 'wave') {
        this.tone(now, 0.56, boss ? 73.42 : 110, boss ? 82.41 : 146.83, 0.19, 'triangle');
        this.tone(now + 0.02, 0.38, boss ? 146.83 : 220, boss ? 164.81 : 293.66, 0.11, 'sawtooth');
      } else if (type === 'kill') {
        this.tone(now, 0.115, 420 + Math.min(combo, 8) * 43, 315 + Math.min(combo, 8) * 43, 0.125);
        if (kind === 'b') this.noise(now, 0.36, 380, 80, 0.48);
      } else if (type === 'flare' || type === 'freeze') {
        if (type === 'flare') {
          this.tone(now, 0.62, 142, 39, 0.32);
          this.noise(now, 0.34, 2150, 110, 0.4);
        } else {
          [659.25, 880, 1174.66, 1760].forEach((pitch, index) => this.tone(now + index * 0.049, 0.48, pitch, pitch * 0.75, 0.09, 'triangle'));
        }
      } else if (type === 'leak') {
        this.tone(now, 0.31, 196, 75, 0.2, 'triangle');
      } else if (type === 'win' || type === 'loss') {
        const notes = type === 'win' ? [261.63, 329.63, 392, 523.25, 659.25] : [293.66, 246.94, 174.61, 146.83];
        notes.forEach((pitch, index) => this.tone(now + index * 0.13, 0.54, pitch, pitch, 0.17, 'triangle'));
      }
    }
  }

  update(phase, active) {
    if (this.muted || this.context?.state !== 'running' || phase === 'paused' || phase === 'victory' || phase === 'gameover') return;
    const now = this.context.currentTime;
    if (now < this.nextBeat) return;
    const step = this.pulse++ % 8;
    const pitch = (active ? SIEGE_MOTIF : CAMP_MOTIF)[step];
    this.nextBeat = now + (active ? 0.25 : 0.44);
    if (pitch) {
      this.tone(now, 0.54, pitch, pitch * 0.997, 0.054, 'triangle');
      this.tone(now + 0.02, 0.28, pitch * 2, pitch * 2, 0.024);
    }
    if (active && !(step % 2)) this.tone(now, 0.18, step === 4 ? 80 : 103, 38, 0.14);
  }
}
