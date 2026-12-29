export class RinkAudio {
  constructor() {
    this.enabled = true;
    this.last = {};
  }

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.master = this.context.createGain();
        this.master.gain.value = .56;
        this.master.connect(this.context.destination);
        const length = Math.ceil(this.context.sampleRate * .065);
        this.air = this.context.createBuffer(1, length, this.context.sampleRate);
        const samples = this.air.getChannelData(0);
        for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / length);
      }
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
    } catch {
      return;
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.master) this.master.gain.value = enabled ? .56 : 0;
  }

  tone(time, type, from, to, duration, volume) {
    const context = this.context;
    const osc = context.createOscillator();
    const env = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + duration);
    env.gain.setValueAtTime(.001, time);
    env.gain.exponentialRampToValueAtTime(volume, time + .004);
    env.gain.exponentialRampToValueAtTime(.001, time + duration);
    osc.connect(env).connect(this.master);
    osc.start(time);
    osc.stop(time + duration);
  }

  scrape(time, frequency, volume) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const env = this.context.createGain();
    source.buffer = this.air;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 1.7;
    env.gain.value = volume;
    source.connect(filter).connect(env).connect(this.master);
    source.start(time);
  }

  play({ type, side, power = .55 }) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    if (t - (this.last[type] ?? -1) < .045) return;
    this.last[type] = t;
    if (type === 'hit') {
      this.scrape(t, 1800 + power * 1800, .20 + power * .35);
      this.tone(t, 'triangle', 265 + power * 190, 115, .052, .20 + power * .12);
      this.tone(t, 'sine', 1350, 685, .036, .095);
    } else if (type === 'rail') {
      this.scrape(t, 2900, .15 + power * .2);
      this.tone(t, 'triangle', 830, 462, .042, .082 + power * .07);
    } else if (type === 'serve') {
      this.tone(t, 'sine', 460, 630, .088, .13);
      this.scrape(t + .02, 1100, .13);
    } else if (type === 'goal') {
      this.tone(t, 'triangle', 145, 54, .23, .31);
      this.scrape(t, 835, .27);
      const chime = side === 'player' ? [392, 523, 659, 784] : [349, 294, 196];
      chime.forEach((note, i) => this.tone(t + .075 * i, 'triangle', note, note * .985, .24, .17));
    } else if (type === 'select') {
      this.tone(t, 'sine', 335, 446, .055, .11);
    }
  }
}
