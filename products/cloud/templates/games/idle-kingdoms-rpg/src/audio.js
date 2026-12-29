const SCORE = {
  march: [[196, 0], [294, .13], [392, .28]],
  train: [[392, 0], [587, .09]],
  forge: [[587, 0], [784, .075], [1175, .17]],
  loot: [[440, 0], [587, .08], [880, .16]],
  win: [[294, 0], [392, .12], [440, .25], [587, .4], [784, .57]],
  loss: [[294, 0], [220, .2], [147, .4]],
};

export class WarAudio {
  constructor() {
    this.muted = false;
    this.ctx = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    this.ctx ??= new Audio();
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  // The falling fundamental and its close second partial emulate a hide war drum.
  drum(at, pitch, strength) {
    const ctx = this.ctx;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(strength, at);
    gain.gain.exponentialRampToValueAtTime(.001, at + .24);
    gain.connect(ctx.destination);
    for (const partial of [1, 1.56]) {
      const skin = ctx.createOscillator();
      skin.frequency.setValueAtTime(pitch * partial, at);
      skin.frequency.exponentialRampToValueAtTime(pitch * partial * .47, at + .16);
      skin.connect(gain);
      skin.start(at);
      skin.stop(at + .25);
    }
  }

  pluck(at, pitch) {
    const ctx = this.ctx;
    const body = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    const string = ctx.createOscillator();
    string.type = 'triangle';
    string.frequency.setValueAtTime(pitch * 1.014, at);
    string.frequency.exponentialRampToValueAtTime(pitch, at + .065);
    body.type = 'lowpass';
    body.frequency.setValueAtTime(3100, at);
    body.frequency.exponentialRampToValueAtTime(520, at + .28);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(.09, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + .43);
    string.connect(body).connect(envelope).connect(ctx.destination);
    string.start(at);
    string.stop(at + .44);
  }

  play(event) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const at = this.ctx.currentTime + .012;
    if (event.type === 'hit') {
      this.drum(at, event.critical ? 92 : 151, event.critical ? .058 : .021);
      if (event.special) [[294, 0], [440, .07], [587, .13]].forEach(([pitch, offset]) => this.pluck(at + offset, pitch));
    } else if (event.type === 'boss' || event.type === 'enemy') {
      this.drum(at, 68, event.type === 'boss' ? .096 : .047);
      if (event.type === 'boss') {
        this.drum(at + .18, 68, .077);
        this.drum(at + .4, 62, .096);
      }
    } else {
      SCORE[event.type]?.forEach(([pitch, offset]) => this.pluck(at + offset, pitch));
    }
  }
}
