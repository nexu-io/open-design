// A pentatonic trail-call over wooden percussion and pitched turbine sweeps.
export class TrailAudio {
  constructor() {
    this.context = null;
    this.muted = false;
    this.nextFootstep = 0;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      const ctx = this.context;
      this.bus = ctx.createGain();
      this.bus.gain.value = this.muted ? 0 : 0.32;
      this.bus.connect(ctx.destination);
      this.noise = ctx.createBuffer(1, ctx.sampleRate * 0.4, ctx.sampleRate);
      const channel = this.noise.getChannelData(0);
      for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.bus.gain.setTargetAtTime(muted ? 0 : 0.32, this.context.currentTime, 0.018);
  }

  tone(start, end, duration, gain, shape = 'triangle', delay = 0) {
    const ctx = this.context;
    const at = ctx.currentTime + delay;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(start, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(envelope).connect(this.bus);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  grit(frequency, end, duration, volume) {
    const ctx = this.context;
    const at = ctx.currentTime;
    const sound = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    sound.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    sound.connect(filter).connect(envelope).connect(this.bus);
    sound.start(at);
    sound.stop(at + duration);
  }

  motif(notes, duration = 0.16, volume = 0.14) {
    notes.forEach((note, index) => this.tone(note, note * 0.995, duration, volume, 'triangle', index * 0.067));
  }

  event(type) {
    if (this.muted || this.context?.state !== 'running') return;
    switch (type) {
      case 'start': this.motif([196, 294, 392]); break;
      case 'jump': this.tone(220, 530, 0.19, 0.18); break;
      case 'dodge': this.grit(1050, 550, 0.12, 0.13); break;
      case 'slide': this.grit(860, 300, 0.32, 0.22); break;
      case 'boost':
      case 'pickup':
        this.tone(76, 380, 0.31, 0.23, 'sawtooth');
        this.motif(type === 'pickup' ? [392, 587, 784] : [247, 392, 587]);
        break;
      case 'smash':
        this.grit(2450, 260, 0.23, 0.45);
        this.tone(170, 61, 0.14, 0.27);
        break;
      case 'clear': this.motif([330, 440, 659]); break;
      case 'hit':
      case 'fall':
        this.grit(790, 160, 0.24, 0.33);
        this.tone(124, 43, 0.24, 0.24);
        break;
      case 'win': this.motif([294, 392, 494, 587, 784], 0.42, 0.18); break;
      case 'loss': this.motif([247, 196, 147], 0.35, 0.19); break;
    }
  }

  update(game) {
    const ctx = this.context;
    if (this.muted || ctx?.state !== 'running' || game.phase !== 'playing' ||
        game.height > 2 || game.slide > 0 || game.fall > 0 || ctx.currentTime < this.nextFootstep) return;
    this.nextFootstep = ctx.currentTime + Math.max(0.12, 0.24 - game.speed * 0.0018);
    this.grit(game.boost > 0 ? 1000 : 610, 260, 0.065, 0.1);
  }
}
