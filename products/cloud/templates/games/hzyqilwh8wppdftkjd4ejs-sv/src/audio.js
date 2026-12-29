export class SkyAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.bus = this.context.createGain();
        this.bus.gain.value = .23;
        this.bus.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The flight remains playable on devices that block audio.
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (this.bus) this.bus.gain.setTargetAtTime(enabled ? .23 : 0, this.context.currentTime, .02);
  }

  chirp(type, from, to, duration, volume, offset = 0) {
    const ctx = this.context;
    const time = ctx.currentTime + offset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + duration);
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + Math.min(.025, duration / 4));
    gain.gain.exponentialRampToValueAtTime(.001, time + duration);
    osc.connect(gain);
    gain.connect(this.bus);
    osc.start(time);
    osc.stop(time + duration + .005);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    switch (event.type) {
      case 'flap':
        this.chirp('sine', 465, 820, .083, .24);
        this.chirp('triangle', 250, 365, .055, .10);
        break;
      case 'score': {
        const pitch = 520 * 2 ** ((event.combo - 1) % 5 / 12);
        this.chirp('triangle', pitch, pitch * 1.007, .16, .25);
        this.chirp('sine', pitch * 1.5, pitch * 1.51, .12, .24, .045);
        break;
      }
      case 'loot': {
        const tones = event.id === 'star' ? [880, 1320] : [587, 880, 1174];
        tones.forEach((pitch, i) => this.chirp('sine', pitch, pitch * 1.01, .19, .24, i * .047));
        break;
      }
      case 'shield':
        this.chirp('triangle', 260, 110, .22, .38);
        this.chirp('sine', 980, 590, .23, .25);
        break;
      case 'loss':
        this.chirp('triangle', 250, 48, .32, .36);
        this.chirp('sine', 141, 48, .41, .39);
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((pitch, i) => this.chirp('triangle', pitch, pitch * 1.005, .28, .24, i * .085));
        break;
    }
  }
}
