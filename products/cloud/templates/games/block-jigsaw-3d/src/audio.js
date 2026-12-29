export class PuzzleAudio {
  enabled = true;

  wake() {
    if (!this.enabled) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The puzzle is playable without a sound device.
    }
  }

  tone(type, from, to, volume, duration, delay = 0) {
    const ctx = this.context;
    if (!this.enabled || ctx?.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const voice = ctx.createOscillator();
    const amp = ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, t);
    voice.frequency.exponentialRampToValueAtTime(to, t + duration * .78);
    amp.gain.setValueAtTime(.0001, t);
    amp.gain.exponentialRampToValueAtTime(volume, t + .008);
    amp.gain.exponentialRampToValueAtTime(.0001, t + duration);
    voice.connect(amp).connect(ctx.destination);
    voice.start(t);
    voice.stop(t + duration);
    voice.onended = () => { voice.disconnect(); amp.disconnect(); };
  }

  play(event, streak = 1) {
    if (event === 'fit') {
      const note = [392, 440, 523.25, 659.25][streak - 1];
      this.tone('triangle', 178, 78, .16, .075);
      this.tone('sine', note * 2.02, note * 2, .065, .24, .018);
      this.tone('sine', note * 3, note * 3, .027, .14, .036);
    } else if (event === 'win') {
      [523.25, 659.25, 783.99, 1046.5].forEach((note, i) => {
        this.tone('sine', note, note * .998, .081, .46, i * .10);
        this.tone('triangle', note * 2, note * 2, .018, .22, i * .10);
      });
    } else if (event === 'reject') {
      this.tone('triangle', 164, 89, .085, .13);
      this.tone('sine', 222, 151, .048, .09, .065);
    } else {
      this.tone('triangle', 450, 245, .055, .065);
      this.tone('sine', 770, 795, .022, .055, .03);
    }
  }
}
