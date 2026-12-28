export class StreetAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    try {
      if (!this.context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.context = new Audio();
        this.bus = this.context.createDynamicsCompressor();
        this.bus.connect(this.context.destination);
        this.grit = this.context.createBuffer(1, this.context.sampleRate / 4, this.context.sampleRate);
        const samples = this.grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') {
        this.ready = this.context.resume().catch(() => {}).finally(() => { this.ready = null; });
      }
    } catch {
      this.context = null;
    }
  }

  tone(from, to, duration, volume, type = 'triangle', delay = 0) {
    const context = this.context;
    const start = context.currentTime + delay;
    const voice = context.createOscillator();
    const body = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, start);
    voice.frequency.exponentialRampToValueAtTime(to, start + duration);
    body.gain.setValueAtTime(0.001, start);
    body.gain.exponentialRampToValueAtTime(volume, start + 0.008);
    body.gain.exponentialRampToValueAtTime(0.001, start + duration);
    voice.connect(body).connect(this.bus);
    voice.start(start);
    voice.stop(start + duration + 0.01);
  }

  scuff(frequency, duration, volume, delay = 0) {
    const context = this.context;
    const start = context.currentTime + delay;
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    noise.buffer = this.grit;
    filter.type = 'bandpass';
    filter.Q.value = 1.5;
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.34, start + duration);
    envelope.gain.setValueAtTime(volume, start);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    noise.connect(filter).connect(envelope).connect(this.bus);
    noise.start(start);
    noise.stop(start + duration);
  }

  play(cue) {
    if (this.ready) {
      this.ready.then(() => this.play(cue));
      return;
    }
    if (this.muted || this.context?.state !== 'running') return;
    switch (cue) {
      case 'recruit':
        this.tone(310, 460, 0.085, 0.085);
        this.tone(530, 710, 0.11, 0.055, 'triangle', 0.06);
        break;
      case 'clash':
      case 'hit':
        this.tone(cue === 'hit' ? 142 : 105, 36, 0.21, 0.2, 'sine');
        this.scuff(1850, 0.12, 0.28);
        this.tone(620, 290, 0.09, 0.035, 'square', 0.046);
        break;
      case 'win':
      case 'start':
        [147, 196, 220, 294].slice(0, cue === 'start' ? 3 : 4).forEach((note, index) => {
          this.tone(note, note * 0.98, 0.18, 0.11, 'triangle', index * 0.105);
          this.scuff(1200, 0.075, 0.09, index * 0.105);
        });
        break;
      case 'loss':
        this.tone(165, 53, 0.48, 0.16, 'triangle');
        this.scuff(900, 0.14, 0.11, 0.06);
        break;
      case 'select':
        this.scuff(2400, 0.045, 0.13);
        break;
    }
  }
}
