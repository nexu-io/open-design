export class LabAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (this.muted || !Context) return;
    try {
      this.context ??= new Context();
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
    } catch {
      // The puzzle remains playable when audio is unavailable.
    }
  }

  voice(wave, from, to, delay, duration, volume, pan = 0) {
    const ctx = this.context;
    const time = ctx.currentTime + delay;
    const tone = ctx.createOscillator();
    const envelope = ctx.createGain();
    const position = ctx.createStereoPanner();
    tone.type = wave;
    tone.frequency.setValueAtTime(from, time);
    tone.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    position.pan.value = pan;
    tone.connect(envelope).connect(position).connect(ctx.destination);
    tone.start(time);
    tone.stop(time + duration + 0.01);
    tone.onended = () => { tone.disconnect(); envelope.disconnect(); position.disconnect(); };
  }

  play(type) {
    if (this.muted || this.context?.state !== 'running') return;
    switch (type) {
      case 'peek':
        this.voice('sine', 523, 526, 0, 0.18, 0.075);
        this.voice('sine', 783, 790, 0.1, 0.27, 0.066);
        break;
      case 'hide':
        this.voice('triangle', 150, 64, 0, 0.16, 0.11);
        this.voice('square', 850, 320, 0.04, 0.048, 0.02);
        break;
      case 'swap':
        this.voice('triangle', 214, 550, 0, 0.17, 0.035, Math.random() - 0.5);
        this.voice('sine', 550, 295, 0.034, 0.13, 0.038);
        break;
      case 'guess':
        this.voice('sine', 1046, 1046, 0, 0.12, 0.046);
        break;
      case 'hit':
        [659, 988, 1319].forEach((note, i) => {
          this.voice('sine', note, note * 1.005, i * 0.065, 0.32, 0.09 - i * 0.015, (i - 1) * 0.22);
        });
        break;
      case 'miss':
        this.voice('triangle', 233, 93, 0, 0.26, 0.086);
        this.voice('sine', 175, 82, 0.1, 0.32, 0.085);
        break;
    }
  }
}
