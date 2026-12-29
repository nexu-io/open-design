// The roll is a filtered motor, and track accents use short steel-like partials.
export class RollAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    try {
      if (!this.context) {
        const c = this.context = new AudioEngine();
        this.out = c.createGain();
        this.out.gain.value = .32;
        this.out.connect(c.destination);
        this.motor = c.createOscillator();
        this.motor.type = 'triangle';
        this.filter = c.createBiquadFilter();
        this.filter.type = 'lowpass';
        this.rumble = c.createGain();
        this.rumble.gain.value = 0;
        this.motor.connect(this.filter).connect(this.rumble).connect(this.out);
        this.motor.start();
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The arcade remains playable when audio output is unavailable.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.out) this.out.gain.setTargetAtTime(muted ? 0 : .32, this.context.currentTime, .02);
  }

  roll(game) {
    if (!this.rumble) return;
    const t = this.context.currentTime;
    const rolling = game.phase === 'playing';
    this.motor.frequency.setTargetAtTime(25 + game.level.speed * 3 + Math.sin(game.z * 5) * 5, t, .045);
    this.filter.frequency.setTargetAtTime(game.height > .1 ? 110 : 225, t, .04);
    this.rumble.gain.setTargetAtTime(rolling ? .16 - game.height * .1 : 0, t, .04);
  }

  sweep(from, to, duration, level, shape = 'sine', delay = 0) {
    const c = this.context;
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    const env = c.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + duration);
    env.gain.setValueAtTime(.001, t);
    env.gain.linearRampToValueAtTime(level, t + .014);
    env.gain.exponentialRampToValueAtTime(.001, t + duration);
    osc.connect(env).connect(this.out);
    osc.start(t);
    osc.stop(t + duration);
  }

  play(event) {
    if (this.context?.state !== 'running' || this.muted) return;
    switch (event.type) {
      case 'start':
        this.sweep(80, 248, .35, .23, 'triangle');
        break;
      case 'armed':
        this.sweep(880, 690, .075, .12);
        break;
      case 'turn':
        this.sweep(195, 470, .13, .24, 'triangle');
        this.sweep(730, 260, .09, .10);
        break;
      case 'jump':
        this.sweep(150, 540, .26, .29);
        this.sweep(397, 1428, .21, .11, 'triangle');
        break;
      case 'clear': {
        const root = 370 * 2 ** (Math.min(event.combo, 12) / 12);
        this.sweep(root, root * .99, .18, .24);
        if (event.perfect) this.sweep(root * 1.5, root * 1.48, .23, .17, 'sine', .05);
        break;
      }
      case 'fall':
        this.sweep(150, 36, .45, .33, 'sawtooth');
        this.sweep(520, 65, .27, .20);
        break;
      case 'finish':
        [392, 494, 587, 784].forEach((note, i) => this.sweep(note, note * .997, .46, .23, 'triangle', i * .095));
        break;
    }
  }
}
