export class FlightAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.context) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.gain.value = .42;
        const limiter = this.context.createDynamicsCompressor();
        this.output.connect(limiter).connect(this.context.destination);
        this.noise = this.context.createBuffer(1, this.context.sampleRate * .35, this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output && this.context) this.output.gain.setTargetAtTime(muted ? 0 : .42, this.context.currentTime, .018);
    if (!muted) this.unlock();
  }

  tone(time, from, to, length, volume, wave = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + length * .9);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + length + .015);
  }

  jet(time, length, cutoff, end, volume) {
    const noise = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    noise.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = 1.15;
    filter.frequency.setValueAtTime(cutoff, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + length);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .018);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    noise.connect(filter).connect(envelope).connect(this.output);
    noise.start(time);
    noise.stop(time + length);
  }

  play({ type, points }) {
    if (this.muted || !this.context || this.context.state === 'closed') return;
    const now = this.context.currentTime + .012;
    if (type === 'launch' || type === 'boost') {
      const strong = type === 'boost';
      this.jet(now, .29, strong ? 480 : 260, 3100, .38);
      this.tone(now, 55, strong ? 170 : 112, .31, .38, 'triangle');
      this.tone(now + .044, 205, strong ? 970 : 710, .23, .11);
    } else if (type === 'ring') {
      const root = 440 * 2 ** ((points / 120 - 1) / 6);
      for (const [i, ratio] of [1, 1.5, 2, 3].entries()) {
        const frequency = root * ratio;
        this.tone(now + i * .036, frequency, frequency * 1.004, .28 - i * .027, .19 / (1 + i * .62), i ? 'sine' : 'triangle');
      }
    } else if (type === 'bumper') {
      this.tone(now, 130, 69, .19, .25, 'triangle');
      this.tone(now + .014, 390, 620, .13, .13);
      this.jet(now, .115, 1500, 400, .21);
    } else if (type === 'hit') {
      this.jet(now, .22, 2200, 290, .42);
      this.tone(now, 170, 51, .27, .20, 'sawtooth');
    } else if (type === 'win') {
      for (const [i, note] of [261.63, 392, 523.25, 659.25, 783.99].entries()) {
        this.tone(now + i * .094, note, note, .64, .14, 'triangle');
        this.tone(now + i * .094, note * 2, note * 2.004, .38, .05);
      }
    } else if (type === 'loss') {
      this.jet(now, .31, 900, 140, .16);
      this.tone(now, 238, 121, .29, .19, 'triangle');
      this.tone(now + .17, 149, 58, .35, .20);
    }
  }
}
