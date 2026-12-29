const FUNDAMENTALS = { R: 392, S: 523.25, T: 440, I: 466.16, L: 587.33, M: 493.88 };

export class GardenAudio {
  enabled = true;

  unlock() {
    if (!this.enabled) return;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    try {
      this.context ||= new AudioEngine();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  partial(frequency, time, duration, volume, wave = 'sine', end = frequency) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    oscillator.connect(envelope).connect(this.context.destination);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  play(type, { flower = 'R', chain = 1 } = {}) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const time = this.context.currentTime + 0.008;
    const pitch = FUNDAMENTALS[flower];
    switch (type) {
      case 'lift':
        this.partial(pitch * 1.5, time, 0.09, 0.034, 'sine', pitch * 1.66);
        break;
      case 'plant':
        // A ceramic knock with a short, inharmonic rim resonance.
        this.partial(180, time, 0.11, 0.12, 'sine', 109);
        this.partial(pitch * 2.41, time, 0.1, 0.026);
        this.partial(pitch, time + 0.02, 0.16, 0.04, 'triangle');
        break;
      case 'reject':
        this.partial(174, time, 0.13, 0.055, 'triangle', 108);
        break;
      case 'match':
        // Staggered glass harmonics climb a pentatonic arpeggio with each bouquet.
        [1, 1.25, 1.5, 2].forEach((ratio, index) => {
          const note = pitch * ratio * 2 ** ((chain - 1) / 12);
          const onset = time + index * 0.045;
          this.partial(note, onset, 0.38, 0.07);
          this.partial(note * 2.81, onset, 0.21, 0.019);
        });
        break;
      case 'start':
      case 'win':
        (type === 'win' ? [392, 494, 587, 784, 988] : [294, 392, 587]).forEach((note, index) => {
          this.partial(note, time + index * 0.1, 0.43, 0.065, 'triangle');
          this.partial(note * 2, time + index * 0.1, 0.25, 0.024);
        });
        break;
      case 'loss':
        [392, 330, 262].forEach((note, index) => this.partial(note, time + index * 0.13, 0.36, 0.065));
        break;
    }
  }
}
