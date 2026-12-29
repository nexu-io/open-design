const PITCHES = { A: 523.25, B: 587.33, C: 659.25, D: 783.99, E: 880, F: 987.77, G: 1046.5 };

export class LoomAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const AudioEngine = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioEngine) return;
    if (!this.context) {
      try {
        this.context = new AudioEngine();
      } catch {
        return;
      }
      this.output = this.context.createGain();
      this.output.gain.value = .32;
      this.output.connect(this.context.destination);
      const rate = this.context.sampleRate;
      this.fiber = this.context.createBuffer(1, Math.ceil(rate * .11), rate);
      const wave = this.fiber.getChannelData(0);
      for (let i = 0; i < wave.length; i++) {
        const swell = Math.sin(Math.PI * i / wave.length) ** 2;
        wave[i] = (Math.random() * 2 - 1) * swell;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.output.gain.setTargetAtTime(muted ? 0 : .32, this.context.currentTime, .018);
  }

  brush(when, frequency, gain, speed = 1) {
    const ctx = this.context;
    const noise = ctx.createBufferSource();
    noise.buffer = this.fiber;
    noise.playbackRate.value = speed;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, when);
    filter.frequency.exponentialRampToValueAtTime(frequency * .62, when + .1);
    filter.Q.value = .85;
    const level = ctx.createGain();
    level.gain.value = gain;
    noise.connect(filter).connect(level).connect(this.output);
    noise.start(when);
  }

  pluck(when, frequency, volume, duration) {
    const ctx = this.context;
    const tone = ctx.createOscillator();
    const level = ctx.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(frequency * 1.013, when);
    tone.frequency.exponentialRampToValueAtTime(frequency, when + .035);
    level.gain.setValueAtTime(.001, when);
    level.gain.exponentialRampToValueAtTime(volume, when + .008);
    level.gain.exponentialRampToValueAtTime(.001, when + duration);
    tone.connect(level).connect(this.output);
    tone.start(when);
    tone.stop(when + duration + .01);
  }

  play(event) {
    if (!event || this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const pitch = PITCHES[event.color] ?? 392;
    switch (event.type) {
      case 'pick':
        this.brush(now, 2000, .15, 1.35);
        this.pluck(now, pitch, .11, .11);
        break;
      case 'move':
        this.brush(now, 1200, .27);
        this.pluck(now + .07, pitch / 2, .18, .18);
        break;
      case 'stitch':
        this.brush(now, 1900, .23);
        [1, 1.25, 1.5, event.combo > 1 ? 2 : 1.5].forEach((ratio, note) => {
          this.pluck(now + .11 + note * .065, pitch * ratio, .14, .32);
        });
        break;
      case 'win':
        [392, 523.25, 659.25, 783.99, 1046.5].forEach((note, index) => {
          this.pluck(now + index * .095, note, .2, .5);
        });
        break;
      case 'blocked':
        this.brush(now, 620, .26, .8);
        this.pluck(now, 147, .11, .15);
        break;
      case 'undo':
        this.brush(now, 1500, .18, .92);
        this.pluck(now, 330, .13, .17);
        break;
    }
  }
}
