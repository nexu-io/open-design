// Rounded hydrophone-like chirps, bubbles, and low predator calls.
const BITE_NOTES = [622, 740, 831, 988, 1109];

export class ReefAudio {
  constructor() {
    this.muted = false;
    this.bites = 0;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .37;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  mute(value) {
    this.muted = value;
    if (this.context) this.output.gain.setTargetAtTime(value ? 0 : .37, this.context.currentTime, .02);
  }

  tone(start, duration, from, to, level, type = 'sine', filterHz = 1400) {
    const audio = this.context;
    const at = audio.currentTime + start;
    const end = at + duration;
    const source = audio.createOscillator();
    const filter = audio.createBiquadFilter();
    const envelope = audio.createGain();
    source.type = type;
    source.frequency.setValueAtTime(from, at);
    source.frequency.exponentialRampToValueAtTime(to, end);
    filter.type = 'lowpass';
    filter.frequency.value = filterHz;
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(level, at + Math.min(.035, duration * .26));
    envelope.gain.exponentialRampToValueAtTime(.001, end);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(at);
    source.stop(end);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      envelope.disconnect();
    };
  }

  play(type) {
    if (this.muted || this.context?.state !== 'running') return;
    if (type === 'bite') {
      const note = BITE_NOTES[this.bites++ % BITE_NOTES.length];
      this.tone(0, .09, 205, 97, .22, 'triangle', 720);
      this.tone(.021, .14, note, note * 1.32, .13);
      return;
    }
    if (type === 'boost') {
      this.tone(0, .29, 105, 515, .2, 'triangle', 720);
      this.tone(.04, .19, 262, 740, .09);
      return;
    }
    if (type === 'hit' || type === 'boss') {
      this.tone(0, type === 'boss' ? .58 : .3, 145, 44, .29, 'triangle', 360);
      this.tone(.04, .26, 96, 51, .15, 'sawtooth', 220);
      return;
    }
    const chimes = {
      stage: [330, 440, 660],
      pickup: [660, 880, 1050],
      open: [470, 625],
      clear: [392, 494, 587, 784, 988, 1174],
    };
    chimes[type]?.forEach((note, i) => {
      const delay = i * .072;
      this.tone(delay, .28, note, note * .996, .14);
      this.tone(delay + .035, .21, note * 2.01, note * 2, .035);
    });
  }
}
