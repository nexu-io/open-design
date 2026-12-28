const bass = [36, 36, 48, 36, 39, 39, 46, 39, 34, 34, 46, 34, 31, 31, 43, 34];
const arp = [72, 79, 82, 84, 75, 82, 86, 87, 70, 77, 82, 84, 67, 74, 79, 82];
const hz = note => 440 * 2 ** ((note - 69) / 12);

export class DriftAudio {
  constructor() {
    this.muted = false;
    this.beat = 0;
  }

  unlock() {
    try {
      if (!this.ctx) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.ctx = new Audio();
        this.output = this.ctx.createGain();
        this.output.gain.value = this.muted ? 0 : 0.52;
        const limiter = this.ctx.createDynamicsCompressor();
        this.output.connect(limiter).connect(this.ctx.destination);
        this.music = this.ctx.createGain();
        this.music.gain.value = 0;
        this.music.connect(this.output);
        this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.32, this.ctx.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch {
      // Audio is optional on hosts with Web Audio disabled.
    }
  }

  begin() {
    this.beat = 0;
    this.playback = undefined;
    this.startCuePending = true;
    this.unlock();
  }

  mute(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : 0.52, this.ctx.currentTime, 0.025);
  }

  voice(at, from, to, duration, volume, type, cutoff, bus) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const envelope = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    if (from !== to) osc.frequency.exponentialRampToValueAtTime(to, at + duration);
    filter.frequency.value = cutoff;
    filter.Q.value = 1.6;
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(filter).connect(envelope).connect(bus);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  percussion(at, filterType, cutoff, duration, volume, bus) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = cutoff;
    const envelope = this.ctx.createGain();
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter).connect(envelope).connect(bus);
    source.start(at);
    source.stop(at + duration);
  }

  update(phase, rewinding, level) {
    if (this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime;
    const playback = phase === 'playing' ? (rewinding ? 'reverse' : 'drive') : 'idle';
    if (playback !== this.playback) {
      this.playback = playback;
      this.nextBeat = now + 0.018;
      this.music.gain.setTargetAtTime(playback === 'idle' ? 0 : 1, now, 0.052);
    }
    if (this.startCuePending && phase === 'playing') {
      this.startCuePending = false;
      this.cue('start');
    }
    if (playback === 'idle' || this.muted) return;
    if (this.nextBeat < now) this.nextBeat = now + 0.015;
    while (this.nextBeat < now + 0.10) {
      const step = this.beat++ % 16;
      const at = this.nextBeat;
      if (rewinding) {
        this.voice(at, hz(arp[15 - step] - 19), hz(arp[15 - step] - 7), 0.22, 0.054, 'triangle', 1180, this.music);
        if (step % 4 === 0) this.percussion(at, 'bandpass', 620, 0.16, 0.06, this.music);
      } else {
        const low = hz(bass[step]);
        this.voice(at, low, low, 0.135, 0.094, 'sawtooth', step % 4 === 0 ? 490 : 280, this.music);
        if (step % 2) {
          const high = hz(arp[step]);
          this.voice(at, high, high, 0.20, 0.033, 'triangle', 2400, this.music);
          this.percussion(at + 0.018, 'highpass', 6600, 0.042, 0.026, this.music);
        }
        if (step % 4 === 0) this.voice(at, 124, 43, 0.16, 0.26, 'sine', 380, this.music);
        if (step % 8 === 4) this.percussion(at, 'bandpass', 1630, 0.11, 0.10, this.music);
      }
      this.nextBeat += 60 / (110 + level * 3) / (rewinding ? 6 : 4);
    }
  }

  cue(type, streak = 0) {
    if (this.ctx?.state !== 'running' || this.muted) return;
    const at = this.ctx.currentTime + 0.01;
    const play = (delay, from, to, length, volume, wave, cutoff) =>
      this.voice(at + delay, from, to, length, volume, wave, cutoff, this.output);
    switch (type) {
      case 'start':
        [48, 55, 60, 67].forEach((note, i) => play(i * 0.065, hz(note), hz(note), 0.28, 0.09, 'triangle', 2100));
        break;
      case 'pass':
        play(0, hz(72 + streak % 5), hz(77 + streak % 5), 0.18, 0.07, 'triangle', 3800);
        if (streak % 3 === 0) play(0.055, 880, 1047, 0.24, 0.06, 'sine', 4200);
        break;
      case 'rewind':
        play(0, 730, 76, 0.38, 0.15, 'sawtooth', 1100);
        break;
      case 'crash':
        this.percussion(at, 'lowpass', 1350, 0.29, 0.34, this.output);
        play(0, 145, 27, 0.57, 0.33, 'sawtooth', 560);
        break;
      case 'clear':
        [60, 67, 72, 76, 84].forEach((note, i) => play(i * 0.072, hz(note), hz(note), 0.44, 0.11, 'triangle', 2400));
        break;
    }
  }
}
