import { sdkStorage } from './sdk.js';
// A pentatonic sugar-glass instrument with pitched and inharmonic partials.
const NOTES = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760];
const STORAGE_SLOT = 'magic-candy-sound';

export class CandyAudio {
  constructor() {
    this.enabled = true;
    try { this.enabled = sdkStorage.getItem(STORAGE_SLOT) !== 'off'; } catch {}
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      this.context = new Audio();
      this.output = this.context.createGain();
      this.output.gain.value = .47;
      this.output.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.output) this.output.gain.setTargetAtTime(this.enabled ? .47 : 0, this.context.currentTime, .018);
    try { sdkStorage.setItem(STORAGE_SLOT, this.enabled ? 'on' : 'off'); } catch {}
  }

  voice(at, hz, length, volume, type = 'sine', drift = 1) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(hz, at);
    oscillator.frequency.exponentialRampToValueAtTime(hz * drift, at + length);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    oscillator.connect(envelope);
    envelope.connect(this.output);
    oscillator.start(at);
    oscillator.stop(at + length + .015);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  bell(at, hz, strength = .19) {
    this.voice(at, hz, .28, strength, 'sine', .997);
    this.voice(at, hz * 2.02, .14, strength * .24);
    this.voice(at, hz * 3.48, .085, strength * .09);
  }

  play({ type, pair = 0, length = 1, combo = 0 }) {
    if (!this.enabled || !this.context || this.context.state === 'closed') return;
    const now = this.context.currentTime;
    const note = NOTES[pair];
    switch (type) {
      case 'pick':
        this.voice(now, note * .74, .065, .13, 'sine', 1.32);
        break;
      case 'step':
        if (now - (this.lastStep ?? -1) < .048) break;
        this.lastStep = now;
        this.voice(now, note * (.49 + Math.min(length, 12) * .023), .055, .065, 'triangle', 1.12);
        break;
      case 'link':
        this.bell(now, note, .14);
        this.bell(now + .065, note * (combo > 1 ? 2 : 1.5), .12);
        break;
      case 'start':
        [0, 2, 4].forEach((index, i) => this.bell(now + i * .065, NOTES[index], .11));
        break;
      case 'win':
        [0, 2, 3, 5, 7].forEach((index, i) => this.bell(now + .1 + i * .088, NOTES[index], .17));
        this.voice(now + .43, 261.63, .53, .13, 'triangle');
        break;
      case 'loss':
        this.voice(now, 392, .29, .12, 'triangle', .83);
        this.voice(now + .15, 293.66, .4, .12, 'sine', .89);
        break;
    }
  }
}
