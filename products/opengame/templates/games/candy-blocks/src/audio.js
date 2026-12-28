// Glassy pitched pops, fizzy sugar tails and a tiny two-voice cadence.
export class CandyAudio {
  constructor(muted) {
    this.muted = muted;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.gain.value = .48;
        this.output.connect(this.context.destination);
        this.sugar = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * .12), this.context.sampleRate);
        const samples = this.sugar.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (this.context) this.output.gain.setTargetAtTime(muted ? 0 : .48, this.context.currentTime, .018);
  }

  tone(time, pitch, end, duration, loudness, wave = 'sine') {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(pitch, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(loudness, time + .008);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + duration + .01);
  }

  fizz(time, pitch, volume) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = this.sugar;
    filter.type = 'bandpass';
    filter.frequency.value = pitch;
    filter.Q.value = .75;
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(.0001, time + .11);
    source.connect(filter).connect(gain).connect(this.output);
    source.start(time);
  }

  play(type, count = 0, streak = 1) {
    if (this.muted || !this.context) return;
    const now = this.context.currentTime + .012;
    if (type === 'match') {
      const root = 340 * 2 ** ((streak - 1) / 8);
      const tones = Math.min(5, count + 1);
      const steps = [0, 4, 7, 12, 16];
      for (let i = 0; i < tones; i++) {
        const pitch = root * 2 ** (steps[i] / 12);
        this.tone(now + i * .032, pitch * 1.17, pitch, .16, .19, 'triangle');
        this.tone(now + i * .032, pitch * 2.63, pitch * 2, .085, .068);
      }
      this.fizz(now, 2600, .13);
    } else if (type === 'drop') {
      this.tone(now, 232, 148, .15, .16, 'triangle');
      this.fizz(now + .03, 740, .09);
    } else if (type === 'miss') {
      this.tone(now, 170, 127, .11, .12);
    } else if (type === 'victory') {
      [523, 659, 784, 1047].forEach((pitch, i) => {
        const time = now + .14 + i * .095;
        this.tone(time, pitch, pitch * .997, .38, .18, 'triangle');
        this.tone(time, pitch * 2.5, pitch * 2, .19, .055);
      });
      this.tone(now + .14, 262, 262, .75, .16);
    } else if (type === 'gameover') {
      this.tone(now, 360, 238, .28, .15, 'triangle');
      this.tone(now + .17, 241, 145, .42, .16);
    } else if (type === 'start') {
      this.tone(now, 440, 522, .16, .12);
      this.tone(now + .07, 655, 784, .23, .11, 'triangle');
    }
  }
}
