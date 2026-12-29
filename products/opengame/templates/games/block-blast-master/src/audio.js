// Short resonant notes mimic wooden blocks. Clears add a bright, tuned chord.
export class BlockAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.ctx) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) return;
        this.ctx = new Context();
        this.output = this.ctx.createDynamicsCompressor();
        this.output.connect(this.ctx.destination);
        const length = Math.round(this.ctx.sampleRate * .09);
        this.grain = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
        const samples = this.grain.getChannelData(0);
        for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
      }
      if (this.ctx.state === "suspended" && !this.resuming) {
        this.resuming = this.ctx.resume().catch(() => {}).finally(() => { this.resuming = null; });
      }
    } catch {
      // Audio is optional on devices without a usable output.
    }
  }

  tone(freq, end, at, span, volume, type = "sine") {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + span);
    gain.gain.setValueAtTime(.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .009);
    gain.gain.exponentialRampToValueAtTime(.001, at + span);
    osc.connect(gain).connect(this.output);
    osc.start(at);
    osc.stop(at + span);
  }

  tap(at, pitch, volume) {
    this.tone(pitch, pitch * .51, at, .09, volume, "triangle");
    this.tone(pitch * 2.73, pitch * 1.7, at, .045, volume * .23);
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.grain;
    filter.type = "bandpass";
    filter.frequency.value = pitch * 6;
    gain.gain.value = volume * .35;
    source.connect(filter).connect(gain).connect(this.output);
    source.start(at);
  }

  play(cue, count = 0, combo = 0) {
    if (this.muted || !this.grain) return;
    if (this.ctx.state !== "running") {
      this.resuming?.then(() => {
        if (this.ctx.state === "running") this.play(cue, count, combo);
      });
      return;
    }
    const at = this.ctx.currentTime + .007;
    if (cue === "grab") this.tap(at, 420, .045);
    if (cue === "drop") this.tap(at, 259, .13);
    if (cue === "reject") this.tap(at, 138, .08);
    if (cue === "clear") {
      this.tap(at, 205, .16);
      const root = 392 * 2 ** (Math.min(Math.max(combo - 1, 0), 5) / 12);
      [1, 1.25, 1.5, ...(count > 1 ? [2] : [])].forEach((ratio, i) => {
        this.tone(root * ratio, root * ratio * .997, at + .045 * i, .36, .066);
        this.tone(root * ratio * 2, root * ratio * 2, at + .045 * i, .17, .021);
      });
    }
    const motifs = { start: [294, 392, 587], win: [392, 494, 587, 784], loss: [330, 262, 196] };
    motifs[cue]?.forEach((freq, i) => {
      this.tone(freq, freq * .995, at + .085 * i, .23, .08, "triangle");
    });
  }
}
