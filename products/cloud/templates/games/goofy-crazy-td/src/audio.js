export class SnackAudio {
  constructor() {
    this.context = null;
    this.muted = false;
    this.last = {};
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || this.muted) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.bus = this.context.createDynamicsCompressor();
        this.bus.connect(this.context.destination);
        this.noise = this.context.createBuffer(1, Math.floor(this.context.sampleRate * .22), this.context.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let index = 0; index < data.length; index++) data[index] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The game remains playable if audio output is unavailable.
    }
  }

  sweep(wave, from, to, duration, volume, offset = 0) {
    const audio = this.context;
    const now = audio.currentTime + offset;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, now);
    oscillator.frequency.exponentialRampToValueAtTime(to, now + duration);
    gain.gain.setValueAtTime(.001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + .009);
    gain.gain.exponentialRampToValueAtTime(.001, now + duration);
    oscillator.connect(gain).connect(this.bus);
    oscillator.start(now);
    oscillator.stop(now + duration + .01);
  }

  crackle(frequency, volume, duration) {
    const audio = this.context;
    const now = audio.currentTime;
    const source = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const gain = audio.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.frequency.exponentialRampToValueAtTime(frequency / 4, now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + duration);
    source.connect(filter).connect(gain).connect(this.bus);
    source.start(now);
    source.stop(now + duration);
  }

  phrase(notes, interval, wave = 'triangle') {
    notes.forEach((note, index) => this.sweep(wave, note * .98, note, .17, .075, index * interval));
  }

  play(kind, data) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    const id = kind + (data?.type ?? '');
    const now = this.context.currentTime;
    if (now - (this.last[id] ?? -1) < .075) return;
    this.last[id] = now;
    switch (kind) {
      case 'select': this.sweep('sine', 420, 680, .075, .075); break;
      case 'start': this.phrase([330, 440, 554, 659], .075); break;
      case 'build': this.phrase([310, 465, 620], .044); break;
      case 'merge': this.phrase([392, 523, 659, 784, 1047], .05); this.crackle(2000, .14, .16); break;
      case 'shot':
        if (data.type === 'pop') this.sweep('triangle', 310, 106, .11, .064);
        if (data.type === 'fizz') { this.sweep('sine', 840, 1480, .13, .045); this.crackle(2800, .15, .11); }
        if (data.type === 'boom') { this.sweep('triangle', 117, 35, .21, .15); this.crackle(690, .3, .19); }
        break;
      case 'pop': this.sweep('sine', 320, 680, .105, .07); this.crackle(1660, .15, .09); break;
      case 'wave': this.phrase([165, 165, 247], .10, 'square'); break;
      case 'clear': this.phrase([440, 554, 740], .09); break;
      case 'leak': this.sweep('triangle', 213, 63, .25, .14); break;
      case 'skill':
        this.sweep('sawtooth', 182, 995, .21, .095);
        this.sweep('sine', 148, 31, .48, .22, .18);
        this.phrase([660, 880, 1320, 1760], .08);
        this.crackle(950, .22, .20);
        break;
      case 'win': this.phrase([392, 523, 659, 784, 659, 1047], .105); break;
      case 'loss': this.phrase([349, 294, 220, 147], .15); break;
    }
  }
}
