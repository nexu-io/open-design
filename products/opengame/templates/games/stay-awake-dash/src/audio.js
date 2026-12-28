// A wooden alarm clock, a two-note wake-up whistle, and a pitch-sliding yawn.
export class AwakeAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      try {
        const context = new Context();
        this.output = context.createGain();
        this.output.gain.value = 0.58;
        this.output.connect(context.destination);
        this.context = context;
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(muted) {
    this.muted = muted;
    if (this.context) {
      this.output.gain.setTargetAtTime(muted ? 0 : 0.58, this.context.currentTime, 0.012);
    }
  }

  tone({ from, to, length, delay = 0, level = 0.16, shape = 'sine', pan = 0 }) {
    const ctx = this.context;
    const time = ctx.currentTime + delay;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + length);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.exponentialRampToValueAtTime(level, time + Math.min(0.012, length / 3));
    gain.gain.exponentialRampToValueAtTime(0.001, time + length);
    oscillator.connect(gain);
    const stereo = ctx.createStereoPanner && pan !== 0 ? ctx.createStereoPanner() : null;
    if (stereo) {
      stereo.pan.value = pan;
      gain.connect(stereo);
      stereo.connect(this.output);
    } else {
      gain.connect(this.output);
    }
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
      stereo?.disconnect();
    };
    oscillator.start(time);
    oscillator.stop(time + length);
  }

  play({ type, side, streak }) {
    if (this.muted || !this.context || this.context.state === 'closed') return;
    const pan = side === 'left' ? -0.56 : side === 'right' ? 0.56 : 0;
    if (type === 'cue' || type === 'tap') {
      const pitch = type === 'tap' ? 1000 : side === 'left' ? 520 : 700;
      this.tone({ from: pitch, to: pitch * 0.57, length: 0.085, shape: 'triangle', pan, level: 0.19 });
      this.tone({ from: pitch * 2.3, to: pitch, length: 0.045, pan, level: 0.07 });
    } else if (type === 'hit') {
      const pitch = 470 + Math.min(streak, 9) * 23;
      this.tone({ from: pitch * 0.72, to: pitch, length: 0.10, pan });
      this.tone({ from: pitch * 1.49, to: pitch * 1.7, length: 0.16, delay: 0.07, pan });
    } else if (type === 'wrong' || type === 'miss') {
      this.tone({ from: 290, to: 92, length: 0.3, shape: 'triangle', pan, level: 0.19 });
      this.tone({ from: 405, to: 134, length: 0.23, delay: 0.03, pan, level: 0.08 });
    } else {
      const notes = type === 'win' ? [523, 659, 784, 1047] : type === 'loss' ? [349, 277, 175] : [330, 494, 659];
      notes.forEach((pitch, i) => this.tone({
        from: pitch * 0.93, to: pitch, length: i === notes.length - 1 ? 0.31 : 0.16,
        delay: i * 0.095, shape: 'triangle', level: 0.12
      }));
    }
  }
}
