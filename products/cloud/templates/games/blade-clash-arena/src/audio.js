// Sword impacts use inharmonic steel partials and a short filtered scrape.
export class ArenaAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted || !window.AudioContext) return;
    if (!this.context) {
      const context = new AudioContext();
      this.master = context.createGain();
      this.master.gain.value = 0.36;
      this.master.connect(context.destination);
      this.noise = context.createBuffer(1, Math.floor(context.sampleRate * 0.24), context.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let index = 0; index < samples.length; index += 1) samples[index] = Math.random() * 2 - 1;
      this.context = context;
    }
    if (this.context.state === "suspended") this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.context) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.36, this.context.currentTime, 0.015);
    return this.muted;
  }

  tone(from, to, duration, volume, delay = 0, type = "sine") {
    const context = this.context;
    const time = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  air(from, to, duration, volume) {
    const context = this.context;
    const time = context.currentTime;
    const voice = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    voice.buffer = this.noise;
    filter.type = "bandpass";
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    voice.connect(filter).connect(envelope).connect(this.master);
    voice.start(time);
    voice.stop(time + duration);
  }

  play(type, player = true) {
    if (this.muted || this.context?.state !== "running") return;
    switch (type) {
      case "clash":
      case "hit": {
        const pitch = type === "clash" ? 1.22 : player ? 0.72 : 1;
        this.air(3600 * pitch, 610 * pitch, 0.09, 0.19);
        [648, 1089, 1774, 2681].forEach((hz, index) =>
          this.tone(hz * pitch, hz * pitch * 0.94, 0.2 - index * 0.033, 0.13 / (index + 1)));
        if (type === "hit") this.tone(120, 48, 0.12, 0.3, 0, "triangle");
        break;
      }
      case "collect":
        this.tone(587, 604, 0.13, 0.15);
        this.tone(880, 900, 0.19, 0.12, 0.035);
        break;
      case "dash":
        this.air(510, 4200, 0.19, player ? 0.26 : 0.13);
        this.tone(180, 65, 0.19, player ? 0.14 : 0.07, 0, "triangle");
        break;
      case "warn":
        this.tone(312, 225, 0.13, 0.055, 0, "triangle");
        break;
      case "burn":
        if (player) this.tone(92, 49, 0.21, 0.22, 0, "triangle");
        break;
      case "defeat":
        this.tone(441, 191, 0.16, 0.16, 0, "triangle");
        break;
      case "start":
      case "win":
      case "loss": {
        const notes = { start: [146, 220, 293], win: [294, 392, 440, 587], loss: [196, 155, 98] };
        notes[type].forEach((hz, index) => {
          this.tone(hz, hz * 0.99, 0.32, 0.18, index * 0.087, "triangle");
          this.tone(hz * 2.83, hz * 2.8, 0.22, 0.045, index * 0.087);
        });
        break;
      }
    }
  }
}
