import { sdkStorage } from './sdk.js';
// The tray sounds like struck maple. Each match adds a bright kitchen-bell chord.
export class FarmAudio {
  constructor() {
    this.context = null;
    this.muted = false;
    try { this.muted = sdkStorage.getItem('catch-goose.muted') === 'true'; } catch {}
  }

  unlock() {
    if (this.muted) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.mix = this.context.createDynamicsCompressor();
      this.mix.threshold.value = -16;
      this.mix.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    try { sdkStorage.setItem('catch-goose.muted', String(this.muted)); } catch {}
    if (this.context) this.mix.disconnect();
    if (!this.muted && this.context) this.mix.connect(this.context.destination);
    if (!this.muted) this.unlock();
    return this.muted;
  }

  note(time, frequency, end, duration, volume, wave = 'sine', destination = this.mix) {
    const tone = this.context.createOscillator();
    const gain = this.context.createGain();
    tone.type = wave;
    tone.frequency.setValueAtTime(frequency, time);
    tone.frequency.exponentialRampToValueAtTime(end, time + duration);
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    tone.connect(gain).connect(destination);
    tone.start(time);
    tone.stop(time + duration + .01);
  }

  wood(time, fundamental = 262) {
    this.note(time, fundamental * 1.25, fundamental, .14, .17, 'triangle');
    this.note(time, fundamental * 2.71, fundamental * 2.53, .054, .085);
    this.note(time, fundamental * 4.6, fundamental * 3.9, .024, .035);
  }

  chime(time, pitch, volume = .11) {
    this.note(time, pitch, pitch * .999, .37, volume);
    this.note(time, pitch * 2.01, pitch * 2, .24, volume * .36);
    this.note(time, pitch * 3.54, pitch * 3.49, .15, volume * .22);
  }

  honk(time, pitch) {
    const resonance = this.context.createBiquadFilter();
    resonance.type = 'bandpass';
    resonance.frequency.value = 1030;
    resonance.Q.value = 1.4;
    resonance.connect(this.mix);
    this.note(time, pitch, pitch * .76, .29, .21, 'sawtooth', resonance);
    this.note(time + .03, pitch * 1.51, pitch * 1.09, .24, .05, 'triangle', resonance);
  }

  play(kind, index = 0) {
    if (!this.context || this.muted || this.context.state !== 'running') return;
    const time = this.context.currentTime + .01;
    switch (kind) {
      case 'pick': this.wood(time, 295 + index * 21); break;
      case 'land': this.wood(time, 181 + index * 11); break;
      case 'undo': this.note(time, 205, 480, .25, .09, 'triangle'); break;
      case 'shuffle':
        for (let i = 0; i < 5; i++) this.wood(time + i * .046, 204 + i * 37);
        break;
      case 'start':
      case 'magnet':
      case 'match': {
        const root = kind === 'magnet' ? 415.3 : kind === 'start' ? 392 : 523.25 * 2 ** (Math.min(index, 4) / 12);
        [1, 1.25, 1.5, 2].forEach((ratio, i) => this.chime(time + i * .054, root * ratio));
        break;
      }
      case 'clear':
      case 'goose':
        [392, 493.88, 587.33, 783.99, 987.77].forEach((pitch, i) => this.chime(time + i * .10, pitch));
        if (kind === 'goose') {
          this.honk(time + .62, 255);
          this.honk(time + .94, 280);
        }
        break;
      case 'full':
        this.wood(time, 174);
        this.wood(time + .135, 132);
        this.note(time + .14, 132, 83, .30, .10, 'triangle');
        break;
    }
  }
}
