// Woodblock, reed and glass voices share a quiet forest melody.
const CUES = {
  start: ['reed', [392, 494, 587, 784], 0.105, 0.23],
  jump: ['reed', [390, 546], 0.056, 0.13],
  airJump: ['reed', [554, 740], 0.052, 0.13],
  spring: ['reed', [260, 392, 588, 820], 0.04, 0.18],
  jar: ['glass', [880, 1175], 0.055, 0.32],
  comb: ['glass', [988], 0.04, 0.22],
  dash: ['wood', [196, 131], 0.038, 0.11],
  smash: ['wood', [157, 108, 82], 0.045, 0.14],
  land: ['wood', [115], 0.05, 0.075],
  hit: ['wood', [220, 147, 100], 0.06, 0.19],
  block: ['glass', [659, 880, 1318], 0.06, 0.25],
  shield: ['glass', [494, 659, 988], 0.07, 0.35],
  magnet: ['glass', [587, 740, 990, 1174], 0.073, 0.29],
  rush: ['reed', [392, 494, 587, 740, 988], 0.068, 0.24],
  victory: ['glass', [523, 659, 784, 1047, 1319], 0.113, 0.38],
  gameover: ['reed', [440, 392, 294, 220], 0.125, 0.32],
};

const TUNE = [
  [392, 1], [494, 1], [587, 2], [494, 1], [440, 1], [392, 2],
  [330, 1], [392, 1], [440, 2], [587, 1], [494, 1], [392, 2],
  [392, 1], [494, 1], [659, 2], [587, 1], [494, 1], [440, 2],
  [330, 1], [392, 1], [440, 2], [494, 1], [392, 1], [294, 2],
];

export class ForestAudio {
  constructor() {
    this.muted = false;
    this.hostMuted = false;
    this.nextBeat = 0;
    this.note = 0;
  }

  get effectiveMuted() {
    return this.muted || this.hostMuted;
  }

  unlock() {
    if (this.effectiveMuted) return;
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      try {
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.master.gain.value = 0.34;
        this.master.connect(this.context.destination);
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  syncGain() {
    if (this.master) this.master.gain.setTargetAtTime(this.effectiveMuted ? 0 : 0.34, this.context.currentTime, 0.035);
    if (!this.effectiveMuted) this.unlock();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this.syncGain();
  }

  setHostMuted(muted) {
    this.hostMuted = Boolean(muted);
    this.syncGain();
  }

  tone(voice, frequency, time, duration, volume) {
    const ac = this.context;
    const partials = voice === 'glass' ? [[1, 0.74], [2.01, 0.17], [3.93, 0.07]]
      : voice === 'wood' ? [[1, 0.76], [1.57, 0.24]]
      : [[1, 0.82], [2, 0.17], [3, 0.08]];
    for (const [ratio, weight] of partials) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = voice === 'wood' && ratio === 1 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(frequency * ratio, time);
      if (voice === 'wood') osc.frequency.exponentialRampToValueAtTime(frequency * ratio * 0.61, time + duration);
      if (voice === 'reed') osc.frequency.setTargetAtTime(frequency * ratio * 1.015, time, 0.04);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume * weight), time + (voice === 'reed' ? 0.018 : 0.006));
      gain.gain.exponentialRampToValueAtTime(0.0001, time + duration * (ratio > 3 ? 0.48 : 1));
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(time);
      osc.stop(time + duration + 0.025);
    }
  }

  play(kind) {
    const cue = CUES[kind];
    if (this.effectiveMuted || !cue || this.context?.state !== 'running') return;
    const [voice, notes, spacing, duration] = cue;
    const start = this.context.currentTime + 0.007;
    notes.forEach((note, i) => this.tone(voice, note, start + spacing * i, duration, kind === 'land' ? 0.05 : 0.29));
  }

  tick(playing, rushing) {
    if (this.effectiveMuted || !playing || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (now + 0.025 < this.nextBeat) return;
    const [frequency, beats] = TUNE[this.note % TUNE.length];
    const start = Math.max(now + 0.012, this.nextBeat);
    this.tone('reed', frequency, start, beats * 0.14, 0.082);
    if (this.note % 3 === 0) this.tone('wood', frequency / 4, start, 0.24, 0.12);
    if (this.note % 5 === 0) this.tone('glass', frequency / 2, start, 0.54, 0.055);
    this.nextBeat = start + beats * (rushing ? 0.148 : 0.196);
    this.note++;
  }
}
