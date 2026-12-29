const bambooNotes = [392, 440, 523.25, 587.33, 659.25, 783.99];

export class GardenAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    try {
      if (!this.context) this.context = new AudioEngine();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The game remains playable if the browser cannot open an audio device.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.bus) this.bus.gain.value = muted ? 0 : 0.46;
  }

  strike(frequency, delay, duration, energy, ratios) {
    const audio = this.context;
    const at = audio.currentTime + delay;
    if (!this.bus) {
      this.bus = audio.createGain();
      this.bus.gain.value = 0.46;
      this.bus.connect(audio.destination);
    }
    ratios.forEach(([ratio, strength, decay]) => {
      const voice = audio.createOscillator();
      const envelope = audio.createGain();
      voice.frequency.setValueAtTime(frequency * ratio, at);
      voice.frequency.exponentialRampToValueAtTime(frequency * ratio * 0.985, at + duration);
      envelope.gain.setValueAtTime(0.0001, at);
      envelope.gain.exponentialRampToValueAtTime(energy * strength, at + 0.004);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration * decay);
      voice.connect(envelope).connect(this.bus);
      voice.start(at);
      voice.stop(at + duration + 0.01);
    });
  }

  play({ type, index = 0, combo = 1 }) {
    if (this.muted || !this.context) return;
    const bamboo = [[1, 1, 1], [2.76, .20, .31], [5.4, .14, .12]];
    const porcelain = [[1, 1, 1], [2.01, .21, .58], [3.98, .12, .32]];
    const knock = [[1, 1, 1], [1.55, .52, .55], [4.1, .23, .18]];
    if (type === 'tap') this.strike(bambooNotes[index], 0, .17, .21, bamboo);
    if (type === 'undo') this.strike(293.66, 0, .11, .12, knock);
    if (type === 'miss' || type === 'loss') {
      this.strike(196, 0, .18, .19, knock);
      this.strike(146.83, .10, .25, .13, knock);
    }
    if (type === 'start' || type === 'hint') {
      this.strike(type === 'hint' ? 659.25 : 392, 0, .33, .15, bamboo);
      this.strike(783.99, .09, .36, .12, porcelain);
    }
    if (type === 'match') {
      const octave = combo > 2 ? 2 : 1;
      [0, 2, 4, 5].forEach((note, step) =>
        this.strike(bambooNotes[note] * octave, step * .077, .34, .15, porcelain));
    }
    if (type === 'win') {
      this.strike(523.25, .34, .55, .15, porcelain);
      this.strike(1046.5, .46, .62, .13, porcelain);
    }
  }
}
