const MATERIAL_PITCH = { a: 490, b: 410, c: 355, d: 590, e: 520, f: 660, g: 380, h: 740 };

export class TrayAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.context) {
        const Audio = window.AudioContext ?? window.webkitAudioContext;
        if (!Audio) return;
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .52;
        const compressor = this.context.createDynamicsCompressor();
        compressor.threshold.value = -17;
        this.output.connect(compressor).connect(this.context.destination);
        this.noise = this.context.createBuffer(1, Math.round(this.context.sampleRate * .075), this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.context) this.output.gain.setTargetAtTime(enabled ? .52 : 0, this.context.currentTime, .015);
  }

  resonance(at, frequency, bend, duration, volume, shape = 'sine') {
    const tone = this.context.createOscillator();
    const envelope = this.context.createGain();
    tone.type = shape;
    tone.frequency.setValueAtTime(frequency, at);
    tone.frequency.exponentialRampToValueAtTime(frequency * bend, at + duration * .6);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .007);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    tone.connect(envelope).connect(this.output);
    tone.start(at);
    tone.stop(at + duration + .01);
  }

  contact(at, frequency, volume) {
    const tap = this.context.createBufferSource();
    const band = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    tap.buffer = this.noise;
    band.type = 'bandpass';
    band.frequency.value = frequency;
    band.Q.value = .9;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + .044);
    tap.connect(band).connect(envelope).connect(this.output);
    tap.start(at);
    tap.stop(at + .05);
  }

  play({ type, kind, combo, cleared }) {
    if (!this.enabled || !this.context) return;
    const now = this.context.currentTime + .008;
    const pitch = MATERIAL_PITCH[kind];
    if (type === 'pick') {
      this.contact(now, 2600, .08);
      this.resonance(now, pitch, .68, .087, .13, 'triangle');
    } else if (type === 'match') {
      const at = now + .075;
      const root = 392 * 2 ** (Math.min(combo - 1, 7) / 12);
      this.contact(at, 3500, .16);
      this.resonance(at, 215, .39, .13, .31, 'triangle');
      this.resonance(at + .014, root * 2, .99, .3, .15);
      this.resonance(at + .055, root * 3, .99, .27, .085);
      if (cleared) {
        for (const [i, ratio] of [1, 1.25, 1.5, 2].entries()) {
          this.resonance(at + .18 + i*.08, 523.25*ratio, .998, .48, .11);
        }
      }
    } else if (type === 'undo' || type === 'full') {
      this.contact(now, type === 'undo' ? 1950 : 980, .075);
      this.resonance(now, pitch ?? 165, .82, .115, .115);
    } else if (type === 'start') {
      this.resonance(now, 523.25, .995, .23, .12);
      this.resonance(now + .066, 783.99, .998, .32, .12);
    }
  }
}
