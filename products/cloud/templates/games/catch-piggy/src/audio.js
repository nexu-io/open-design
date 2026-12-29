// Short, synthesized sounds imitate hollow vinyl, a toy xylophone and tiny springs.
export class ToyAudio {
  constructor() {
    this.context = null;
    this.output = null;
    this.enabled = true;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !this.enabled) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .55;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = this.output = null;
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.output) this.output.gain.setTargetAtTime(this.enabled ? .55 : 0, this.context.currentTime, .025);
    return this.enabled;
  }

  note(pitch, end, duration, offset = 0, voice = 'sine', volume = .15) {
    const ctx = this.context;
    const time = ctx.currentTime + offset;
    const osc = ctx.createOscillator();
    const envelope = ctx.createGain();
    osc.type = voice;
    osc.frequency.setValueAtTime(pitch, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    osc.connect(envelope);
    envelope.connect(this.output);
    osc.start(time);
    osc.stop(time + duration + .01);
  }

  chime(notes, spacing, length = .19) {
    notes.forEach((note, index) => {
      this.note(note, note * .992, length, index * spacing, 'triangle', .12);
      this.note(note * 3.98, note * 3.95, .065, index * spacing, 'sine', .032);
    });
  }

  play(type, combo = 1) {
    if (!this.enabled || this.context?.state !== 'running') return;
    if (type === 'pick') {
      this.note(575, 235, .12, 0, 'sine', .24);
      this.note(1190, 580, .065, .008, 'triangle', .058);
    }
    if (type === 'match') {
      const lift = 2 ** (Math.min(combo - 1, 4) / 12);
      this.chime([523.25, 659.25, 783.99, 1046.5].map(note => note * lift), .046);
    }
    if (type === 'full') this.chime([293.66, 220], .12);
    if (type === 'freeze') this.chime([1480, 1760, 2217, 2637], .055, .28);
    if (type === 'auto_match') this.note(440, 1240, .23, 0, 'sine', .1);
    if (type === 'pop_out') {
      this.note(170, 680, .19, 0, 'triangle', .17);
      this.note(760, 400, .12, .14);
    }
    if (type === 'victory') this.chime([523.25, 659.25, 783.99, 1046.5, 987.77, 1174.66, 1318.51], .09, .34);
    if (type === 'gameover') this.chime([440, 392, 329.63, 261.63], .13, .29);
    if (type === 'start') this.chime([392, 523.25, 659.25], .064);
  }
}
