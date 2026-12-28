// A small disco arrangement built from a plucked bass, offbeat organ and shaker.
const BASS = [130.81, 130.81, 196, 130.81, 116.54, 116.54, 174.61, 116.54];
const CHORDS = [[261.63, 311.13, 392], [233.08, 293.66, 349.23]];

export class GardenAudio {
  constructor() {
    this.enabled = true;
    this.beat = 0;
    this.next = 0;
  }

  wake() {
    if (!this.enabled) return;
    if (!this.ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.ctx = new Audio();
        this.master = this.ctx.createGain();
        this.master.gain.value = .49;
        this.master.connect(this.ctx.destination);
      } catch {
        return;
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    this.wake();
    if (this.master) this.master.gain.setTargetAtTime(this.enabled ? .49 : 0, this.ctx.currentTime, .02);
    return this.enabled;
  }

  tone(at, from, to, length, volume, shape = 'sine', attack = .008) {
    const osc = this.ctx.createOscillator();
    const envelope = this.ctx.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + attack);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    osc.connect(envelope).connect(this.master);
    osc.start(at);
    osc.stop(at + length + .01);
  }

  shaker(at, loud) {
    if (!this.noise) {
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate / 8, this.ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const noise = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const envelope = this.ctx.createGain();
    noise.buffer = this.noise;
    filter.type = 'highpass';
    filter.frequency.value = 5100;
    envelope.gain.setValueAtTime(loud ? .084 : .034, at);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + (loud ? .075 : .038));
    noise.connect(filter).connect(envelope).connect(this.master);
    noise.start(at);
  }

  music(playing, speed) {
    if (!this.enabled || this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (!playing) {
      this.next = 0;
      return;
    }
    if (this.next < now - .1) this.next = now + .02;
    const eighth = 30 / (105 + (speed - 182) * .16);
    while (this.next < now + .075) {
      const index = this.beat % 16;
      const at = this.next;
      const bass = BASS[Math.floor(index / 2)];
      if (index % 2 === 0 || index % 8 === 7) this.tone(at, bass * 1.03, bass, .17, .115, 'triangle');
      if (index % 4 === 0) this.tone(at, 125, 44, .16, .18);
      if (index % 2 === 1) {
        for (const note of CHORDS[Math.floor(index / 8)]) this.tone(at, note, note, .095, .023, 'triangle');
      }
      this.shaker(at, index % 4 === 2);
      this.beat++;
      this.next += eighth;
    }
  }

  effects(events) {
    if (!this.enabled || this.ctx?.state !== 'running') return;
    const at = this.ctx.currentTime + .011;
    for (const event of events) {
      switch (event.kind) {
        case 'start':
          this.beat = 0;
          this.next = at + .07;
          this.tone(at, 340, 680, .14, .084, 'triangle');
          break;
        case 'jump':
        case 'spring':
          this.tone(at, 170, event.kind === 'spring' ? 780 : 415, .15, .09, 'triangle');
          this.tone(at + .036, 124, 234, .14, .055);
          break;
        case 'collect': {
          const note = [523.25, 659.25, 783.99, 880, 1046.5][Math.min(event.combo - 1, 4)];
          this.tone(at, note, note, .17, .12, 'triangle');
          this.tone(at + .032, note * 1.5, note * 1.5, .23, .063);
          break;
        }
        case 'hit':
          this.tone(at, 194, 54, .25, .15, 'sawtooth');
          break;
        case 'loss':
          this.tone(at + .14, 277, 207, .28, .14, 'triangle');
          this.tone(at + .31, 174, 110, .31, .13, 'triangle');
          break;
        case 'win':
          [392, 523.25, 659.25, 783.99, 1046.5].forEach((note, index) => {
            this.tone(at + index * .089, note, note, .3, .105, 'triangle');
          });
          break;
      }
    }
  }
}
