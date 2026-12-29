export class TempleAudio {
  enabled = true;

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.out = this.context.createGain();
      this.out.gain.value = 0.34;
      this.out.connect(this.context.destination);
      this.grit = this.context.createBuffer(1, this.context.sampleRate * 0.16, this.context.sampleRate);
      const samples = this.grit.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === "suspended") this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.out) this.out.gain.value = this.enabled ? 0.34 : 0;
    return this.enabled;
  }

  strike(time, from, to, duration, volume, wave = "sine") {
    const voice = this.context.createOscillator();
    const envelope = this.context.createGain();
    voice.type = wave;
    voice.frequency.setValueAtTime(from, time);
    voice.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    voice.connect(envelope).connect(this.out);
    voice.start(time);
    voice.stop(time + duration);
  }

  dust(time, band, volume) {
    const grit = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    grit.buffer = this.grit;
    filter.type = "bandpass";
    filter.frequency.value = band;
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
    grit.connect(filter).connect(envelope).connect(this.out);
    grit.start(time);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== "running") return;
    const now = this.context.currentTime;
    switch (event.type) {
      case "fire":
        this.strike(now, 177, 60, 0.11, 0.47);
        this.dust(now, 530, 0.25);
        break;
      case "insert":
        this.strike(now, 990, 528, 0.065, 0.25, "triangle");
        break;
      case "swap":
        this.strike(now, 451, 686, 0.09, 0.18, "triangle");
        break;
      case "match": {
        const root = [261.6, 293.7, 349.2, 392, 440][event.color] * (1 + (Math.min(event.depth, 5) - 1) * 0.18);
        this.dust(now, 2900, 0.37);
        [1, 1.5, 2].forEach((ratio, i) => this.strike(now + i * 0.027, root * ratio, root * ratio * 0.99, 0.31, 0.16, "triangle"));
        break;
      }
      case "win":
        [261.6, 349.2, 392, 523.3, 698.5].forEach((note, i) =>
          this.strike(now + i * 0.12, note, note * 0.998, 0.54, 0.23, "triangle"));
        break;
      case "loss":
        this.strike(now, 160, 36, 0.65, 0.62);
        this.strike(now + 0.08, 116, 45, 0.42, 0.25, "triangle");
        this.dust(now, 250, 0.48);
        break;
    }
  }
}
