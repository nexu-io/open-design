const chord = [392, 494, 587, 784];

export class FlightAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      const AudioClass = window.AudioContext ?? window.webkitAudioContext;
      if (!AudioClass) return;
      if (!this.ctx) {
        this.ctx = new AudioClass();
        this.bus = this.ctx.createGain();
        this.bus.gain.value = 0.27;
        this.bus.connect(this.ctx.destination);
        const samples = this.ctx.sampleRate * 0.32;
        this.noise = this.ctx.createBuffer(1, samples, this.ctx.sampleRate);
        const wave = this.noise.getChannelData(0);
        for (let i = 0; i < wave.length; i++) wave[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.bus) this.bus.gain.setTargetAtTime(this.enabled ? 0.27 : 0, this.ctx.currentTime, 0.02);
    if (this.enabled) { this.unlock(); this.play('arm'); }
  }

  tone(from, to, duration, volume, delay = 0, wave = 'sine') {
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + duration);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(gain).connect(this.bus);
    osc.start(t); osc.stop(t + duration + 0.01);
  }

  air(from, to, duration, volume, delay = 0) {
    const t = this.ctx.currentTime + delay;
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + duration);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    source.connect(filter).connect(gain).connect(this.bus);
    source.start(t, 0, duration);
  }

  play(type, event = {}) {
    if (!this.enabled || this.ctx?.state !== 'running') return;
    switch (type) {
      case 'roll':
        for (let i = 0; i < 5; i++) {
          this.air(3300 - 330 * i, 680, 0.055, 0.2 - i * 0.022, 0.015 * i * i);
          this.tone(170 + 19 * i, 100, 0.045, 0.08, 0.015 * i * i, 'triangle');
        }
        break;
      case 'dice':
        this.tone(246, 152, 0.09, 0.14, 0, 'triangle');
        break;
      case 'arm':
        this.tone(625, 930, 0.115, 0.08, 0, 'triangle');
        break;
      case 'move':
        this.air(event.card ? 900 : 550, event.card ? 2700 : 1220, 0.26, 0.13);
        this.tone(event.side ? 137 : 182, event.card ? 540 : 280, 0.27, 0.085, 0, 'triangle');
        if (event.home || event.charge) chord.slice(0, event.home ? 4 : 2)
          .forEach((note, i) => this.tone(note, note, 0.23, 0.1, 0.24 + i * 0.065));
        break;
      case 'hit':
        this.air(1800, 230, 0.28, 0.38);
        this.tone(123, 40, 0.29, 0.26, 0, 'triangle');
        break;
      case 'block':
        this.tone(1160, 620, 0.22, 0.09);
        this.tone(1500, 880, 0.13, 0.06);
        break;
      case 'win':
        [...chord, 988].forEach((note, i) => this.tone(note, note, 0.36, 0.15, i * 0.12, 'triangle'));
        break;
      case 'loss':
        [392, 311, 196].forEach((note, i) => this.tone(note, note * 0.94, 0.34, 0.13, i * 0.15, 'triangle'));
        break;
    }
  }
}
