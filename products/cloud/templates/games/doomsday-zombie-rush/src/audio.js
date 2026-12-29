export class AudioDesk {
  muted = false;
  lastShot = -Infinity;
  lastCash = -Infinity;

  unlock() {
    if (this.muted) return;
    if (!this.context) {
      const AudioEngine = window.AudioContext || window.webkitAudioContext;
      if (!AudioEngine) return;
      this.context = new AudioEngine();
      this.master = this.context.createGain();
      this.master.gain.value = .42;
      this.master.connect(this.context.destination);
      const frames = Math.ceil(this.context.sampleRate * .2);
      this.grit = this.context.createBuffer(1, frames, this.context.sampleRate);
      const samples = this.grit.getChannelData(0);
      for (let i = 0; i < frames; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : .42, this.context.currentTime, .026);
    this.unlock();
  }

  tone(at, start, end, length, volume, wave = 'sine') {
    const osc = this.context.createOscillator();
    const amp = this.context.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(start, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + length);
    amp.gain.setValueAtTime(.001, at);
    amp.gain.exponentialRampToValueAtTime(volume, at + .009);
    amp.gain.exponentialRampToValueAtTime(.001, at + length);
    osc.connect(amp).connect(this.master);
    osc.start(at);
    osc.stop(at + length + .03);
  }

  scrape(at, frequency, length, volume, type = 'bandpass') {
    const noise = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const amp = this.context.createGain();
    noise.buffer = this.grit;
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * .55, at + length);
    filter.Q.value = .76;
    amp.gain.setValueAtTime(volume, at);
    amp.gain.exponentialRampToValueAtTime(.001, at + length);
    noise.connect(filter).connect(amp).connect(this.master);
    noise.start(at);
    noise.stop(at + length);
  }

  play(type, event = {}) {
    if (this.muted || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    switch (type) {
      case 'shot':
        if (at - this.lastShot < .057) break;
        this.lastShot = at;
        this.scrape(at, event.turret ? 1640 : 1100, .117, event.turret ? .22 : .32, 'lowpass');
        this.tone(at, event.turret ? 215 : 118, 43, .103, .17, 'triangle');
        this.scrape(at + .067, 3840, .042, .13);
        break;
      case 'kill':
        this.scrape(at, 695, .13, .17, 'lowpass');
        this.tone(at, 82, 37, .121, .14, 'triangle');
        break;
      case 'cash':
        if (at - this.lastCash < .079) break;
        this.lastCash = at;
        this.tone(at, 1100, 1490, .078, .1, 'triangle');
        this.tone(at + .049, 1460, 1980, .093, .1);
        break;
      case 'build':
        this.scrape(at, 2250, .16, .17);
        this.tone(at + .075, 124, 248, .16, .17, 'triangle');
        this.tone(at + .19, 392, 587, .21, .13, 'triangle');
        break;
      case 'dash':
        this.scrape(at, 1290, .19, .17);
        this.tone(at, 284, 80, .155, .14);
        break;
      case 'hurt':
      case 'breach':
        this.scrape(at, 365, .19, .24, 'lowpass');
        this.tone(at, 98, 33, .23, .23, 'triangle');
        break;
      case 'start':
      case 'wave':
        this.tone(at, 141, 141, .32, .12, 'triangle');
        this.tone(at + .13, 149, 135, .29, .095, 'sawtooth');
        break;
      case 'win':
        [196, 247, 329, 392].forEach((pitch, i) => this.tone(at + i * .11, pitch, pitch, .37, .13, 'triangle'));
        break;
      case 'loss':
        [171, 126, 66].forEach((pitch, i) => this.tone(at + i * .12, pitch, pitch * .75, .32, .19, 'triangle'));
        break;
    }
  }
}
