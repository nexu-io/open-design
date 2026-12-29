export class TrackAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      const c = this.context = new Audio();
      this.master = c.createGain();
      this.master.gain.value = 0;
      this.master.connect(c.destination);
      this.engine = c.createGain();
      this.engine.gain.value = 0;
      this.motorFilter = c.createBiquadFilter();
      this.motorFilter.type = 'lowpass';
      this.motorFilter.frequency.value = 330;
      this.motorFilter.Q.value = 1.5;
      this.motorFilter.connect(this.engine).connect(this.master);
      this.motor = ['sawtooth', 'triangle'].map((type, i) => {
        const oscillator = c.createOscillator();
        const trim = c.createGain();
        trim.gain.value = i === 0 ? 0.36 : 0.64;
        oscillator.type = type;
        oscillator.connect(trim).connect(this.motorFilter);
        oscillator.start();
        return oscillator;
      });
      const buffer = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      const noise = c.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      this.tires = c.createGain();
      this.tires.gain.value = 0;
      const tiresFilter = c.createBiquadFilter();
      tiresFilter.type = 'bandpass';
      tiresFilter.frequency.value = 1240;
      tiresFilter.Q.value = 0.75;
      noise.connect(tiresFilter).connect(this.tires).connect(this.master);
      noise.start();
    }
    this.context.resume().catch(() => {});
  }

  update(race, active) {
    if (!this.context) return;
    const t = this.context.currentTime;
    const driving = active && race.phase === 'playing';
    const rpm = 34 + race.speed * 1.45 + (race.boost ? 18 : 0);
    this.master.gain.setTargetAtTime(this.muted || !active ? 0 : 0.65, t, 0.04);
    this.motor[0].frequency.setTargetAtTime(rpm, t, 0.08);
    this.motor[1].frequency.setTargetAtTime(rpm * 0.505, t, 0.08);
    this.motorFilter.frequency.setTargetAtTime(210 + race.speed * 11, t, 0.12);
    this.engine.gain.setTargetAtTime(driving ? 0.17 : 0, t, 0.08);
    this.tires.gain.setTargetAtTime(driving ? race.scraping ? 0.25 : race.drifting ? 0.13 : 0.012 : 0, t, 0.07);
  }

  signal(kind) {
    if (!this.context || this.muted) return;
    const c = this.context;
    const phrases = {
      start: [175, 175, 349], score: [523, 784], boost: [190, 380, 680],
      lap: [392, 523, 659], win: [392, 494, 587, 784], loss: [233, 185, 110],
    };
    const notes = phrases[kind];
    if (!notes) return;
    notes.forEach((pitch, i) => {
      const at = c.currentTime + i * (kind === 'start' ? 0.09 : 0.065);
      const tone = c.createOscillator(), shape = c.createGain();
      tone.type = kind === 'boost' ? 'sawtooth' : 'triangle';
      tone.frequency.setValueAtTime(pitch, at);
      tone.frequency.exponentialRampToValueAtTime(pitch * (kind === 'boost' ? 1.55 : 0.98), at + 0.16);
      shape.gain.setValueAtTime(0.001, at);
      shape.gain.exponentialRampToValueAtTime(kind === 'boost' ? 0.045 : 0.15, at + 0.012);
      shape.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
      tone.connect(shape).connect(this.master);
      tone.start(at);
      tone.stop(at + 0.19);
    });
  }
}
