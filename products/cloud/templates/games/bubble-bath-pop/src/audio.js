'use strict';

import { sdkStorage } from './sdk.js';
class BubbleAudio {
  constructor() {
    this.muted = false;
    try {
      this.muted = sdkStorage.getItem('bubble-bath-sound') === 'off';
    } catch { /* Storage may be unavailable in a sandboxed preview. */ }
  }

  unlock() {
    if (this.muted) return;
    try {
      const AudioEngine = window.AudioContext || window.webkitAudioContext;
      if (!AudioEngine) return;
      if (!this.ctx) {
        this.ctx = new AudioEngine();
        this.bus = this.ctx.createGain();
        this.bus.gain.value = .52;
        this.bus.connect(this.ctx.destination);
        this.fizz = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * .11), this.ctx.sampleRate);
        const samples = this.fizz.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch { /* Keep play available when audio hardware is unavailable. */ }
  }

  toggle() {
    this.muted = !this.muted;
    if (this.muted && this.bus) this.bus.gain.value = 0;
    if (!this.muted) {
      this.unlock();
      if (this.bus) this.bus.gain.value = .52;
    }
    try {
      sdkStorage.setItem('bubble-bath-sound', this.muted ? 'off' : 'on');
    } catch { /* Muting still applies to this session. */ }
  }

  tone(at, from, to, duration, volume, type = 'sine') {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration);
    gain.gain.setValueAtTime(.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .008);
    gain.gain.exponentialRampToValueAtTime(.001, at + duration);
    osc.connect(gain).connect(this.bus);
    osc.start(at);
    osc.stop(at + duration);
  }

  popFizz(at) {
    const fizz = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    fizz.buffer = this.fizz;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(4200, at);
    filter.frequency.exponentialRampToValueAtTime(1050, at + .08);
    gain.gain.setValueAtTime(.16, at);
    gain.gain.exponentialRampToValueAtTime(.001, at + .1);
    fizz.connect(filter).connect(gain).connect(this.bus);
    fizz.start(at);
  }

  play(event) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const at = this.ctx.currentTime + .012;
    if (event.type === 'shoot') {
      this.tone(at, 200, 790, .105, .13, 'triangle');
      this.tone(at + .032, 720, 500, .085, .045);
    } else if (event.type === 'pop') {
      const base = 320 * Math.pow(2, Math.min(event.combo - 1, 7) / 12);
      this.popFizz(at);
      this.tone(at, base * 1.8, base * .55, .09, .28);
      [1, 1.25, 1.5, 2].slice(0, Math.min(4, event.group.dots.length)).forEach((ratio, i) => {
        this.tone(at + .045 + i * .028, base * 2 * ratio, base * 1.96 * ratio, .19, .09);
      });
    } else if (event.type === 'miss') {
      this.tone(at, 240, 102, .13, .13);
    } else if (event.type === 'swap') {
      this.tone(at, 480, 630, .068, .08);
      this.tone(at + .05, 650, 900, .08, .055);
    } else if (event.type === 'win' || event.type === 'loss') {
      const notes = event.type === 'win' ? [523, 659, 784, 1047] : [440, 370, 294];
      notes.forEach((note, i) => this.tone(at + .12 + i * .095, note, note * .97, .33, .14, 'triangle'));
    }
  }
}
