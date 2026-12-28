// A small dungeon instrument set: glass chimes, struck steel and stone taps.
export class DungeonAudio {
  constructor() {
    this.enabled = true;
  }

  wake() {
    if (!this.enabled) return;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    try {
      this.ctx ??= new AudioEngine();
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Sound is optional on devices that disable audio contexts.
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) {
      this.wake();
      this.play('key');
    } else if (this.ctx) this.ctx.suspend().catch(() => {});
    return this.enabled;
  }

  tone(at, from, to, length, volume, type = 'sine') {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(at);
    osc.stop(at + length);
  }

  chime(at, pitch, length, volume) {
    this.tone(at, pitch, pitch, length, volume);
    this.tone(at, pitch * 2.76, pitch * 2.74, length * .53, volume * .3);
  }

  play(type) {
    if (!this.enabled || this.ctx?.state !== 'running') return;
    const t = this.ctx.currentTime + .005;
    switch (type) {
      case 'step':
        this.tone(t, 93, 42, .055, .027, 'triangle');
        break;
      case 'blocked':
        this.tone(t, 124, 80, .11, .05, 'triangle');
        break;
      case 'key':
        this.chime(t, 659, .24, .065);
        this.chime(t + .045, 988, .21, .047);
        break;
      case 'unlock':
        this.tone(t, 190, 52, .2, .07, 'triangle');
        this.chime(t + .04, 392, .28, .043);
        break;
      case 'heal':
        this.tone(t, 262, 523, .25, .052);
        this.chime(t + .095, 784, .3, .042);
        break;
      case 'loot':
        this.chime(t, 440, .31, .07);
        this.chime(t + .06, 739, .33, .05);
        this.chime(t + .12, 880, .28, .037);
        break;
      case 'duel':
        this.tone(t, 1220, 166, .14, .035, 'sawtooth');
        this.tone(t, 142, 44, .24, .098, 'triangle');
        this.chime(t + .07, 392, .29, .047);
        break;
      case 'loss':
        this.tone(t, 142, 49, .7, .11, 'triangle');
        this.chime(t + .1, 185, .55, .06);
        break;
      case 'start':
      case 'win':
        this.tone(t, 116, 109, .66, .064, 'triangle');
        (type === 'win' ? [392, 494, 587, 784] : [294, 440, 587])
          .forEach((pitch, index) => this.chime(t + .085 * index, pitch, .45, .05));
        break;
    }
  }
}
