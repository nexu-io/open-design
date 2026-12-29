const HORN = { R: 392, G: 440, Y: 523.25, B: 349.23, P: 466.16 };

export class DepotAudio {
  constructor() {
    this.context = null;
    this.output = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted || !window.AudioContext) return;
    if (!this.context) {
      try {
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.gain.value = .52;
        this.output.connect(this.context.destination);
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : .52, this.context.currentTime, .015);
    if (!muted) this.unlock();
  }

  voice(offset, length, from, to, volume, type = 'sine', lowpass = 1800) {
    const ctx = this.context;
    const now = ctx.currentTime + offset;
    const osc = ctx.createOscillator();
    const tone = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    tone.type = 'lowpass';
    tone.frequency.value = lowpass;
    osc.type = type;
    osc.frequency.setValueAtTime(from, now);
    osc.frequency.exponentialRampToValueAtTime(to, now + length);
    gain.gain.setValueAtTime(.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + Math.min(length * .23, .018));
    gain.gain.exponentialRampToValueAtTime(.0001, now + length);
    osc.connect(tone).connect(gain).connect(this.output);
    osc.start(now);
    osc.stop(now + length);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const pitch = HORN[event.color] || 392;
    switch (event.type) {
      case 'dispatch':
        // Two tones imitate a small depot horn over a rising electric motor.
        this.voice(0, .21, 59, 119, .23, 'triangle', 300);
        this.voice(.05, .09, pitch, pitch * .98, .115, 'triangle');
        this.voice(.05, .09, pitch * .75, pitch * .73, .08, 'triangle');
        break;
      case 'board':
        // A pitched fare reader and a short turnstile click.
        this.voice(0, .09, pitch * (1.8 + event.seat * .16), pitch * 2, .13);
        this.voice(0, .038, 188, 82, .08, 'square', 550);
        break;
      case 'full':
        this.voice(0, .24, pitch, pitch, .14, 'triangle');
        this.voice(.075, .23, pitch * 1.5, pitch * 1.5, .13);
        break;
      case 'depart':
        this.voice(0, .2, 116, 48, .14, 'triangle', 310);
        break;
      case 'blocked':
        this.voice(0, .13, 125, 92, .2, 'square', 380);
        this.voice(.1, .09, 113, 76, .08, 'triangle');
        break;
      case 'win':
        [1, 1.25, 1.5, 2].forEach((step, i) => this.voice(i * .095, .35, 349.23 * step, 349.23 * step, .15, 'triangle'));
        break;
      case 'loss':
        this.voice(0, .28, 192, 102, .15, 'triangle');
        this.voice(.1, .32, 146, 69, .11, 'triangle');
        break;
    }
  }
}
