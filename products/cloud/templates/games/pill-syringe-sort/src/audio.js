// Short mechanical clicks, silicone pops and glass resonances for the lab.
const NOTES = [392, 440, 493.88, 587.33, 523.25, 659.25, 698.46, 783.99];

export class LabAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.output = this.ctx.createGain();
        this.output.gain.value = .38;
        this.output.connect(this.ctx.destination);
        this.noise = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * .06), this.ctx.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Sound is optional on devices without an available audio output.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : .38, this.ctx.currentTime, .014);
  }

  tone(at, duration, pitch, end, amount, shape = 'sine') {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(pitch, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + duration);
    gain.gain.setValueAtTime(.001, at);
    gain.gain.exponentialRampToValueAtTime(amount, at + .008);
    gain.gain.exponentialRampToValueAtTime(.001, at + duration);
    osc.connect(gain).connect(this.output);
    osc.start(at);
    osc.stop(at + duration);
  }

  click(at, pitch, amount) {
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = pitch;
    filter.Q.value = 2.5;
    gain.gain.setValueAtTime(amount, at);
    gain.gain.exponentialRampToValueAtTime(.001, at + .034);
    source.connect(filter).connect(gain).connect(this.output);
    source.start(at);
    source.stop(at + .037);
  }

  glass(at, pitch, volume = .15) {
    this.tone(at, .23, pitch, pitch * .994, volume);
    this.tone(at + .004, .12, pitch * 2.71, pitch * 2.69, volume * .26);
  }

  play(kind, event = {}, flightTime = 0) {
    if (this.muted || !this.output || this.ctx.state === 'closed') return;
    const at = this.ctx.currentTime + .012;
    const pitch = NOTES[event.color] ?? NOTES[0];
    switch (kind) {
      case 'select':
        this.click(at, 1860, .3);
        this.tone(at + .004, .08, pitch * .58, pitch, .21, 'triangle');
        break;
      case 'deselect':
      case 'undo':
        this.click(at, 1160, .2);
        this.tone(at, .12, 390, 204, .17, 'triangle');
        break;
      case 'reject':
        this.click(at, 550, .39);
        this.tone(at, .095, 166, 105, .19, 'triangle');
        break;
      case 'transfer':
        this.tone(at, .13, 190, 360, .12, 'triangle');
        for (let i = 0; i < event.count; i++) {
          const land = at + flightTime * (.8 + .06 * i) + .045 * i;
          this.click(land, 1350 + 170 * i, .22);
          this.glass(land, pitch * (1 + i * .035), .17);
        }
        if (event.didSeal) this.glass(at + flightTime + .15, pitch * 1.5, .2);
        break;
      case 'start':
        [1, 1.25, 1.5].forEach((note, i) => this.glass(at + i * .048, 440 * note));
        break;
      case 'victory':
        [1, 1.25, 1.5, 2].forEach((note, i) => this.glass(at + i * .084, 523.25 * note, .21));
        break;
      case 'gameover':
        this.glass(at, 311);
        this.tone(at + .1, .2, 220, 151, .15, 'triangle');
        break;
    }
  }
}
