import { sdkStorage } from './sdk.js';
// A short tuned bubble pluck climbs with each link, then opens into a fizzy burst.
export class JellyAudio {
  constructor() {
    this.muted = false;
    try { this.muted = sdkStorage.getItem('ball-match-muted') === 'yes'; }
    catch { /* The game also runs with blocked storage. */ }
  }

  unlock() {
    if (this.muted) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try { this.context = new Audio(); }
      catch { return; }
      this.level = this.context.createGain();
      this.level.gain.value = 0.23;
      this.level.connect(this.context.destination);
      const frames = Math.ceil(this.context.sampleRate * 0.36);
      this.fizz = this.context.createBuffer(1, frames, this.context.sampleRate);
      const sample = this.fizz.getChannelData(0);
      let last = 0;
      for (let index = 0; index < frames; index++) {
        last = last * 0.25 + (Math.random() * 2 - 1) * 0.75;
        sample[index] = last * (index % 361 < 57 ? 1 : 0.34);
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    try { sdkStorage.setItem('ball-match-muted', this.muted ? 'yes' : 'no'); }
    catch { /* Mute still applies to this session. */ }
    if (this.context) this.level.gain.setTargetAtTime(this.muted ? 0 : 0.23, this.context.currentTime, 0.012);
    if (!this.muted) this.unlock();
    return this.muted;
  }

  get active() { return !this.muted && this.context?.state === 'running'; }

  pluck(from, to, duration, delay = 0, amount = 0.42, wave = 'sine') {
    if (!this.active) return;
    const time = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + duration * 0.6);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(amount, time + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    oscillator.connect(envelope).connect(this.level);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  link(length) {
    const scale = [0, 3, 7, 10, 12, 15, 19, 22, 24];
    const pitch = 350 * 2 ** (scale[Math.min(length - 1, scale.length - 1)] / 12);
    this.pluck(pitch * 0.72, pitch, 0.11);
    this.pluck(pitch * 2, pitch * 1.86, 0.052, 0, 0.085);
  }

  pop(length, blasts) {
    const big = blasts > 0;
    this.pluck(big ? 126 : 235, big ? 43 : 89, big ? 0.34 : 0.17, 0, 0.63, 'triangle');
    this.pluck(1200, 340, 0.11, 0.01, 0.17);
    if (!this.active) return;
    const time = this.context.currentTime;
    const noise = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    const duration = big ? 0.36 : Math.min(0.26, 0.11 + length * 0.015);
    noise.buffer = this.fizz;
    filter.type = 'bandpass';
    filter.Q.value = big ? 0.8 : 1.6;
    filter.frequency.setValueAtTime(big ? 2300 : 4400, time);
    filter.frequency.exponentialRampToValueAtTime(big ? 280 : 980, time + duration);
    envelope.gain.setValueAtTime(big ? 1.05 : 0.6, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    noise.connect(filter).connect(envelope).connect(this.level);
    noise.start(time);
    noise.stop(time + duration);
    if (length >= 6) this.chime([523, 659, 784, 1047], 0.045, 0.08);
  }

  chime(notes, spacing, delay = 0) {
    notes.forEach((note, index) => this.pluck(note * 0.97, note, 0.23, delay + index * spacing, 0.28, 'triangle'));
  }
}
