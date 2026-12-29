const SOUND = {
  launch: [350, 660, 0.11, 'triangle', 0.10],
  wall: [250, 192, 0.055, 'sine', 0.07],
  paddle: [290, 510, 0.075, 'triangle', 0.12],
  armor: [436, 290, 0.09, 'square', 0.042],
  bumper: [490, 252, 0.08, 'triangle', 0.11],
  lose: [295, 74, 0.32, 'triangle', 0.13],
};
const PENTATONIC = [0, 3, 5, 7, 10];
const MELODY = [0, null, 7, 12, 3, null, 7, 15, -2, null, 5, 10, 2, null, 5, 14];

export class GameAudio {
  constructor() {
    this.context = null;
    this.muted = false;
    this.musicOn = false;
    this.nextBeat = 0;
    this.beat = 0;
  }

  unlock() {
    try {
      if (!this.context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.context = new Audio();
        this.master = this.context.createGain();
        this.music = this.context.createGain();
        this.master.gain.value = this.muted ? 0 : 0.65;
        this.music.gain.value = this.musicOn ? 0.55 : 0;
        this.music.connect(this.master);
        this.compressor = this.context.createDynamicsCompressor();
        this.compressor.threshold.value = -16;
        this.master.connect(this.compressor);
        this.compressor.connect(this.context.destination);
        const frames = Math.ceil(this.context.sampleRate * .24);
        this.noise = this.context.createBuffer(1, frames, this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < frames; i += 1) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended' || this.context.state === 'interrupted') {
        this.context.resume().catch(() => {});
      }
    } catch {
      this.context = null;
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.context) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.65, this.context.currentTime, 0.025);
    return this.muted;
  }

  tone(from, to, length, wave, volume, time, destination) {
    const osc = this.context.createOscillator();
    const gain = this.context.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + length);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + Math.min(0.008, length / 3));
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(time);
    osc.stop(time + length + 0.014);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  blast(time) {
    this.tone(116, 33, .33, 'sine', .29, time, this.master);
    this.tone(91, 43, .19, 'triangle', .13, time, this.master);
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    source.buffer = this.noise;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2500, time);
    filter.frequency.exponentialRampToValueAtTime(185, time + .2);
    envelope.gain.setValueAtTime(.14, time);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + .22);
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(this.master);
    source.start(time);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      envelope.disconnect();
    };
  }

  play(events) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const types = new Set(events.map((event) => event.type));
    const hits = events.filter((event) => event.combo);
    const lastNotes = hits.slice(-4);
    lastNotes.forEach(({ combo, type }, index) => {
      const degree = Math.min(combo - 1, 14);
      const note = PENTATONIC[degree % PENTATONIC.length] + 12 * Math.floor(degree / PENTATONIC.length);
      const hz = 349.23 * 2 ** (note / 12);
      const time = now + index * .024;
      this.tone(hz, hz * 1.006, .135, 'triangle', .12, time, this.master);
      this.tone(hz * 2, hz * 1.98, .051, 'square', .024, time, this.master);
      if (type === 'armorBreak') this.tone(920, 245, .12, 'square', .044, time, this.master);
    });
    for (const type of types) {
      if (type === 'blast') this.blast(now);
      else if (type === 'laser') {
        this.tone(1580, 195, .09, 'square', .041, now, this.master);
        this.tone(710, 172, .115, 'triangle', .061, now + .014, this.master);
      } else if (type === 'power' || type === 'clear') {
        const clear = type === 'clear';
        const notes = clear ? [349, 440, 523, 698, 880] : [523, 659, 784, 1047];
        notes.forEach((hz, index) => {
          const time = now + index * (clear ? .095 : .054);
          this.tone(hz, hz, clear ? .36 : .16, 'triangle', .11, time, this.master);
          this.tone(hz * 2, hz * 2, .12, 'square', .026, time, this.master);
          if (clear) this.tone(hz / 2, hz / 2, .3, 'sine', .072, time, this.master);
        });
      } else if (SOUND[type]) this.tone(...SOUND[type], now, this.master);
    }
  }

  update(playing, stage = 0, combo = 0) {
    if (this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (playing !== this.musicOn) {
      this.musicOn = playing;
      this.music.gain.setTargetAtTime(playing ? 0.55 : 0, now, 0.035);
      this.nextBeat = now;
    }
    if (!playing || this.muted) return;
    if (this.nextBeat < now - 0.1) this.nextBeat = now;
    while (this.nextBeat < now + 0.09) {
      const note = MELODY[this.beat % MELODY.length];
      if (note !== null) {
        const frequency = 220 * 2 ** (note / 12);
        this.tone(frequency, frequency, 0.2, 'sine', 0.065, this.nextBeat, this.music);
      }
      if (this.beat % 4 === 0) {
        const bass = this.beat % 16 < 8 ? 110 : 98;
        this.tone(bass, bass, 0.39, 'triangle', 0.042, this.nextBeat, this.music);
      }
      this.beat += 1;
      this.nextBeat += 0.27 - stage * .003 - Math.min(combo, 8) * .003;
    }
  }
}
