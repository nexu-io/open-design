const NOTES = [261.63, 329.63, 392, 523.25, 659.25, 783.99, 1046.5];

export class Audio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!this.context) {
      try {
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.master.gain.value = 0.48;
        this.master.connect(this.context.destination);
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(muted) {
    this.muted = muted;
    if (this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.48, this.context.currentTime, 0.02);
    }
  }

  pluck(frequency, time, duration, volume = 0.14) {
    const osc = this.context.createOscillator();
    const envelope = this.context.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(frequency * 1.07, time);
    osc.frequency.exponentialRampToValueAtTime(frequency, time + 0.036);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    osc.connect(envelope).connect(this.master);
    osc.start(time);
    osc.stop(time + duration + 0.01);
  }

  fizz(time, strength) {
    const duration = 0.135;
    const size = Math.ceil(this.context.sampleRate * duration);
    const noise = this.context.createBuffer(1, size, this.context.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < size; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / size) ** 3;
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2300, time);
    filter.frequency.exponentialRampToValueAtTime(650, time + duration);
    gain.gain.value = 0.3 + strength * 0.09;
    source.connect(filter).connect(gain).connect(this.master);
    source.start(time);
  }

  play(cue, event) {
    if (this.muted || !this.context || this.context.state === 'closed') return;
    const time = this.context.currentTime;
    if (cue === 'place') {
      if (!event.lineCount) {
        this.pluck(NOTES[event.placed.length % 4] * 0.5, time, 0.12, 0.15);
        this.pluck(900, time + 0.008, 0.036, 0.043);
        return;
      }
      this.fizz(time, event.lineCount);
      const root = Math.min(event.chain - 1, 2);
      for (let i = 0; i < Math.min(5, event.lineCount + 2); i++) {
        this.pluck(NOTES[root + i], time + i * 0.046, 0.3);
      }
    } else {
      const motifs = { start: [0, 2, 3], victory: [2, 3, 4, 6], gameover: [3, 1, 0], invalid: [0] };
      motifs[cue]?.forEach((note, i) => {
        this.pluck(NOTES[note] * (cue === 'invalid' ? 0.5 : 1), time + i * 0.085, 0.17, 0.11);
      });
    }
  }
}
