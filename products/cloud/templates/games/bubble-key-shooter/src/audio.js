export class BubbleAudio {
  constructor() {
    this.enabled = false;
    this.context = null;
  }

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.bus = this.context.createGain();
      this.bus.gain.value = .46;
      this.bus.connect(this.context.destination);
    }
    this.bus.gain.setTargetAtTime(.46, this.context.currentTime, .015);
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    else if (this.context) this.bus.gain.setTargetAtTime(0, this.context.currentTime, .015);
  }

  tone({ from, to, length, volume, wave = 'sine', delay = 0 }) {
    const ctx = this.context;
    const start = ctx.currentTime + delay;
    const end = start + length;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = wave;
    voice.frequency.setValueAtTime(from, start);
    voice.frequency.exponentialRampToValueAtTime(to, end);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .008);
    envelope.gain.exponentialRampToValueAtTime(.001, end);
    voice.connect(envelope).connect(this.bus);
    voice.start(start);
    voice.stop(end + .01);
    voice.onended = () => { voice.disconnect(); envelope.disconnect(); };
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const { type, combo, burst, falling } = event;
    if (type === 'fire') {
      this.tone({ from: 175, to: 650, length: .13, volume: .18, wave: 'triangle' });
      this.tone({ from: 960, to: 230, length: .075, volume: .065, delay: .016 });
    } else if (type === 'bank' || type === 'swap') {
      this.tone({ from: type === 'bank' ? 460 : 700, to: 225, length: .09, volume: .11 });
    } else if (type === 'stick') {
      this.tone({ from: 270, to: 113, length: .115, volume: .13 });
    } else if (type === 'pop') {
      const base = 320 * 2 ** (Math.min(combo - 1, 7) / 12);
      for (let i = 0; i < Math.min(8, burst.length); i++) {
        const note = base * [1, 1.25, 1.5, 2][i % 4];
        this.tone({ from: note * 1.65, to: note * .57, length: .17, volume: .14, delay: i * .032 });
      }
      if (falling.length) {
        this.tone({ from: 600, to: 85, length: .36, volume: .09, wave: 'triangle', delay: .08 });
      }
    } else if (type === 'lower') {
      this.tone({ from: 98, to: 42, length: .29, volume: .23, wave: 'triangle' });
      this.tone({ from: 195, to: 49, length: .14, volume: .13, delay: .035 });
    } else if (type === 'win' || type === 'loss') {
      const notes = type === 'win' ? [392, 494, 587, 784] : [330, 247, 165];
      notes.forEach((from, i) => this.tone({
        from, to: from * .99, length: .27, volume: .14, delay: .14 + i * .105, wave: 'triangle',
      }));
    }
  }
}
