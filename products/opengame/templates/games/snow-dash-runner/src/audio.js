const NOTES = {
  flip: [587, 740, 988],
  victory: [392, 494, 587, 784],
  gameover: [262, 196, 131],
};

export class SkiAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      const ctx = new Audio();
      this.context = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : .52;
      this.master.connect(ctx.destination);

      const length = ctx.sampleRate * 2;
      this.snow = ctx.createBuffer(1, length, ctx.sampleRate);
      const samples = this.snow.getChannelData(0);
      let last = 0;
      for (let i = 0; i < length; i++) {
        const grain = Math.random() * 2 - 1;
        last = (last + .035 * grain) / 1.035;
        samples[i] = Math.max(-1, Math.min(1, last * 4.2 + grain * .34));
      }

      const wash = ctx.createBufferSource();
      wash.buffer = this.snow;
      wash.loop = true;
      this.wind = ctx.createBiquadFilter();
      this.wind.type = "lowpass";
      this.wind.frequency.value = 240;
      this.windLevel = ctx.createGain();
      this.windLevel.gain.value = 0;
      wash.connect(this.wind).connect(this.windLevel).connect(this.master);
      wash.start();

      const rumble = ctx.createOscillator();
      rumble.type = "sine";
      rumble.frequency.value = 43;
      this.rumbleLevel = ctx.createGain();
      this.rumbleLevel.gain.value = 0;
      rumble.connect(this.rumbleLevel).connect(this.master);
      rumble.start();
    }
    if (this.context.state === "suspended") this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    this.unlock();
    if (this.context) this.master.gain.setTargetAtTime(this.muted ? 0 : .52, this.context.currentTime, .03);
    return this.muted;
  }

  mix(game) {
    if (!this.context || this.context.state !== "running") return;
    const now = this.context.currentTime;
    const active = game.phase === "playing";
    const pressure = Math.max(0, 1 - game.gap / 340);
    this.wind.frequency.setTargetAtTime(180 + game.speed * 1.6 + (game.player.airborne ? 590 : 0), now, .1);
    this.windLevel.gain.setTargetAtTime(active ? .028 + game.speed * .00011 : 0, now, .11);
    this.rumbleLevel.gain.setTargetAtTime(active ? pressure * .18 : 0, now, .14);
  }

  spray(duration, high, low, volume, filterType = "lowpass") {
    const ctx = this.context;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.snow;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = .9;
    filter.frequency.setValueAtTime(high, now);
    filter.frequency.exponentialRampToValueAtTime(low, now + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(.001, now);
    gain.gain.linearRampToValueAtTime(volume, now + .022);
    gain.gain.exponentialRampToValueAtTime(.001, now + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(now, Math.random());
    source.stop(now + duration);
  }

  chime(frequency, offset, fall = false) {
    const ctx = this.context;
    const at = ctx.currentTime + offset;
    const tone = ctx.createOscillator();
    const gain = ctx.createGain();
    tone.type = fall ? "sine" : "triangle";
    tone.frequency.setValueAtTime(frequency, at);
    tone.frequency.exponentialRampToValueAtTime(frequency * (fall ? .69 : 1.012), at + .26);
    gain.gain.setValueAtTime(.001, at);
    gain.gain.exponentialRampToValueAtTime(.135, at + .024);
    gain.gain.exponentialRampToValueAtTime(.001, at + .28);
    tone.connect(gain).connect(this.master);
    tone.start(at);
    tone.stop(at + .28);
  }

  play(type) {
    if (!this.context || this.context.state !== "running" || this.muted) return;
    if (type === "jump") this.spray(.17, 950, 3800, .19, "bandpass");
    if (type === "ramp") this.spray(.27, 440, 2600, .25, "bandpass");
    if (type === "land") this.spray(.19, 2100, 280, .18);
    if (type === "hit" || type === "rough") this.spray(.41, 1300, 140, .45);
    if (type === "gameover") this.spray(.76, 1900, 90, .54);
    NOTES[type]?.forEach((note, i) => this.chime(note, i * .077, type === "gameover"));
  }
}
