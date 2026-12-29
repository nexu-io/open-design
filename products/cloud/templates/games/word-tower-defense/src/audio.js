export class InkAudio {
  constructor() {
    this.muted = false;
    this.last = {};
  }

  unlock() {
    if (!window.AudioContext || this.muted) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = .48;
      this.master.connect(this.context.destination);
      this.paper = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * .24), this.context.sampleRate);
      const data = this.paper.getChannelData(0);
      let previous = 0;
      for (let index = 0; index < data.length; index++) {
        previous = previous * .63 + (Math.random() * 2 - 1) * .37;
        data[index] = previous;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : .48, this.context.currentTime, .02);
    return this.muted;
  }

  tone(start, end, length, volume, shape = 'sine', delay = 0) {
    const time = this.context.currentTime + delay;
    const osc = this.context.createOscillator();
    const envelope = this.context.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(start, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + length);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    osc.connect(envelope).connect(this.master);
    osc.start(time);
    osc.stop(time + length);
  }

  brush(frequency, end, length, volume) {
    const time = this.context.currentTime;
    const scratch = this.context.createBufferSource();
    const color = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    scratch.buffer = this.paper;
    color.type = 'bandpass';
    color.Q.value = 1.2;
    color.frequency.setValueAtTime(frequency, time);
    color.frequency.exponentialRampToValueAtTime(end, time + length);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    scratch.connect(color).connect(envelope).connect(this.master);
    scratch.start(time);
    scratch.stop(time + length);
  }

  play(events) {
    if (this.muted || this.context?.state !== 'running') return;
    for (const { type, combo } of events) {
      const now = this.context.currentTime;
      if (now - (this.last[type] ?? -1) < .085) continue;
      this.last[type] = now;
      switch (type) {
        case 'thorn':
          this.brush(3100, 830, .087, .13);
          this.tone(280, 194, .072, .047, 'triangle');
          break;
        case 'ember':
          this.brush(840, 230, .18, .25);
          this.tone(143, 58, .2, .16);
          break;
        case 'frost':
          this.brush(4200, 1900, .11, .11);
          this.tone(786, 632, .16, .065);
          this.tone(1175, 1046, .18, .04, 'sine', .027);
          break;
        case 'build':
        case 'upgrade':
          this.brush(390, 840, .11, .21);
          this.tone(220, 151, .105, .2, 'triangle');
          this.tone(type === 'upgrade' ? 784 : 523, type === 'upgrade' ? 776 : 516, .33, .125, 'sine', .04);
          break;
        case 'kill': this.tone(349 * 1.045 ** Math.min(combo, 14), 300, .092, .065, 'triangle'); break;
        case 'leak':
          this.brush(510, 120, .18, .2);
          this.tone(110, 47, .23, .31, 'triangle');
          break;
        case 'wave':
          this.tone(110, 76, .46, .23);
          this.tone(329, 325, .48, .133, 'triangle', .025);
          this.tone(493, 490, .56, .07, 'sine', .13);
          break;
        case 'clear':
        case 'win':
        case 'loss': {
          const notes = type === 'loss' ? [392, 330, 196] : type === 'win' ? [392, 523, 659, 784] : [392, 494, 587];
          notes.forEach((note, index) => this.tone(note, note * .99, .48, .14, 'triangle', index * .13));
          break;
        }
      }
    }
  }
}
