// Each cue is synthesized from a short pitched voice and a shaped transient.
export class ArcherAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.lastCue = {};
  }

  unlock() {
    if (this.muted) return;
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = 0.27;
      this.master.connect(this.context.destination);
      const size = Math.ceil(this.context.sampleRate * 0.18);
      this.grain = this.context.createBuffer(1, size, this.context.sampleRate);
      const samples = this.grain.getChannelData(0);
      for (let i = 0; i < size; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(muted) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (this.context) this.master.gain.setTargetAtTime(muted ? 0 : 0.27, this.context.currentTime, 0.025);
  }

  tone(when, duration, from, to, volume, wave = 'sine') {
    const ctx = this.context;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = wave;
    voice.frequency.setValueAtTime(from, when);
    voice.frequency.exponentialRampToValueAtTime(to, when + duration);
    envelope.gain.setValueAtTime(0.001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.001, when + duration);
    voice.connect(envelope).connect(this.master);
    voice.start(when);
    voice.stop(when + duration + 0.015);
  }

  noise(when, duration, from, to, volume) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const band = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.grain;
    band.type = 'bandpass';
    band.Q.value = 0.82;
    band.frequency.setValueAtTime(from, when);
    band.frequency.exponentialRampToValueAtTime(to, when + duration);
    envelope.gain.setValueAtTime(volume, when);
    envelope.gain.exponentialRampToValueAtTime(0.001, when + duration);
    source.connect(band).connect(envelope).connect(this.master);
    source.start(when);
    source.stop(when + duration);
  }

  play(cue) {
    if (this.muted || !this.context || this.context.state !== 'running') return;
    const now = this.context.currentTime;
    const cooldown = cue === 'hit' ? 0.065 : cue === 'enemyShot' ? 0.12 : 0.025;
    if (now - (this.lastCue[cue] ?? -1) < cooldown) return;
    this.lastCue[cue] = now;
    switch (cue) {
      case 'shoot':
        this.tone(now, 0.085, 480, 152, 0.17, 'triangle');
        this.noise(now, 0.091, 3500, 1400, 0.28);
        break;
      case 'hit':
        this.tone(now, 0.091, 236, 101, 0.16, 'triangle');
        this.tone(now + 0.012, 0.062, 1190, 560, 0.036);
        break;
      case 'kill':
        this.tone(now, 0.17, 523, 510, 0.16);
        this.tone(now + 0.04, 0.21, 784, 760, 0.12);
        this.noise(now, 0.14, 1070, 260, 0.20);
        break;
      case 'enemyShot':
        this.tone(now, 0.17, 102, 220, 0.07, 'triangle');
        this.noise(now, 0.16, 1360, 431, 0.14);
        break;
      case 'hurt':
        this.tone(now, 0.24, 132, 48, 0.3, 'triangle');
        this.noise(now, 0.12, 800, 180, 0.31);
        break;
      case 'clear':
      case 'upgrade':
      case 'start': {
        const notes = cue === 'clear' ? [293.66, 440, 587.33, 739.99] :
          cue === 'upgrade' ? [587.33, 739.99, 880] : [196, 293.66, 392];
        notes.forEach((note, index) => {
          this.tone(now + index * 0.09, 0.44, note, note * 0.998, 0.115, 'triangle');
          this.tone(now + index * 0.09, 0.24, note * 3, note * 2.98, 0.041);
        });
        break;
      }
      case 'gameover':
        [220, 174.61, 130.81].forEach((note, index) => this.tone(now + index * 0.11, 0.43, note, note * 0.97, 0.16, 'triangle'));
        break;
    }
  }
}
