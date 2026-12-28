export class WorkshopAudio {
  muted = false;

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || this.muted) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.output = this.ctx.createGain();
        this.output.gain.value = .35;
        this.output.connect(this.ctx.destination);
        const count = Math.ceil(this.ctx.sampleRate * .28);
        this.noise = this.ctx.createBuffer(1, count, this.ctx.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < count; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Audio is optional when the embed or browser blocks it.
    }
  }

  setBackgrounded(hidden) {
    if (!this.ctx) return;
    if (hidden) this.ctx.suspend().catch(() => {});
    else this.ctx.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.value = muted ? 0 : .35;
  }

  tone(at, start, end, length, volume, shape = 'sine') {
    const osc = this.ctx.createOscillator();
    const envelope = this.ctx.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(start, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    osc.connect(envelope).connect(this.output);
    osc.start(at);
    osc.stop(at + length + .01);
  }

  scrape(at, frequency, length, volume, width = 2) {
    const shot = this.ctx.createBufferSource();
    const resonator = this.ctx.createBiquadFilter();
    const envelope = this.ctx.createGain();
    shot.buffer = this.noise;
    resonator.type = 'bandpass';
    resonator.frequency.value = frequency;
    resonator.Q.value = width;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    shot.connect(resonator).connect(envelope).connect(this.output);
    shot.start(at);
    shot.stop(at + length);
  }

  play(event) {
    if (this.muted || this.ctx?.state !== 'running' || !this.noise) return;
    const at = this.ctx.currentTime + .012;
    switch (event.type) {
      case 'lift':
        for (let i = 0; i < 3; i++) {
          this.scrape(at + i * .026, 2300 + i * 450, .034, .18, 5);
          this.tone(at + i * .026, 810 + i * 110, 540 + i * 80, .046, .06, 'triangle');
        }
        break;
      case 'seat':
        this.scrape(at, 1800, .072, .36, 3);
        this.tone(at, 1430, 1170, .11, .12);
        this.tone(at + .016, 490, 270, .075, .15, 'triangle');
        break;
      case 'drop': {
        const wood = ['wood', 'oak'].includes(event.plate.material);
        this.scrape(at, wood ? 670 : 1500, .20, wood ? .38 : .27);
        this.tone(at + .12, wood ? 155 : 290, 54, .24, .34, 'triangle');
        if (!wood) this.tone(at + .15, 1030, 940, .24, .10);
        break;
      }
      case 'blocked':
        this.scrape(at, 540, .08, .16);
        this.tone(at, 240, 135, .09, .1, 'triangle');
        break;
      case 'victory':
        [523, 659, 784, 1047].forEach((note, i) => {
          this.tone(at + i * .074, note, note * .996, .23, .14, 'triangle');
          this.tone(at + i * .074, note * 2.01, note * 1.98, .16, .047);
        });
        break;
      case 'gameover':
        this.scrape(at, 590, .19, .19);
        this.tone(at, 234, 155, .23, .12, 'triangle');
        break;
      case 'undo':
        this.tone(at, 320, 440, .09, .11, 'triangle');
        break;
    }
  }
}
