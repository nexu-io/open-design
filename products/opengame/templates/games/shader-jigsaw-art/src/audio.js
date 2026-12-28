const GLASS = [0, 3, 7, 10, 14, 17, 19];
const frequency = note => 440 * 2 ** ((note - 69) / 12);

export class GlassAudio {
  enabled = true;
  context = null;

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.master = this.context.createGain();
      this.master.gain.value = .53;
      this.master.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.context) this.master.gain.setTargetAtTime(this.enabled ? .53 : 0, this.context.currentTime, .014);
    return this.enabled;
  }

  strike(note, delay, velocity, tail) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const ctx = this.context;
    const at = ctx.currentTime + delay;
    const base = frequency(note);
    // Inharmonic partials give the short attack the sound of struck glass.
    for (const [ratio, volume, decay] of [[1, .68, 1], [2.76, .23, .63], [5.42, .09, .24]]) {
      const voice = ctx.createOscillator();
      const envelope = ctx.createGain();
      voice.frequency.value = base * ratio;
      const end = at + tail * decay;
      envelope.gain.setValueAtTime(.0001, at);
      envelope.gain.exponentialRampToValueAtTime(velocity * volume, at + .009);
      envelope.gain.exponentialRampToValueAtTime(.0001, end);
      voice.connect(envelope);
      envelope.connect(this.master);
      voice.start(at);
      voice.stop(end + .02);
      voice.onended = () => { voice.disconnect(); envelope.disconnect(); };
    }
  }

  pick() { this.strike(57, 0, .062, .13); }

  drop(event, level) {
    if (event.type === 'return') {
      this.strike(49, 0, .055, .17);
      return;
    }
    const root = 62 + (level * 5) % 12;
    const note = root + GLASS[(event.combo - 1) % GLASS.length];
    this.strike(note, 0, .16, .59);
    this.strike(note + 12, .035, .047, .42);
    if (event.type === 'win') {
      for (const [i, interval] of [0, 7, 12, 15, 19].entries()) {
        this.strike(root + interval, .10 + i * .085, .14, 1.15);
      }
    }
  }
}
