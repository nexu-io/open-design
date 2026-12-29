export class MeadowAudio {
  constructor() {
    this.enabled = true;
    this.context = null;
  }

  unlock() {
    if (!this.enabled) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    try {
      if (!this.context) {
        this.context = new Context();
        this.mix = this.context.createGain();
        this.mix.gain.value = .42;
        this.mix.connect(this.context.destination);
        this.noise = this.context.createBuffer(1, this.context.sampleRate / 4, this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === "suspended") this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  mute(muted) {
    this.enabled = !muted;
    if (!muted) this.unlock();
    if (this.context) this.mix.gain.setTargetAtTime(muted ? 0 : .42, this.context.currentTime, .015);
  }

  note(at, from, to, length, volume, shape = "sine") {
    const osc = this.context.createOscillator();
    const gain = this.context.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    gain.gain.setValueAtTime(.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .006);
    gain.gain.exponentialRampToValueAtTime(.001, at + length);
    osc.connect(gain).connect(this.mix);
    osc.start(at);
    osc.stop(at + length);
  }

  grit(at, frequency, length, volume) {
    const sample = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    sample.buffer = this.noise;
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency / 3, at + length);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(.001, at + length);
    sample.connect(filter).connect(gain).connect(this.mix);
    sample.start(at);
    sample.stop(at + length);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== "running") return;
    const now = this.context.currentTime;
    if (event.type === "spawn") {
      if (event.kind === "gold") this.note(now, 640, 960, .09, .06, "triangle");
    } else if (event.type === "hit") {
      const ring = 430 * 2 ** (Math.min(event.combo, 10) / 12);
      this.grit(now, 1600, .045, .27);
      this.note(now, 190, 64, .105, .27, "triangle");
      this.note(now + .025, ring, ring * .98, .13, .12, "triangle");
      if (event.kind === "gold") this.note(now + .06, ring * 2, ring * 1.97, .19, .08);
    } else if (event.type === "empty") {
      this.grit(now, 1200, .06, .17);
      this.note(now, 90, 48, .09, .16);
    } else if (event.type === "penalty") {
      if (event.kind === "bomb") {
        this.grit(now, 730, .23, .53);
        this.note(now, 83, 29, .33, .39, "triangle");
      } else {
        this.note(now, 385, 615, .10, .17, "triangle");
        this.note(now + .10, 580, 250, .16, .15, "triangle");
      }
    } else {
      const tunes = {
        fever: [392, 523, 659, 784, 1047],
        win: [523, 659, 784, 1047],
        loss: [392, 311, 262],
        start: [294, 392, 587],
        hurry: [660, 520],
      };
      tunes[event.type]?.forEach((hz, index) => {
        this.note(now + index * .075, hz, hz * .99, .25, .14, "triangle");
        this.note(now + index * .075, hz * 2, hz * 1.98, .11, .04);
      });
    }
  }
}
