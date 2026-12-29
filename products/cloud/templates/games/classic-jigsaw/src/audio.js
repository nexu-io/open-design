import { sdkStorage } from './sdk.js';
const STORAGE_SLOT = 'classic-jigsaw.sound';

export class TableAudio {
  constructor() {
    this.enabled = true;
    try { this.enabled = sdkStorage.getItem(STORAGE_SLOT) !== 'off'; } catch {}
  }

  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.gain.value = .28;
        this.output.connect(this.context.destination);
        const length = Math.round(this.context.sampleRate * .052);
        this.felt = this.context.createBuffer(1, length, this.context.sampleRate);
        const data = this.felt.getChannelData(0);
        let last = 0;
        for (let i = 0; i < length; i++) {
          last = last * .72 + (Math.random() * 2 - 1) * .28;
          data[i] = last * Math.exp(-i / (length * .16));
        }
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {}
  }

  toggle() {
    this.enabled = !this.enabled;
    try { sdkStorage.setItem(STORAGE_SLOT, this.enabled ? 'on' : 'off'); } catch {}
    if (this.enabled) this.unlock();
    if (this.output) this.output.gain.value = this.enabled ? .28 : 0;
    return this.enabled;
  }

  // A short scrape on the felt and a pitched, hollow wooden tap.
  knock(now, pitch, volume) {
    const ctx = this.context;
    const texture = ctx.createBufferSource();
    texture.buffer = this.felt;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = pitch * 3.1;
    filter.Q.value = .8;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    texture.connect(filter);
    filter.connect(gain);
    gain.connect(this.output);
    texture.start(now);
    this.tone(now, pitch, .068, volume * .41, 2.8);
  }

  tone(now, pitch, duration, strength, overtone = 2.01) {
    const ctx = this.context;
    for (const [frequency, intensity] of [[pitch, strength], [pitch * overtone, strength * .27]]) {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.0001, now);
      gain.gain.exponentialRampToValueAtTime(intensity, now + .009);
      gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
      oscillator.connect(gain);
      gain.connect(this.output);
      oscillator.start(now);
      oscillator.stop(now + duration + .01);
    }
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (event.type === 'pick') this.knock(now, 212, .20);
    if (event.type === 'miss') this.knock(now, 142, .17);
    if (event.type === 'page') this.knock(now, 295, .12);
    if (event.type === 'snap') {
      this.knock(now, 374, .58);
      const scale = [440, 493.88, 587.33, 659.25, 739.99, 880];
      const pitch = scale[Math.min(scale.length - 1, event.combo - 1)];
      this.tone(now + .018, pitch, .23, .22);
      if (event.neighbors) this.tone(now + .07, pitch * 1.5, .29, .11);
    }
    if (event.type === 'win') {
      [440, 554.37, 659.25, 880, 1108.73].forEach((pitch, index) => {
        this.tone(now + .11 + index * .108, pitch, .43 + index * .07, .16);
      });
    }
  }
}
