const FRUIT_TONE = { berry: 830, lime: 590, peach: 390, plum: 320, orange: 275, bar: 710, bean: 490, bloom: 460 };

export class JarAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const AudioAPI = window.AudioContext || window.webkitAudioContext;
    if (!AudioAPI) return;
    if (!this.context) {
      this.context = new AudioAPI();
      this.master = this.context.createGain();
      this.master.gain.value = 0.64;
      this.master.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.64, this.context.currentTime, 0.024);
    if (!this.muted) this.unlock();
    return this.muted;
  }

  tone(time, start, end, duration, volume, shape = 'sine') {
    const { context, master } = this;
    const source = context.createOscillator();
    const envelope = context.createGain();
    source.type = shape;
    source.frequency.setValueAtTime(start, time);
    source.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.007);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    source.connect(envelope);
    envelope.connect(master);
    source.start(time);
    source.stop(time + duration + 0.01);
    source.onended = () => { source.disconnect(); envelope.disconnect(); };
  }

  chime(time, pitch, strength = 1) {
    this.tone(time, pitch * 1.004, pitch, 0.25, 0.065 * strength);
    this.tone(time, pitch * 2.76, pitch * 2.75, 0.117, 0.022 * strength);
    this.tone(time, pitch * 4.16, pitch * 4.12, 0.053, 0.009 * strength);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const pitch = FRUIT_TONE[event.id] ?? 390;
    switch (event.type) {
      case 'drop':
        this.tone(now, pitch * 1.43, pitch * 0.63, 0.138, 0.075, 'triangle');
        this.tone(now, pitch * 2.11, pitch * 0.86, 0.082, 0.018);
        break;
      case 'impact': {
        const weight = Math.min(1, event.strength / 250);
        this.tone(now, pitch * 0.58, pitch * 0.27, 0.108, 0.11 * weight, 'triangle');
        this.chime(now + 0.014, pitch * 2.62, weight * 0.47);
        break;
      }
      case 'packed': {
        const scale = [523, 587, 659, 784, 880, 988, 1047, 1175];
        const note = scale[Math.min(scale.length - 1, event.combo - 1)];
        this.chime(now, note, 0.74);
        if (event.combo > 1) this.chime(now + 0.067, note * 1.5, 0.46);
        break;
      }
      case 'win':
        [659, 784, 988, 1319].forEach((note, i) => this.chime(now + 0.064 + i * 0.092, note, 0.96));
        break;
      case 'loss':
        this.tone(now, 221, 97, 0.25, 0.14, 'triangle');
        this.chime(now + 0.003, 458, 0.73);
        this.chime(now + 0.125, 311, 0.66);
        break;
    }
  }
}
