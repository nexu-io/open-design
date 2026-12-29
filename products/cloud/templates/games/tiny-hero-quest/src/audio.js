// Plucked dulcimer, brass rune bells and filtered impacts for the dungeon.
const MOTIFS = {
  start: [[55, 62, 67, 69], 0.075, 0.18, 0.075],
  rune: [[74, 81, 86, 90], 0.055, 0.26, 0.085],
  chest: [[60, 67, 72, 76, 84], 0.055, 0.31, 0.086],
  checkpoint: [[60, 67, 72], 0.09, 0.2, 0.048],
  win: [[60, 65, 69, 72, 77, 84], 0.093, 0.4, 0.088],
  loss: [[52, 48, 45, 40], 0.12, 0.3, 0.068],
};
const AMBIENT = [
  [45, 52, 57, 60, 55, 52, 48, 52],
  [41, 48, 53, 57, 55, 53, 48, 55],
  [43, 50, 55, 59, 57, 55, 50, 55],
];

export class DungeonAudio {
  constructor() {
    this.muted = false;
    this.beat = 0;
    this.nextBeat = 0;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || this.muted) return;
    if (!this.context) {
      const context = this.context = new Audio();
      this.master = context.createGain();
      this.master.gain.value = 0.52;
      this.master.connect(context.destination);
      this.noise = context.createBuffer(1, Math.ceil(context.sampleRate * 0.3), context.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.master.gain.setTargetAtTime(muted ? 0 : 0.52, this.context.currentTime, 0.018);
    if (!muted) this.unlock();
  }

  tone(from, to, time, duration, volume, wave = 'triangle') {
    const context = this.context;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + duration);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + duration + 0.01);
  }

  bell(note, time, duration, volume) {
    const hz = 440 * 2 ** ((note - 69) / 12);
    this.tone(hz, hz, time, duration, volume);
    this.tone(hz * 2.76, hz * 2.72, time, duration * 0.46, volume * 0.31, 'sine');
  }

  grit(time, duration, volume, high, low) {
    const context = this.context;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(high, time);
    filter.frequency.exponentialRampToValueAtTime(low, time + duration);
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(time);
    source.stop(time + duration);
  }

  play(type) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    const motif = MOTIFS[type];
    if (motif) {
      const [notes, spacing, duration, volume] = motif;
      notes.forEach((note, i) => this.bell(note, t + i * spacing, duration, volume));
      return;
    }
    switch (type) {
      case 'jump': this.tone(195, 468, t, 0.14, 0.07); break;
      case 'land': this.grit(t, 0.08, 0.07, 680, 130); break;
      case 'swing': this.grit(t, 0.17, 0.19, 3100, 450); this.tone(960, 205, t, 0.11, 0.035, 'sine'); break;
      case 'hit': this.grit(t, 0.095, 0.22, 1420, 460); this.bell(66, t, 0.095, 0.055); break;
      case 'slime': this.tone(435, 66, t, 0.22, 0.15, 'sine'); this.grit(t, 0.15, 0.14, 780, 270); break;
      case 'hurt': this.tone(160, 64, t, 0.21, 0.12, 'sawtooth'); this.grit(t, 0.09, 0.16, 950, 300); break;
    }
  }

  score(playing) {
    if (this.muted || this.context?.state !== 'running') return;
    const time = this.context.currentTime;
    if (!playing) {
      this.beat = 0;
      this.nextBeat = time + 0.45;
      return;
    }
    if (time < this.nextBeat) return;
    const chord = AMBIENT[Math.floor(this.beat / 8) % AMBIENT.length];
    const beat = this.beat % 8;
    if (beat === 0) this.bell(chord[0] - 12, time, 1.15, 0.035);
    this.bell(chord[beat], time, beat % 2 ? 0.27 : 0.44, beat % 2 ? 0.019 : 0.027);
    this.beat++;
    this.nextBeat = time + 0.33;
  }
}
