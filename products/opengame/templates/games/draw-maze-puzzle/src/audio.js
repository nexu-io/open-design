const ROOTS = [523.25, 587.33, 659.25, 783.99, 880];

export class LanternAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.context = null;
    this.lastTrace = 0;
    this.traceNote = 0;
  }

  unlock() {
    if (this.muted || !window.AudioContext) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.master.gain.value = .55;
        this.master.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.master.gain.setTargetAtTime(muted ? 0 : .55, this.context.currentTime, .018);
    if (!muted) this.unlock();
  }

  partial(freq, when, length, volume, waveform = 'sine', glide = 1) {
    const osc = this.context.createOscillator();
    const gain = this.context.createGain();
    osc.type = waveform;
    osc.frequency.setValueAtTime(freq, when);
    if (glide !== 1) osc.frequency.exponentialRampToValueAtTime(freq * glide, when + length);
    gain.gain.setValueAtTime(.0001, when);
    gain.gain.exponentialRampToValueAtTime(volume, when + .009);
    gain.gain.exponentialRampToValueAtTime(.0001, when + length);
    osc.connect(gain).connect(this.master);
    osc.start(when);
    osc.stop(when + length + .02);
  }

  bell(freq, now, length, volume) {
    this.partial(freq, now, length, volume);
    this.partial(freq * 2.74, now, length * .53, volume * .25);
    this.partial(freq * 4.07, now, length * .31, volume * .12);
  }

  play({ type, pair = 0, chain = 0 }) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const root = ROOTS[pair] ?? ROOTS[0];
    if (type === 'begin') {
      this.traceNote = 0;
      this.bell(root / 2, now, .16, .12);
    } else if (type === 'trace' || type === 'rewind') {
      if (now - this.lastTrace < .055) return;
      this.lastTrace = now;
      const scale = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3];
      this.traceNote = (this.traceNote + (type === 'trace' ? 1 : 4)) % scale.length;
      this.bell(root * scale[this.traceNote], now, .078, .057);
    } else if (type === 'link') {
      const lift = Math.min(chain, 4) * .045 + 1;
      [1, 4 / 3, 2].forEach((note, i) => this.bell(root * lift * note, now + i * .055, .32, .16));
    } else if (type === 'bump') {
      this.partial(178, now, .14, .16, 'triangle', .44);
      this.partial(523, now, .052, .04, 'sine', .72);
    } else if (type === 'win') {
      [1, 1.25, 1.5, 1.875, 2].forEach((note, i) => this.bell(390 * note, now + .18 + i * .095, .51, .19));
    } else if (type === 'loss') {
      [1, .83, .5].forEach((note, i) => this.bell(440 * note, now + i * .14, .36, .16));
    }
  }
}
