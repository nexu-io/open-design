// Short resonant modes give the ceramic a different voice from glass and spun sugar.
const notes = [523.25, 659.25, 783.99, 880, 1046.5];

export class BowlAudio {
  constructor() {
    this.muted = false;
    this.lastClink = -1;
  }

  unlock() {
    if (this.muted) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio();
        this.master = this.context.createGain();
        this.master.gain.value = 0.26;
        this.master.connect(this.context.destination);
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.context && !this.muted) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.26, this.context.currentTime, 0.012);
    return this.muted;
  }

  voice(at, frequency, peak, duration, type = 'sine', endFrequency = frequency) {
    const ctx = this.context;
    const source = ctx.createOscillator();
    const env = ctx.createGain();
    source.type = type;
    source.frequency.setValueAtTime(frequency, at);
    source.frequency.exponentialRampToValueAtTime(endFrequency, at + duration);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(peak, at + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(env);
    env.connect(this.master);
    source.start(at);
    source.stop(at + duration + 0.015);
    source.onended = () => { source.disconnect(); env.disconnect(); };
  }

  ceramic(at, root, strength) {
    this.voice(at, root, strength, 0.24);
    this.voice(at, root * 2.73, strength * 0.26, 0.12);
    this.voice(at, root * 5.18, strength * 0.11, 0.052);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running' || !this.master) return;
    const at = this.context.currentTime;
    switch (event.type) {
      case 'drop':
        this.voice(at, 372, 0.13, 0.17, 'triangle', 162);
        this.voice(at + 0.008, 730, 0.07, 0.07, 'sine', 278);
        break;
      case 'clink': {
        if (at - this.lastClink < 0.07) return;
        this.lastClink = at;
        const root = { amber: 720, mint: 768, pink: 525, grape: 612, lemon: 668, blue: 568, plum: 430, lime: 840 }[event.kind];
        this.ceramic(at, root, Math.min(0.43, event.strength / 1050));
        break;
      }
      case 'catch': {
        const note = notes[Math.max(0, event.combo - 1)];
        this.voice(at, note, 0.20, 0.22, 'triangle');
        this.voice(at + 0.085, note * 1.5, 0.14, 0.24);
        break;
      }
      case 'hold':
        [440, 554.37, 659.25].forEach((note, i) => this.ceramic(at + i * 0.068, note, 0.13));
        break;
      case 'clock':
        this.voice(at, event.holding ? 698.46 : 392, 0.12, 0.10, 'triangle');
        break;
      case 'spill':
        this.ceramic(at, 292, 0.25);
        this.ceramic(at + 0.035, 232, 0.21);
        break;
      case 'loss':
        this.voice(at + 0.13, 245, 0.22, 0.48, 'triangle', 119);
        break;
      case 'win':
        [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((note, i) => {
          this.ceramic(at + i * 0.09, note, 0.23 - i * 0.022);
        });
        break;
      default:
        break;
    }
  }
}
