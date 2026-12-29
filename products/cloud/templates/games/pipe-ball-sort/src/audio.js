export class MintAudio {
  constructor(muted = false) {
    this.muted = muted;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      this.context = new Context();
      this.output = this.context.createGain();
      this.output.gain.value = .48;
      this.output.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : .48, this.context.currentTime, .015);
    if (!muted) this.unlock();
  }

  partial(frequency, time, span, volume, end = frequency, type = 'sine') {
    const osc = this.context.createOscillator();
    const envelope = this.context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + span);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .004);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + span);
    osc.connect(envelope).connect(this.output);
    osc.start(time);
    osc.stop(time + span + .008);
  }

  clink(time, pitch, strength) {
    this.partial(pitch, time, .125, strength, pitch * .965);
    this.partial(pitch * 2.74, time, .046, strength * .3, pitch * 2.53);
    this.partial(pitch * 4.19, time + .001, .022, strength * .2);
    this.partial(154, time, .064, strength * .6, 72, 'triangle');
  }

  play(type, amount = 1) {
    if (!this.context || this.muted || this.context.state !== 'running') return;
    const t = this.context.currentTime;
    switch (type) {
      case 'start':
        [392, 587, 784].forEach((pitch, i) => this.clink(t + i * .055, pitch, .12));
        break;
      case 'select':
        this.clink(t, 935, .065);
        break;
      case 'move':
      case 'deal':
        for (let i = 0; i < amount; i++) this.clink(t + .16 + i * .042, (type === 'deal' ? 554 : 680) + i * 75, .16);
        break;
      case 'merge':
      case 'win':
        this.clink(t, 260, .29);
        (type === 'win' ? [523, 659, 784, 1047] : [440, 554, 740]).forEach((pitch, i) => {
          this.partial(pitch, t + .06 + i * .065, .31, .115, pitch, 'triangle');
          this.partial(pitch * 2.17, t + .06 + i * .065, .15, .041);
        });
        break;
      case 'blocked':
        this.partial(170, t, .088, .055, 105, 'triangle');
        break;
    }
  }
}
