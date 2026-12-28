export class DinerAudio {
  constructor() {
    this.enabled = false;
    this.context = null;
    this.output = null;
  }

  async toggle() {
    if (this.enabled) {
      this.enabled = false;
      this.output.gain.value = 0;
      return false;
    }
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return false;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = 0;
        this.output.connect(this.context.destination);
      }
      await this.context.resume();
      this.enabled = true;
      this.output.gain.value = .56;
      this.play('cash');
    } catch { this.enabled = false; }
    return this.enabled;
  }

  note(freq, at, duration, volume, type = 'sine', ending = freq) {
    const ctx = this.context;
    const tone = ctx.createOscillator();
    const level = ctx.createGain();
    tone.type = type;
    tone.frequency.setValueAtTime(freq, at);
    tone.frequency.exponentialRampToValueAtTime(ending, at + duration);
    level.gain.setValueAtTime(.0001, at);
    level.gain.exponentialRampToValueAtTime(volume, at + .012);
    level.gain.exponentialRampToValueAtTime(.0001, at + duration);
    tone.connect(level).connect(this.output);
    tone.start(at);
    tone.stop(at + duration);
  }

  sizzle(at, duration, cutoff, volume) {
    const ctx = this.context;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (i % 9 ? .46 : 1);
    const crackle = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    filter.type = 'bandpass';
    filter.frequency.value = cutoff;
    filter.Q.value = .65;
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(.001, at + duration);
    crackle.buffer = buffer;
    crackle.connect(filter).connect(gain).connect(this.output);
    crackle.start(at);
  }

  play(event) {
    if (!this.enabled) return;
    const now = this.context.currentTime;
    const note = (freq, delay, duration, volume, type, end) => this.note(freq, now + delay, duration, volume, type, end);
    switch (event) {
      case 'flip':
        this.sizzle(now, .24, 2800, .40);
        note(157, 0, .085, .14, 'triangle', 110);
        break;
      case 'pickup':
        this.sizzle(now, .105, 900, .22);
        note(180, .02, .095, .20, 'sine', 362);
        break;
      case 'hand':
        note(306, 0, .078, .13, 'triangle', 132);
        break;
      case 'serve':
        note(1160, 0, .19, .18);
        note(1613, .017, .12, .075);
        note(579, 0, .24, .16);
        break;
      case 'cash':
        this.sizzle(now, .15, 1500, .20);
        note(249, 0, .085, .15, 'triangle', 144);
        note(943, .055, .15, .12);
        note(1389, .104, .16, .11);
        break;
      case 'upgrade':
      case 'victory':
        [392, 494, 587, 784].forEach((frequency, beat) => note(frequency, .071 * beat, .24, .14, 'triangle'));
        break;
      case 'miss':
      case 'gameover':
        note(232, 0, .22, .12, 'triangle', 125);
        break;
    }
  }
}
