export class SandAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    try {
      if (!this.context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .42;
        this.output.connect(this.context.destination);
        const rate = this.context.sampleRate;
        this.noise = this.context.createBuffer(1, Math.ceil(rate * .6), rate);
        const data = this.noise.getChannelData(0);
        let previous = 0;
        for (let i = 0; i < data.length; i++) {
          const next = Math.random() * 2 - 1;
          data[i] = next - previous * .58;
          previous = next;
        }
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.output.gain.setTargetAtTime(muted ? 0 : .42, this.context.currentTime, .02);
  }

  grain(time, duration, frequency, endFrequency, volume) {
    const { context } = this;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = .73;
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(endFrequency, time + duration);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, time + duration);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(time);
    source.stop(time + duration);
  }

  glass(time, frequency, duration, volume) {
    const { context } = this;
    for (const [ratio, weight, length] of [[1, 1, 1], [2.74, .22, .63], [4.11, .08, .35]]) {
      const end = time + duration * length;
      const voice = context.createOscillator();
      const envelope = context.createGain();
      voice.frequency.value = frequency * ratio;
      envelope.gain.setValueAtTime(.001, time);
      envelope.gain.exponentialRampToValueAtTime(volume * weight, time + .008);
      envelope.gain.exponentialRampToValueAtTime(.001, end);
      voice.connect(envelope).connect(this.output);
      voice.start(time);
      voice.stop(end);
    }
  }

  play(event) {
    if (!this.context || this.muted || this.context.state !== 'running') return;
    const time = this.context.currentTime + .006;
    if (event.type === 'drop') {
      this.grain(time, .16, 2500, 530, .17);
    } else if (event.type === 'impact') {
      this.grain(time, .21, 780, 190, .53);
      this.grain(time + .022, .25, 3800, 1100, .22);
      this.glass(time, 115 + event.piece.color * 17, .19, .17);
    } else if (event.type === 'clear') {
      this.grain(time, .46, 1350, 4800, .32);
      const root = 329.63 * 2 ** (Math.min(event.combo - 1, 4) / 6);
      [1, 1.25, 1.5, 2, 2.5].forEach((ratio, i) => this.glass(time + i * .048, root * ratio, .55, .23 - i * .024));
    } else if (event.type === 'victory') {
      [440, 554.37, 659.25, 880].forEach((note, i) => this.glass(time + .14 + i * .084, note, .51, .16));
    } else if (event.type === 'gameover') {
      this.grain(time, .33, 640, 140, .22);
      [246.94, 185, 123.47].forEach((note, i) => this.glass(time + .07 * i, note, .3, .115));
    } else if (event.type === 'start') {
      [392, 587.33, 783.99].forEach((note, i) => this.glass(time + .055 * i, note, .31, .13));
    }
  }
}
