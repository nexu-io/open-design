const SONG = {
  start: [62, 66, 69, 74], plant: [62, 69], harvest: [74, 78, 81],
  fish: [69, 65, 62], cook: [66, 71], cooked: [69, 73, 76],
  deliver: [67, 71, 74, 79], decorate: [74, 79, 83], win: [62, 69, 74, 78, 81, 86],
  loss: [74, 69, 66, 62], hint: [57],
};
const hz = note => 440 * 2 ** ((note - 69) / 12);

export class BayAudio {
  constructor(muted) {
    this.muted = muted;
  }

  unlock() {
    try {
      if (!this.context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        const audio = this.context = new Audio();
        this.master = audio.createGain();
        this.master.gain.value = this.muted ? 0 : .55;
        this.master.connect(audio.destination);
        this.surf();
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  surf() {
    const audio = this.context;
    const buffer = audio.createBuffer(1, audio.sampleRate * 3, audio.sampleRate);
    const data = buffer.getChannelData(0);
    let smooth = 0;
    for (let i = 0; i < data.length; i += 1) {
      smooth = .95 * smooth + .05 * (Math.random() * 2 - 1);
      data[i] = smooth;
    }
    const waves = audio.createBufferSource();
    waves.buffer = buffer;
    waves.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 630;
    const shore = audio.createGain();
    shore.gain.value = .065;
    const tide = audio.createOscillator();
    const depth = audio.createGain();
    tide.frequency.value = .18;
    depth.gain.value = .039;
    waves.connect(filter).connect(shore).connect(this.master);
    tide.connect(depth).connect(shore.gain);
    waves.start();
    tide.start();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.master.gain.setTargetAtTime(muted ? 0 : .55, this.context.currentTime, .035);
  }

  play(kind) {
    if (this.muted || this.context?.state !== 'running' || !SONG[kind]) return;
    const audio = this.context;
    const festive = ['deliver', 'win', 'decorate', 'start'].includes(kind);
    const start = audio.currentTime + .007;
    SONG[kind].forEach((note, index) => {
      const time = start + index * (festive ? .104 : .071);
      const length = festive ? .55 : .24;
      const body = audio.createOscillator();
      const overtone = audio.createOscillator();
      const ring = audio.createGain();
      const envelope = audio.createGain();
      body.type = 'sine';
      body.frequency.setValueAtTime(hz(note) * (kind === 'fish' ? 1.32 : 1.01), time);
      body.frequency.exponentialRampToValueAtTime(hz(note), time + .08);
      overtone.type = 'sine';
      overtone.frequency.value = hz(note) * (kind === 'plant' ? 2.76 : 2.01);
      ring.gain.setValueAtTime(.28, time);
      ring.gain.exponentialRampToValueAtTime(.01, time + .14);
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(kind === 'hint' ? .035 : .17, time + .009);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
      body.connect(envelope);
      overtone.connect(ring).connect(envelope);
      envelope.connect(this.master);
      for (const voice of [body, overtone]) {
        voice.start(time);
        voice.stop(time + length + .01);
      }
    });
  }
}
