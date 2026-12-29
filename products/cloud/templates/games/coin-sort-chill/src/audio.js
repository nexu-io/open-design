import { sdkStorage } from './sdk.js';
import { COINS } from './config.js';

const MUTE_SLOT = 'coin-sort-chill:muted';

export class MintAudio {
  constructor() {
    this.muted = false;
    try { this.muted = sdkStorage.getItem(MUTE_SLOT) === '1'; } catch { /* Storage can be unavailable in a preview. */ }
  }

  unlock() {
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio();
      } catch {
        return;
      }
      const ctx = this.context;
      this.bus = ctx.createGain();
      this.bus.gain.value = this.muted ? 0 : .55;
      this.bus.connect(ctx.destination);
      this.grain = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .045), ctx.sampleRate);
      const samples = this.grain.getChannelData(0);
      for (let i = 0; i < samples.length; i++) {
        samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle(value = !this.muted) {
    this.muted = value;
    if (this.bus) this.bus.gain.setTargetAtTime(value ? 0 : .55, this.context.currentTime, .012);
    try { sdkStorage.setItem(MUTE_SLOT, value ? '1' : '0'); } catch { /* The session still remembers mute. */ }
  }

  partial(at, hz, gain, decay, type = 'sine', finishHz = hz) {
    const ctx = this.context;
    const tone = ctx.createOscillator();
    const envelope = ctx.createGain();
    tone.type = type;
    tone.frequency.setValueAtTime(hz, at);
    tone.frequency.exponentialRampToValueAtTime(finishHz, at + decay);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + .003);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + decay);
    tone.connect(envelope).connect(this.bus);
    tone.start(at);
    tone.stop(at + decay + .01);
  }

  tick(at, pitch, gain) {
    const ctx = this.context;
    const grain = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    grain.buffer = this.grain;
    filter.type = 'bandpass';
    filter.frequency.value = pitch * 3.9;
    filter.Q.value = .8;
    envelope.gain.value = gain;
    grain.connect(filter).connect(envelope).connect(this.bus);
    grain.start(at);
    this.partial(at, pitch * 2.18, gain * .32, .082);
    this.partial(at + .002, pitch * 4.47, gain * .14, .046);
  }

  play(event, duration = .3) {
    if (!this.context || this.muted) return;
    const at = this.context.currentTime + .009;
    const pitch = COINS[event.color]?.note ?? 520;
    if (event.type === 'pick') {
      this.tick(at, pitch * .83, .085);
    } else if (event.type === 'blocked') {
      this.partial(at, 165, .055, .085, 'triangle', 104);
    } else if (event.type === 'undo' || event.type === 'start') {
      this.tick(at, event.type === 'undo' ? 330 : 440, .1);
      this.tick(at + .055, event.type === 'undo' ? 260 : 660, .075);
    } else if (event.type === 'move') {
      for (let i = 0; i < event.count; i++) {
        this.tick(at + duration * .61 + i * .023, pitch * (1 + i * .033), .17);
      }
      if (event.merged) {
        const strike = at + duration;
        this.partial(strike, pitch * .5, .19, .24, 'triangle');
        this.partial(strike, pitch * 2.03, .135, .62);
        this.partial(strike + .036, pitch * 3.01, .07, .45);
        this.partial(strike + .095, pitch * 4.02, .055, .42);
      }
    } else if (event.type === 'win') {
      [1, 1.25, 1.5, 2].forEach((ratio, i) => this.partial(at + duration + i * .072, 523.25 * ratio, .077, .46));
    }
  }
}
