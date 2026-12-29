export class PopAudio {
  constructor(muted) {
    this.muted = muted;
    this.ctx = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.bus = this.ctx.createGain();
        this.bus.gain.value = .63;
        const limiter = this.ctx.createDynamicsCompressor();
        this.bus.connect(limiter).connect(this.ctx.destination);
        this.spray = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * .11), this.ctx.sampleRate);
        const data = this.spray.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch {
      this.muted = true;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.ctx) this.bus.gain.setTargetAtTime(muted ? 0 : .63, this.ctx.currentTime, .015);
    this.unlock();
  }

  tone(start, from, to, duration, loudness, type = 'sine', pan = 0) {
    const osc = this.ctx.createOscillator();
    const envelope = this.ctx.createGain();
    const stereo = this.ctx.createStereoPanner();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(to, start + duration);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(loudness, start + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, start + duration);
    stereo.pan.value = pan;
    osc.connect(envelope).connect(stereo).connect(this.bus);
    osc.start(start);
    osc.stop(start + duration + .015);
  }

  fizz(start, frequency, pan) {
    const noise = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const envelope = this.ctx.createGain();
    const stereo = this.ctx.createStereoPanner();
    noise.buffer = this.spray;
    filter.type = 'bandpass';
    filter.Q.value = .8;
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(620, start + .085);
    envelope.gain.setValueAtTime(.12, start);
    envelope.gain.exponentialRampToValueAtTime(.001, start + .1);
    stereo.pan.value = pan;
    noise.connect(filter).connect(envelope).connect(stereo).connect(this.bus);
    noise.start(start);
  }

  play(event) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const start = this.ctx.currentTime + .008;
    if (event.type === 'pop') {
      const { group, chain } = event;
      const notes = [0, 4, 7, 9, 12, 16, 19, 24];
      const root = 328 * 2 ** ((chain - 1) * 3 / 12);
      const count = Math.min(group.length, notes.length);
      for (let i = 0; i < count; i++) {
        const offset = i * .029;
        const pan = Math.max(-.65, Math.min(.65, (group[i].x - 202) / 240));
        const note = root * 2 ** (notes[i] / 12);
        this.tone(start + offset, note * 1.48, note * .84, .12, .14, 'sine', pan);
        this.tone(start + offset + .009, note * 2.95, note * 2.5, .078, .028, 'triangle', pan);
        if (i % 2 === 0) this.fizz(start + offset, 2850, pan);
      }
      this.tone(start, 146 + chain * 12, 56, .21, .23);
    } else if (event.type === 'reject') {
      this.tone(start, 165, 105, .12, .11, 'triangle');
    } else {
      const melody = {
        start: [392, 523, 659],
        victory: [523, 659, 784, 1047, 1319],
        gameover: [392, 349, 262],
        refresh: [659, 784],
      }[event.type];
      melody?.forEach((note, i) => {
        this.tone(start + i * .083, note, note * .993, .36, .105, 'sine', i * .12 - .2);
        this.tone(start + i * .083, note * 2, note * 1.99, .14, .034, 'triangle');
      });
    }
  }
}
