const chord = [130.81, 155.56, 196, 261.63, 293.66, 392];

export class LumenAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.last = new Map();
    this.beat = 0;
    this.nextBeat = 0;
  }

  unlock() {
    if (this.muted) return;
    if (!this.context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      try {
        this.context = new Context();
        this.master = this.context.createGain();
        this.master.gain.value = .58;
        const compressor = this.context.createDynamicsCompressor();
        this.master.connect(compressor).connect(this.context.destination);
        this.noise = this.context.createBuffer(1, this.context.sampleRate * .25, this.context.sampleRate);
        const sample = this.noise.getChannelData(0);
        for (let i = 0; i < sample.length; i++) sample[i] = Math.random() * 2 - 1;
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    this.master?.gain.setTargetAtTime(muted ? 0 : .58, this.context.currentTime, .025);
    if (!muted) this.unlock();
  }

  tone(frequency, end, duration, volume, shape = 'sine', offset = 0) {
    const a = this.context;
    const t = a.currentTime + offset;
    const oscillator = a.createOscillator();
    const env = a.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, t);
    oscillator.frequency.exponentialRampToValueAtTime(end, t + duration);
    env.gain.setValueAtTime(.0001, t);
    env.gain.exponentialRampToValueAtTime(volume, t + Math.min(.043, duration * .25));
    env.gain.exponentialRampToValueAtTime(.0001, t + duration);
    oscillator.connect(env).connect(this.master);
    oscillator.start(t);
    oscillator.stop(t + duration + .01);
  }

  grit(frequency, duration, volume) {
    const a = this.context;
    const t = a.currentTime;
    const source = a.createBufferSource();
    const filter = a.createBiquadFilter();
    const env = a.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, t);
    filter.frequency.exponentialRampToValueAtTime(frequency * .48, t + duration);
    filter.Q.value = 1.1;
    env.gain.setValueAtTime(volume, t);
    env.gain.exponentialRampToValueAtTime(.0001, t + duration);
    source.connect(filter).connect(env).connect(this.master);
    source.start(t, 0, duration);
  }

  accept({ type, id, combo }) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const gap = type === 'weapon' ? .11 : type === 'mote' || type === 'kill' ? .095 : .025;
    if (now - (this.last.get(type) ?? -Infinity) < gap) return;
    this.last.set(type, now);
    switch (type) {
      case 'launch':
        this.beat = 0;
        this.nextBeat = now + .5;
        this.tone(98, 196, .4, .14, 'triangle');
        this.tone(392, 391, .6, .1, 'sine', .1);
        break;
      case 'weapon': {
        const timbre = {
          needle: [940, 310, .12, .045, 'sine'], scatter: [482, 229, .14, .075, 'triangle'],
          prism: [330, 790, .21, .066, 'triangle'], arc: [760, 153, .15, .07, 'sawtooth'],
          halo: [174, 73, .25, .085, 'sine'], orbit: [650, 480, .12, .046, 'triangle'],
          flare: [310, 105, .23, .075, 'sine'], well: [108, 47, .26, .084, 'triangle'],
        };
        this.tone(...timbre[id]);
        if (id === 'arc' || id === 'scatter') this.grit(2400, .09, .07);
        break;
      }
      case 'kill':
        this.grit(950, .14, .12);
        if (combo >= 3) this.tone(chord[Math.min(5, combo - 3)] * 2, 320, .2, .09, 'triangle');
        break;
      case 'mote':
        this.tone(784, 796, .28, .10);
        this.tone(1174, 1168, .24, .072, 'sine', .045);
        break;
      case 'dash':
        this.tone(246, 92, .26, .14, 'triangle');
        this.grit(1900, .18, .14);
        break;
      case 'hurt':
        this.tone(160, 57, .36, .22, 'triangle');
        this.grit(410, .20, .22);
        break;
      case 'draft':
      case 'upgrade':
        [261.63, 392, 523.25].forEach((note, i) => this.tone(note, note * 1.002, .45, .095, 'triangle', i * .08));
        break;
      case 'warning':
        this.tone(103, 103, .56, .17, 'triangle');
        this.tone(109, 107, .6, .14, 'triangle');
        break;
      case 'victory':
        [196, 261.63, 392, 523.25, 659.25].forEach((note, i) => this.tone(note, note * 1.004, .76, .105, 'triangle', i * .11));
        break;
      case 'gameover':
        [196, 155.56, 98].forEach((note, i) => this.tone(note, note * .93, .63, .14, 'sine', i * .15));
        break;
    }
  }

  update(light) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (now < this.nextBeat) return;
    const pattern = [0, 2, 1, 4, 0, 2, 3, 5];
    const note = chord[pattern[this.beat++ % pattern.length]];
    this.tone(note, note * .998, .8, .036, 'triangle');
    if (light < .27) this.tone(67, 53, .33, .15, 'sine');
    this.nextBeat = now + (light < .27 ? .46 : .75);
  }
}
