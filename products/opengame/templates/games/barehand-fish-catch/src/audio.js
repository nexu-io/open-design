export class RiverAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      this.context = new Context();
      this.master = this.context.createGain();
      this.master.gain.value = .55;
      this.master.connect(this.context.destination);
      this.water = this.context.createBuffer(1, this.context.sampleRate / 2, this.context.sampleRate);
      const samples = this.water.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.context) this.master.gain.setTargetAtTime(this.muted ? 0 : .55, this.context.currentTime, .016);
    return this.muted;
  }

  drop(at, from, to, length, volume, waveform = 'sine') {
    const voice = this.context.createOscillator();
    const envelope = this.context.createGain();
    voice.type = waveform;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + length * .67);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .017);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    voice.connect(envelope).connect(this.master);
    voice.start(at);
    voice.stop(at + length + .01);
  }

  splash(at, peak) {
    const noise = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    noise.buffer = this.water;
    filter.type = 'bandpass';
    filter.Q.value = .65;
    filter.frequency.setValueAtTime(2900, at);
    filter.frequency.exponentialRampToValueAtTime(460, at + .22);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(peak, at + .015);
    envelope.gain.exponentialRampToValueAtTime(.001, at + .24);
    noise.connect(filter).connect(envelope).connect(this.master);
    noise.start(at);
    noise.stop(at + .25);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime + .009;
    switch (event.type) {
      case 'catch': {
        const note = [392, 494, 587, 659, 784][Math.min(5, event.combo) - 1];
        this.splash(now, .17);
        this.drop(now, 125, 51, .18, .25);
        this.drop(now + .028, note * .86, note, .25, .16, 'triangle');
        if (event.species === 'koi' || event.species === 'treasure') this.drop(now + .095, note * 1.5, note * 2, .31, .12);
        break;
      }
      case 'miss':
        this.splash(now, .065);
        this.drop(now, 146, 69, .13, .12);
        break;
      case 'shock':
        this.splash(now, .12);
        this.drop(now, 173, 43, .24, .16, 'sawtooth');
        this.drop(now + .06, 510, 84, .15, .07, 'triangle');
        break;
      case 'frenzy':
      case 'clear':
        [392, 494, 587, 784, 988].forEach((note, i) => this.drop(now + i * .07, note * .94, note, .31, .13, 'triangle'));
        break;
      case 'timeout':
        this.drop(now, 330, 196, .34, .14, 'triangle');
        this.drop(now + .12, 196, 110, .38, .14);
        break;
      case 'start':
        this.drop(now, 187, 330, .17, .13);
        this.drop(now + .09, 445, 587, .24, .11, 'triangle');
        break;
    }
  }
}
