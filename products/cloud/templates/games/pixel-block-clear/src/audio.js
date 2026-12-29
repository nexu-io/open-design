const PITCH = { T: 523.25, B: 440, P: 622.25, R: 392, Y: 587.33, W: 698.46 };

export class MosaicAudio {
  enabled = true;

  unlock() {
    if (!this.enabled) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
      if (this.output) return;
      const ctx = this.context;
      this.output = ctx.createGain();
      this.output.gain.value = .34;
      const limiter = ctx.createDynamicsCompressor();
      this.output.connect(limiter).connect(ctx.destination);
      this.chips = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .045), ctx.sampleRate);
      const data = this.chips.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const fade = 1 - i / data.length;
        data[i] = (Math.random() * 2 - 1) * fade * fade;
      }
    } catch {
      // The game still runs on browsers without usable audio output.
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.output) this.output.gain.setTargetAtTime(enabled ? .34 : 0, this.context.currentTime, .02);
  }

  tone(at, pitch, type, duration, volume, endPitch = pitch) {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(pitch, at);
    oscillator.frequency.exponentialRampToValueAtTime(endPitch, at + duration);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(gain).connect(this.output);
    oscillator.start(at);
    oscillator.stop(at + duration + .01);
  }

  fracture(at, pitch) {
    const ctx = this.context;
    const noise = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    noise.buffer = this.chips;
    filter.type = 'bandpass';
    filter.frequency.value = pitch * 5;
    filter.Q.value = .9;
    gain.gain.value = .21;
    noise.connect(filter).connect(gain).connect(this.output);
    noise.start(at);
  }

  clear({ color, waves }) {
    if (!this.enabled || !this.output) return;
    const now = this.context.currentTime + .01;
    const pitch = PITCH[color] ?? 523.25;
    waves.slice(0, 6).forEach((wave, index) => {
      const at = now + index * .076;
      const note = pitch * [1, 1.25, 1.5, 2, 2.5, 3][index];
      this.fracture(at, note);
      this.tone(at, note, 'triangle', .14, Math.min(.38, .17 + wave.length * .015), note * .91);
      this.tone(at + .012, note * 2.01, 'sine', .08, .13);
    });
  }

  cue(kind) {
    if (!this.enabled || !this.output) return;
    const notes = {
      start: [392, 523.25, 659.25],
      victory: [523.25, 659.25, 783.99, 1046.5],
      gameover: [440, 369.99, 293.66],
    }[kind];
    const now = this.context.currentTime + (kind === 'start' ? .01 : .18);
    notes.forEach((pitch, index) => {
      const at = now + index * .096;
      this.tone(at, pitch, 'triangle', .26, .24);
      this.tone(at + .017, pitch * 2, 'sine', .18, .12);
    });
  }
}
