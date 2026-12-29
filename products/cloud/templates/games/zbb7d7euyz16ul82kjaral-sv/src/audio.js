export class StackAudio {
  context = null;
  master = null;
  enabled = true;

  unlock() {
    if (!this.enabled) return;
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    try {
      if (!this.context) {
        this.context = new Context();
        this.master = this.context.createGain();
        this.master.gain.value = .32;
        this.master.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Audio is optional when the host does not allow it.
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(this.enabled ? .32 : 0, this.context.currentTime, .02);
    return this.enabled;
  }

  note(type, start, stop, time, length, volume) {
    const context = this.context;
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(start, time);
    voice.frequency.exponentialRampToValueAtTime(stop, time + length * .72);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    voice.connect(envelope);
    envelope.connect(this.master);
    voice.start(time);
    voice.stop(time + length);
  }

  play(kind, combo = 1) {
    if (!this.enabled || !this.context || !this.master) return;
    const at = this.context.currentTime + .005;
    const voice = (type, from, to, delay, length, level) => this.note(type, from, to, at + delay, length, level);
    switch (kind) {
      case 'trim':
        voice('sine', 180, 68, 0, .15, .39);
        voice('triangle', 720, 280, .025, .09, .14);
        break;
      case 'perfect': {
        const pitch = 392 * 2 ** (Math.min(combo - 1, 8) / 12);
        voice('sine', 152, 80, 0, .13, .31);
        voice('triangle', pitch, pitch, 0, .16, .18);
        voice('sine', pitch * 1.5, pitch * 1.5, .038, .23, .24);
        voice('sine', pitch * 2, pitch * 2, .079, .24, .15);
        break;
      }
      case 'miss':
        voice('triangle', 148, 42, 0, .34, .34);
        voice('sawtooth', 92, 35, .025, .25, .085);
        break;
      case 'start':
      case 'win': {
        const notes = kind === 'win' ? [392, 494, 587, 784] : [262, 392, 523];
        notes.forEach((pitch, index) => voice('triangle', pitch, pitch, index * .08, .26, .15));
        break;
      }
    }
  }
}
