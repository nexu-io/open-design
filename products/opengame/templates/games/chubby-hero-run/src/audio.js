// Bell, reed and soft drum voices share one output bus.
export class QuestAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context || this.muted) return;
    if (!this.context) {
      this.context = new Context();
      this.bus = this.context.createGain();
      this.bus.gain.value = 0.25;
      this.bus.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.bus) this.bus.gain.setTargetAtTime(muted ? 0 : 0.25, this.context.currentTime, 0.025);
    if (!muted) this.unlock();
  }

  tone(pitch, end, duration, volume, waveform = 'sine', delay = 0) {
    const start = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(pitch, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + duration * 0.78);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + Math.min(0.017, duration * 0.23));
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(envelope);
    envelope.connect(this.bus);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.015);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  play(event, combo = 1) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    switch (event) {
      case 'coin': {
        const note = [587.33, 739.99, 880, 987.77, 1174.66][Math.min(4, Math.max(0, combo - 1))];
        this.tone(note, note, 0.2, 0.17, 'triangle');
        this.tone(note * 2, note * 2.01, 0.1, 0.075, 'sine', 0.025);
        break;
      }
      case 'select': this.tone(411, 557, 0.085, 0.11, 'triangle'); break;
      case 'jump': this.tone(145, 355, 0.17, 0.115, 'triangle'); break;
      case 'spring':
        this.tone(188, 685, 0.24, 0.18, 'triangle');
        this.tone(392, 1046, 0.23, 0.077, 'sine', 0.07);
        break;
      case 'land': this.tone(112, 56, 0.11, 0.13); break;
      case 'stomp':
        this.tone(197, 52, 0.18, 0.18, 'triangle');
        this.tone(496, 797, 0.15, 0.09, 'triangle', 0.06);
        break;
      case 'hurt':
        this.tone(243, 85, 0.29, 0.19, 'triangle');
        this.tone(147, 56, 0.24, 0.085, 'sine', 0.039);
        break;
      case 'start':
      case 'win':
      case 'lose': {
        const notes = event === 'win' ? [392, 523.25, 659.25, 783.99, 1046.5]
          : event === 'start' ? [392, 523.25, 659.25] : [329.63, 293.66, 196];
        notes.forEach((note, i) => {
          this.tone(note, note, 0.29, 0.14, 'triangle', i * 0.09);
          this.tone(note / 2, note / 2, 0.22, 0.11, 'sine', i * 0.09 + 0.03);
        });
        break;
      }
    }
  }
}
