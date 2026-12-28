const NOTES = [392, 494, 587, 659, 784];

export class BlastAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      this.context = new Audio();
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : .52;
      this.master.connect(this.context.destination);
      this.noise = this.context.createBuffer(1, this.context.sampleRate * .55, this.context.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  }

  mute(value) {
    this.muted = value;
    if (this.context) this.master.gain.setTargetAtTime(value ? 0 : .52, this.context.currentTime, .025);
  }

  tone(from, to, length, volume, wave = 'sine', delay = 0) {
    const now = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator(), envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, now);
    oscillator.frequency.exponentialRampToValueAtTime(to, now + length);
    envelope.gain.setValueAtTime(.001, now);
    envelope.gain.exponentialRampToValueAtTime(volume, now + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, now + length);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(now);
    oscillator.stop(now + length + .01);
  }

  exhaust(length, volume, from, to) {
    const now = this.context.currentTime;
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = .7;
    filter.frequency.setValueAtTime(from, now);
    filter.frequency.exponentialRampToValueAtTime(to, now + length);
    envelope.gain.setValueAtTime(volume, now);
    envelope.gain.exponentialRampToValueAtTime(.001, now + length);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(now);
    source.stop(now + length);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const { type } = event;
    if (type === 'select') this.tone(640, 920, .055, .10, 'triangle');
    if (type === 'swap') this.tone(300, 540, .10, .08, 'triangle');
    if (type === 'reject') this.tone(260, 125, .16, .13, 'triangle');
    if (type === 'start') NOTES.slice(0, 4).forEach((n, i) => this.tone(n, n * 1.02, .20, .09, 'triangle', i * .065));
    if (type === 'clear') {
      const root = NOTES[Math.min(event.cascade - 1, NOTES.length - 1)];
      [1, 1.25, 1.5].forEach((ratio, i) => this.tone(root * ratio, root * ratio * 1.035, .16, .09, 'triangle', i * .032));
      if (event.cleared.length > 6) this.exhaust(.18, .14, 2350, 660);
    }
    if (type === 'craft') [1, 1.5, 2].forEach((ratio, i) => this.tone(540 * ratio, 630 * ratio, .23, .10, 'sine', i * .045));
    if (type === 'blast') {
      this.exhaust(.23, .14, event.kind === 'bomb' ? 1250 : 3800, 240);
      this.tone(120, 48, .25, .12, 'triangle');
    }
    if (type === 'combo') {
      this.exhaust(.48, .32, 3650, 145);
      this.tone(105, 39, .44, .33, 'triangle');
      if (event.kinds.includes('disco')) NOTES.forEach((n, i) => this.tone(n * 2, n * 1.8, .24, .07, 'sine', i * .046));
    }
    if (type === 'win' || type === 'loss') {
      const melody = type === 'win' ? [523, 659, 784, 1047] : [392, 330, 262];
      melody.forEach((n, i) => this.tone(n, n * .995, .33, .14, 'triangle', i * .125));
    }
  }
}
