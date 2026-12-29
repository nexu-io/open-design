// Short ceramic clicks and pitched glass notes follow the tile and the combo.
const PENTATONIC = [0, 2, 4, 7, 9];
const frequency = (steps) => 440 * 2 ** (steps / 12);

export class PuzzleAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      try {
        this.context = new Audio();
        const output = this.context.createDynamicsCompressor();
        output.threshold.value = -18;
        output.ratio.value = 4;
        this.master = this.context.createGain();
        this.master.gain.value = 0.48;
        this.master.connect(output).connect(this.context.destination);

        const length = Math.ceil(this.context.sampleRate * 0.065);
        this.texture = this.context.createBuffer(1, length, this.context.sampleRate);
        const samples = this.texture.getChannelData(0);
        for (let i = 0; i < length; i += 1) samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state === "suspended" || this.context.state === "interrupted") {
      this.context.resume().catch(() => {});
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.48, this.context.currentTime, 0.016);
    }
  }

  tone(at, pitch, length, volume, wave = "sine", endPitch = pitch) {
    const oscillator = this.context.createOscillator();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(pitch, at);
    oscillator.frequency.exponentialRampToValueAtTime(endPitch, at + length);
    const envelope = this.context.createGain();
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(at);
    oscillator.stop(at + length + 0.01);
  }

  click(at, center, volume) {
    const source = this.context.createBufferSource();
    source.buffer = this.texture;
    const filter = this.context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = center;
    filter.Q.value = 2.8;
    const gain = this.context.createGain();
    gain.gain.value = volume;
    source.connect(filter).connect(gain).connect(this.master);
    source.start(at);
  }

  play(event, direction = 0, victory = false) {
    if (this.muted || !this.context || this.context.state === "closed") return;
    const now = this.context.currentTime + 0.008;
    if (event.type === "clear") {
      const steps = PENTATONIC[(event.combo - 1 + direction) % PENTATONIC.length] - 5;
      const note = frequency(steps);
      this.click(now, 1550 + direction * 240, 0.26);
      this.tone(now, note * 1.13, 0.19, 0.25, "sine", note);
      this.tone(now + 0.027, note * 2.01, 0.14, 0.055, "triangle");
      if (victory) {
        [0, 4, 7, 12].forEach((step, i) => {
          this.tone(now + 0.15 + i * 0.075, frequency(step - 5), 0.42, 0.12);
        });
      }
    } else if (event.type === "blocked") {
      this.click(now, 660, 0.32);
      this.tone(now, 144, 0.11, 0.15, "triangle", 81);
    } else if (event.type === "hint") {
      this.tone(now, 587.33, 0.16, 0.08);
      this.tone(now + 0.075, 783.99, 0.19, 0.07);
    } else if (["start", "restart", "next_level"].includes(event.type)) {
      this.tone(now, 293.66, 0.17, 0.16, "sine", 349.23);
      this.tone(now + 0.09, 440, 0.24, 0.095);
    }
  }
}
