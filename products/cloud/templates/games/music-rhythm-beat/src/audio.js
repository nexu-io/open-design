import { LANES } from './config.js';

const BEAT_PATTERNS = {
  pulse:  { kick: [0, 8], snare: [4, 12], hat: [2, 6, 10, 14], bass: [0, 6, 8, 14] },
  garage: { kick: [0, 6, 10], snare: [4, 12], hat: [2, 6, 10, 14, 15], bass: [0, 3, 6, 10, 14] },
  club:   { kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14], bass: [2, 6, 10, 14] },
  breaks: { kick: [0, 3, 10, 14], snare: [4, 12], hat: [2, 5, 6, 8, 11, 14, 15], bass: [0, 3, 7, 10, 14] },
  drive:  { kick: [0, 4, 8, 12], snare: [4, 12], hat: [1, 2, 6, 7, 9, 10, 14, 15], bass: [2, 3, 6, 7, 10, 11, 14, 15] },
};
const HARMONY = [0, -4, 3, -2];
const ARPEGGIO = [0, 7, 12, 15, 7, 12, 19, 12];
const hz = midi => 440 * 2 ** ((midi - 69) / 12);

export class NeonSynth {
  unlock() {
    try {
      if (!this.ctx) {
        const Audio = window.AudioContext ?? window.webkitAudioContext;
        if (!Audio) return;
        this.ctx = new Audio();
        this.master = this.ctx.createDynamicsCompressor();
        this.master.threshold.value = -16;
        this.master.ratio.value = 4;
        this.master.connect(this.ctx.destination);
        this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate / 4, this.ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch {
      // Audio may be unavailable inside a sandboxed preview.
    }
  }

  stop() {
    if (!this.bus) return;
    const bus = this.bus;
    this.bus = null;
    bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.012);
    setTimeout(() => bus.disconnect(), 85);
  }

  schedule(elapsed, stage, chart) {
    if (this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime;
    const division = chart.beat / 4;
    if (!this.bus) {
      this.bus = this.ctx.createGain();
      this.bus.gain.value = 0.64;
      this.bus.connect(this.master);
      this.nextStep = Math.max(0, Math.ceil((elapsed - 0.035) / division));
    }
    const firstStep = Math.round(chart.firstBeat / division);
    const pattern = BEAT_PATTERNS[stage.groove];
    const lastStep = Math.round(chart.musicEnd / division);
    this.nextStep = Math.max(this.nextStep, Math.ceil((elapsed - 0.045) / division));
    while (this.nextStep < lastStep && this.nextStep * division < elapsed + 0.14) {
      const step = this.nextStep++;
      const at = now + Math.max(0.006, step * division - elapsed);
      if (step < firstStep) {
        if (step % 4 === 0) this.voice('triangle', step ? 820 : 570, at, 0.095, 0.13);
        continue;
      }
      const musicStep = step - firstStep;
      const slot = musicStep % 16;
      const bar = Math.floor(musicStep / 16);
      const root = stage.root + HARMONY[bar % HARMONY.length];
      if (pattern.kick.includes(slot)) this.voice('sine', 146, at, 0.23, 0.64, 43);
      if (pattern.snare.includes(slot)) {
        this.hiss(at, 0.17, 1450, 0.21, 'bandpass');
        this.voice('triangle', 184, at, 0.075, 0.22, 103);
      }
      if (pattern.hat.includes(slot)) this.hiss(at, slot === 14 ? 0.15 : 0.06, 6800, slot % 2 ? 0.085 : 0.16);
      if (pattern.bass.includes(slot)) {
        const bass = hz(root + (slot >= 14 ? 7 : slot === 10 ? 12 : 0));
        this.voice('sawtooth', bass, at, division * 1.8, 0.16, bass, 560);
        this.voice('sine', bass / 2, at, division * 1.7, 0.26);
      }
      if (slot % 2 === 0) {
        const pitch = hz(root + 24 + ARPEGGIO[(slot / 2 + (bar % 2) * 2) % 8]);
        this.voice('triangle', pitch, at, division * 2.6, slot % 4 ? 0.082 : 0.14);
        this.voice('sine', pitch, at + division * 3, division * 1.7, 0.035);
      }
      if (slot === 0) {
        for (const interval of [0, 3, 7]) {
          this.voice('triangle', hz(root + 12 + interval), at + division * 0.5, chart.beat * 3.7, 0.045);
        }
      }
    }
  }

  voice(shape, pitch, at, length, volume, endPitch = pitch, cutoff = 0) {
    const osc = this.ctx.createOscillator();
    osc.type = shape;
    osc.frequency.setValueAtTime(pitch, at);
    if (pitch !== endPitch) osc.frequency.exponentialRampToValueAtTime(endPitch, at + length * 0.63);
    let source = osc;
    if (cutoff) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(cutoff, at);
      filter.frequency.exponentialRampToValueAtTime(145, at + length);
      osc.connect(filter);
      source = filter;
    }
    this.envelope(source, at, length, volume);
    osc.start(at);
    osc.stop(at + length + 0.01);
  }

  hiss(at, length, frequency, volume, type = 'highpass') {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    noise.connect(filter);
    this.envelope(filter, at, length, volume);
    noise.start(at, Math.random() * 0.045);
    noise.stop(at + length + 0.01);
  }

  envelope(source, at, length, volume) {
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.linearRampToValueAtTime(volume, at + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    source.connect(gain).connect(this.bus);
  }

  hit(type, lane, stage, chart, elapsed) {
    if (!this.bus || type === 'Tap' || type === 'Miss') return;
    const at = this.ctx.currentTime + 0.005;
    const bar = Math.max(0, Math.floor((elapsed - chart.firstBeat) / (chart.beat * 4)));
    const root = stage.root + HARMONY[bar % HARMONY.length];
    const pitch = hz(root + 24 + LANES[lane].pitch);
    this.voice('triangle', pitch, at, 0.09, 0.14);
    if (type === 'Perfect') this.voice('sine', pitch * 2, at + 0.016, 0.13, 0.07);
  }
}
