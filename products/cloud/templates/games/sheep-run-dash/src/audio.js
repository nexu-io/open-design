export class PastureAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (!this.context) {
      const AudioEngine = window.AudioContext || window.webkitAudioContext;
      if (!AudioEngine) return;
      this.context = new AudioEngine();
      this.bus = this.context.createGain();
      this.bus.gain.value = this.muted ? 0 : 0.34;
      this.bus.connect(this.context.destination);
      const length = Math.ceil(this.context.sampleRate * 0.23);
      this.rustle = this.context.createBuffer(1, length, this.context.sampleRate);
      const samples = this.rustle.getChannelData(0);
      for (let i = 0; i < length; i += 1) samples[i] = (Math.random() * 2 - 1) * (1 - i / length);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(muted) {
    this.muted = muted;
    if (this.context) this.bus.gain.setTargetAtTime(muted ? 0 : 0.34, this.context.currentTime, 0.025);
  }

  tone(time, from, to, duration, type, strength) {
    const osc = this.context.createOscillator();
    const gain = this.context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + duration);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.exponentialRampToValueAtTime(strength, time + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    osc.connect(gain).connect(this.bus);
    osc.start(time);
    osc.stop(time + duration + 0.01);
  }

  brush(time, frequency, strength) {
    const noise = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    noise.buffer = this.rustle;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 0.8;
    gain.gain.setValueAtTime(strength, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    noise.connect(filter).connect(gain).connect(this.bus);
    noise.start(time);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    switch (event.type) {
      case 'jump':
        this.tone(now, event.air ? 420 : 235, event.air ? 820 : 490, 0.15, 'sine', 0.25);
        this.brush(now, event.air ? 2400 : 1100, 0.13);
        break;
      case 'land':
        this.tone(now, 105, 57, 0.095, 'sine', 0.14);
        this.brush(now, 660, 0.17);
        break;
      case 'clover': {
        const scale = [587, 659, 784, 880, 988, 1175];
        const note = scale[(event.combo - 1) % scale.length];
        this.tone(now, note, note, 0.16, 'sine', 0.24);
        this.tone(now + 0.027, note * 2.01, note * 2, 0.11, 'sine', 0.09);
        break;
      }
      case 'hit':
        this.tone(now, 210, 63, 0.29, 'triangle', 0.28);
        this.brush(now, 420, 0.37);
        break;
      case 'start':
      case 'finish': {
        const notes = event.type === 'start' ? [392, 523, 659] : [523, 659, 784, 1047, 1319];
        notes.forEach((note, i) => this.tone(now + i * 0.085, note, note, 0.21, 'triangle', 0.19));
        break;
      }
    }
  }
}
