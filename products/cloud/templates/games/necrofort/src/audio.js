// Necrofort's sounds are synthesized from low brass, struck metal and breath.
export class NecroAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.beat = -1;
  }

  unlock() {
    if (!this.ctx) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      try {
        this.ctx = new Context();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.46;
        this.master.connect(this.ctx.destination);
        const length = this.ctx.sampleRate * 0.28 | 0;
        this.noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
        const channel = this.noise.getChannelData(0);
        for (let i = 0; i < length; i++) channel[i] = (Math.random() * 2 - 1) * (1 - i / length);
      } catch {
        return;
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.46, this.ctx.currentTime, 0.02);
  }

  note(from, to, duration, volume, type = 'sine', delay = 0) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const at = this.ctx.currentTime + delay;
    const voice = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + duration * 0.82);
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + Math.min(0.032, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    voice.connect(gain).connect(this.master);
    voice.start(at);
    voice.stop(at + duration + 0.012);
  }

  breath(frequency, duration, volume) {
    if (this.muted || this.ctx?.state !== 'running' || !this.noise) return;
    const at = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.noise;
    source.playbackRate.value = Math.min(1, this.noise.duration / duration);
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.45, at + duration);
    filter.Q.value = 1.4;
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(at);
    source.stop(at + duration);
  }

  soundtrack(time) {
    const beat = Math.floor(time / 0.61);
    if (beat === this.beat) return;
    this.beat = beat;
    const pattern = [55, 0, 55, 65.4, 49, 0, 43.65, 0];
    const note = pattern[beat % pattern.length];
    if (!note) return;
    this.note(note, note * 0.984, 0.72, 0.095, 'triangle');
    if (beat % 4 === 0) this.note(note * 3, note * 2.95, 1.52, 0.032, 'sine', 0.12);
  }

  play(event) {
    switch (event.type) {
      case 'start':
        this.beat = -1;
        this.note(104, 55, 0.9, 0.22, 'triangle');
        this.breath(975, 0.68, 0.23);
        break;
      case 'fire':
        if (event.kit === 'hexer') this.note(520, 178, 0.16, 0.078, 'triangle');
        else this.breath(event.kit === 'strider' ? 1840 : 940, 0.11, 0.15);
        this.note(134, 63, 0.11, 0.09);
        break;
      case 'kill':
        this.note(event.large ? 96 : 205, 42, 0.19, 0.12, 'triangle');
        if (event.large) this.breath(470, 0.8, 0.3);
        break;
      case 'collect':
        if (this.ctx && this.ctx.currentTime - (this.lastCollect ?? -1) > 0.085) {
          this.lastCollect = this.ctx.currentTime;
          this.note(622, 692, 0.15, 0.045, 'sine');
          this.note(933, 880, 0.22, 0.035, 'sine', 0.038);
        }
        break;
      case 'dash':
        this.breath(2500, 0.34, 0.25);
        break;
      case 'hurt':
      case 'blast':
      case 'nova':
        this.note(93, 31, 0.38, 0.25, 'triangle');
        this.breath(480, 0.25, 0.16);
        break;
      case 'sentinel':
        this.breath(380, 0.6, 0.38);
        this.note(64, 30, 1.2, 0.26, 'sawtooth');
        break;
      case 'upgrade':
      case 'equip':
      case 'victory':
        [220, 329.63, 440, ...(event.type === 'victory' ? [554.37, 659.25] : [])].forEach((note, i) => {
          this.note(note, note * 0.995, 0.57, 0.097, 'triangle', i * 0.105);
        });
        break;
      case 'loss':
        this.note(147, 61, 1.2, 0.155, 'triangle');
        this.note(69, 32, 1.5, 0.16, 'sine', 0.21);
        break;
    }
  }
}
