// Short felt plucks, ceramic overtones, and a soft kitten-like glide.
export class KittyAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      try {
        this.context = new Audio();
        this.bus = this.context.createGain();
        this.bus.gain.value = .36;
        this.bus.connect(this.context.destination);
      } catch { return; }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(value) {
    this.muted = value;
    if (this.bus) this.bus.gain.setTargetAtTime(value ? 0 : .36, this.context.currentTime, .018);
    if (!value) this.unlock();
  }

  note(freq, delay, length, volume, type = 'sine', end = freq) {
    const ctx = this.context;
    const at = ctx.currentTime + delay;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(freq, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    voice.connect(envelope).connect(this.bus);
    voice.start(at);
    voice.stop(at + length + .02);
    voice.onended = () => { voice.disconnect(); envelope.disconnect(); };
  }

  play(event, kind = 0, combo = 1) {
    if (this.muted || this.context?.state !== 'running') return;
    if (event === 'tile') {
      const tone = [329.63, 392, 440, 493.88, 523.25, 587.33, 659.25, 783.99][kind];
      this.note(tone * 1.07, 0, .13, .17, 'triangle', tone);
      this.note(tone * 2.02, .012, .08, .037);
    } else if (event === 'trio' || event === 'win') {
      const tune = event === 'win' ? [1, 1.25, 1.5, 2, 2.5] : [1, 1.25, 1.5];
      const base = 392 * 2 ** (Math.min(combo - 1, 5) / 12);
      for (const [i, ratio] of tune.entries()) {
        const freq = base * ratio;
        this.note(freq, .05 + i * .068, .32, .14);
        this.note(freq * 2.74, .05 + i * .068, .105, .035);
      }
    } else if (event === 'loss') {
      this.note(307, .045, .29, .11, 'triangle', 232);
      this.note(241, .13, .25, .09, 'sine', 174);
    } else if (event === 'hint' || event === 'undo') {
      this.note(event === 'hint' ? 652 : 455, 0, .16, .12, 'sine', event === 'hint' ? 784 : 355);
    } else if (event === 'start') {
      this.note(415, 0, .16, .12, 'triangle', 543);
      this.note(660, .1, .22, .1, 'sine', 620);
    }
  }
}
