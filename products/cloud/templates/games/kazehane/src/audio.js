const MOTIFS = {
  start: [[52, 0, 0.52], [59, 0.1, 0.48], [64, 0.24, 0.78]],
  wing: [[72, 0, 0.24], [81, 0.07, 0.37]],
  jump: [[66, 0, 0.17]],
  seal: [[76, 0, 0.3], [83, 0.07, 0.54]],
  tram: [[69, 0, 0.55], [69, 0.24, 0.68]],
  rift: [[62, 0, 0.32], [73, 0.06, 0.43], [79, 0.15, 0.5]],
  shatter: [[47, 0, 0.32], [54, 0.05, 0.28]],
  rewind: [[83, 0, 0.25], [78, 0.06, 0.25], [71, 0.12, 0.33], [64, 0.2, 0.58]],
  win: [[62, 0, 0.56], [69, 0.13, 0.54], [74, 0.24, 0.74], [76, 0.38, 0.69], [81, 0.52, 0.88]],
  loss: [[64, 0, 0.45], [59, 0.19, 0.48], [52, 0.36, 0.7]],
};
const FREQ = note => 440 * 2 ** ((note - 69) / 12);

export class BayAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      const context = new Audio();
      this.context = context;
      const out = context.createGain();
      out.gain.value = this.muted ? 0 : 0.64;
      out.connect(context.destination);
      this.out = out;
      this.buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const samples = this.buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
      const swell = context.createBufferSource();
      const band = context.createBiquadFilter();
      const gain = context.createGain();
      band.type = "lowpass";
      band.frequency.value = 450;
      gain.gain.value = 0.001;
      swell.buffer = this.buffer;
      swell.loop = true;
      swell.connect(band).connect(gain).connect(out);
      swell.start();
      this.swell = { gain, band };
    }
    if (this.context.state === "suspended") this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.out) this.out.gain.setTargetAtTime(this.muted ? 0 : 0.64, this.context.currentTime, 0.045);
    return this.muted;
  }

  air(time, flying, rewinding, active) {
    if (!this.swell || this.context.state !== "running") return;
    const at = this.context.currentTime;
    if (at - (this.lastAir || 0) < 0.09) return;
    this.lastAir = at;
    const foam = 0.5 + 0.5 * Math.sin(time * 1.6);
    this.swell.gain.gain.setTargetAtTime(active ? (flying ? 0.085 : 0.03) + foam * 0.025 : 0.005, at, 0.13);
    this.swell.band.frequency.setTargetAtTime(rewinding ? 900 : flying ? 1200 : 390 + foam * 340, at, 0.11);
  }

  // Inharmonic overtones give seals and the tram bell distinct metallic attacks.
  chime(note, at, length, strength, metal) {
    const context = this.context;
    for (const [ratio, amplitude, decay] of [[1, 1, 1], [metal ? 2.74 : 2, 0.24, 0.58], [metal ? 4.12 : 3, 0.11, 0.36]]) {
      const voice = context.createOscillator();
      const volume = context.createGain();
      const end = at + length * decay;
      voice.frequency.value = FREQ(note) * ratio;
      volume.gain.setValueAtTime(0.0001, at);
      volume.gain.exponentialRampToValueAtTime(strength * amplitude, at + 0.012);
      volume.gain.exponentialRampToValueAtTime(0.0001, end);
      voice.connect(volume).connect(this.out);
      voice.start(at);
      voice.stop(end + 0.02);
    }
  }

  wash(at, kind) {
    const context = this.context;
    const surf = kind === "splash";
    const duration = surf ? 0.62 : 0.31;
    const noise = context.createBufferSource();
    const band = context.createBiquadFilter();
    const volume = context.createGain();
    noise.buffer = this.buffer;
    band.type = "bandpass";
    band.Q.value = surf ? 0.6 : 1.2;
    band.frequency.setValueAtTime(surf ? 2550 : 430, at);
    band.frequency.exponentialRampToValueAtTime(surf ? 360 : 2400, at + duration);
    volume.gain.setValueAtTime(surf ? 0.24 : 0.09, at);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    noise.connect(band).connect(volume).connect(this.out);
    noise.start(at);
    noise.stop(at + duration);
  }

  play(event, combo) {
    if (!this.context || this.context.state !== "running" || this.muted) return;
    const at = this.context.currentTime + 0.014;
    const { type } = event;
    if (["splash", "shatter", "wing", "rewind"].includes(type)) this.wash(at, type);
    const motif = MOTIFS[type] || [];
    for (const [note, delay, length] of motif) {
      const transpose = type === "seal" ? Math.min(7, 2 * Math.max(0, combo - 1)) : 0;
      const metal = ["seal", "tram", "rift", "win"].includes(type);
      this.chime(note + transpose, at + delay, length, type === "jump" ? 0.047 : 0.095, metal);
    }
  }
}
