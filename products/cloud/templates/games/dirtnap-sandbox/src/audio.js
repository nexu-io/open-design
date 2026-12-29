export class TerrainAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!this.context) {
        this.context = new AudioContext();
        this.bus = this.context.createGain();
        this.bus.gain.value = 0.58;
        this.bus.connect(this.context.destination);
        this.grit = this.context.createBuffer(1, this.context.sampleRate * 0.24, this.context.sampleRate);
        const samples = this.grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.muted = true;
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.bus) this.bus.gain.setTargetAtTime(this.muted ? 0 : 0.58, this.context.currentTime, 0.018);
    return this.muted;
  }

  tone(time, from, to, duration, volume, type = 'sine') {
    const voice = this.context.createOscillator();
    const amp = this.context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, time);
    voice.frequency.exponentialRampToValueAtTime(to, time + duration);
    amp.gain.setValueAtTime(0.001, time);
    amp.gain.exponentialRampToValueAtTime(volume, time + 0.009);
    amp.gain.exponentialRampToValueAtTime(0.001, time + duration);
    voice.connect(amp).connect(this.bus);
    voice.start(time);
    voice.stop(time + duration);
  }

  texture(time, high, low, length, volume) {
    const noise = this.context.createBufferSource();
    const band = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    noise.buffer = this.grit;
    band.type = 'bandpass';
    band.Q.value = 0.85;
    band.frequency.setValueAtTime(high, time);
    band.frequency.exponentialRampToValueAtTime(low, time + length);
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + length);
    noise.connect(band).connect(gain).connect(this.bus);
    noise.start(time);
    noise.stop(time + length);
  }

  play(tool, combo = 1) {
    if (this.muted || !this.context || this.context.state !== 'running') return;
    const now = this.context.currentTime;
    const lift = 1 + combo * 0.035;
    if (tool === 'dig') {
      this.texture(now, 950, 190, 0.18, 0.24);
      this.tone(now, 115 * lift, 54, 0.13, 0.2, 'triangle');
    } else if (tool === 'build') {
      this.tone(now, 116, 65, 0.18, 0.23, 'triangle');
      this.tone(now + 0.035, 294 * lift, 134, 0.11, 0.09);
      this.texture(now, 440, 180, 0.09, 0.12);
    } else if (tool === 'water') {
      this.texture(now, 2400, 690, 0.19, 0.13);
      for (let n = 0; n < 3; n++) this.tone(now + n * 0.038, 290 + n * 60, 610 + n * 89, 0.085, 0.09);
    } else if (tool === 'spawn') {
      this.tone(now, 420, 980 * lift, 0.085, 0.17, 'triangle');
      this.tone(now + 0.075, 850, 490, 0.17, 0.12);
    } else if (tool === 'win') {
      [392, 494, 587, 784].forEach((note, n) => this.tone(now + n * 0.105, note, note * 0.997, 0.42, 0.13, 'triangle'));
    }
  }
}
