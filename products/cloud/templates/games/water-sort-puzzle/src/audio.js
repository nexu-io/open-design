import { PALETTE } from './config.js';

export class LabAudio {
  enabled = true;

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        const context = new Audio();
        this.context = context;
        this.master = context.createGain();
        this.master.gain.value = .47;
        this.master.connect(context.destination);
        this.noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (!this.context) return;
    this.master.gain.setTargetAtTime(enabled ? .47 : .0001, this.context.currentTime, .02);
    if (enabled) this.unlock();
  }

  drop(pitch, end, at, length, volume, shape = 'sine') {
    const ctx = this.context;
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(pitch, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + length);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    osc.connect(gain).connect(this.master);
    osc.start(at);
    osc.stop(at + length);
  }

  stream(at, duration, hue) {
    const ctx = this.context;
    const water = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    water.buffer = this.noise;
    water.loop = true;
    filter.type = 'bandpass';
    filter.Q.value = 1.15;
    filter.frequency.setValueAtTime(620 + hue * 70, at);
    filter.frequency.exponentialRampToValueAtTime(260 + hue * 37, at + duration);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.linearRampToValueAtTime(.13, at + .09);
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration + .06);
    water.connect(filter).connect(gain).connect(this.master);
    water.start(at);
    water.stop(at + duration + .07);
    for (let i = 0; i < 5; i++) {
      const pitch = 170 + hue * 21 + i % 2 * 54;
      this.drop(pitch, pitch * 1.56, at + i * duration / 5, .1, .048 - i * .004);
    }
  }

  play({ type, hue = 0, duration, completed, combo }) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const at = this.context.currentTime + .006;
    const root = PALETTE[hue].tone;
    if (type === 'select') {
      this.drop(root * 2.01, root * 1.98, at, .19, .115);
      this.drop(root * 3.02, root * 3, at, .13, .042);
    } else if (type === 'pour') {
      this.stream(at, duration, hue);
    } else if (type === 'land') {
      this.drop(190, 310, at, .14, .09);
      if (completed) {
        const notes = combo > 1 ? [1, 1.25, 1.5, 2] : [1, 1.5, 2];
        notes.forEach((ratio, i) => this.drop(root * ratio, root * ratio * .995, at + i * .05, .38, .095));
      }
    } else if (type === 'win') {
      [1, 1.25, 1.5, 2, 2.5].forEach((ratio, i) =>
        this.drop(440 * ratio, 439 * ratio, at + .12 + i * .093, .56, .11));
    } else if (type === 'reject') {
      this.drop(235, 150, at, .12, .055, 'triangle');
    } else if (type === 'undo' || type === 'extra') {
      this.drop(type === 'undo' ? 440 : 320, type === 'undo' ? 260 : 655, at, .2, .086);
    }
  }
}
