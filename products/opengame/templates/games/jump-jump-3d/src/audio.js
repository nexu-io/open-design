export class JumpAudio {
  unlock() {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .35;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') void this.context.resume().catch(() => {});
    } catch {
      // Sound is optional in hosts that block Web Audio.
    }
  }

  tone(from, to, duration, volume, wave = 'sine', delay = 0) {
    const start = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, start + duration);
    oscillator.connect(envelope);
    envelope.connect(this.output);
    oscillator.start(start);
    oscillator.stop(start + duration + .014);
  }

  charge() {
    this.stopCharge();
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    const now = this.context.currentTime;
    oscillator.type = 'triangle';
    oscillator.frequency.value = 145;
    envelope.gain.setValueAtTime(.001, now);
    envelope.gain.exponentialRampToValueAtTime(.08, now + .1);
    oscillator.connect(envelope);
    envelope.connect(this.output);
    oscillator.start();
    this.coil = { oscillator, envelope };
  }

  update(power) {
    if (this.coil) this.coil.oscillator.frequency.setTargetAtTime(145 + power * power * 550, this.context.currentTime, .032);
  }

  stopCharge() {
    if (!this.coil) return;
    const { oscillator, envelope } = this.coil;
    const now = this.context.currentTime;
    envelope.gain.cancelScheduledValues(now);
    envelope.gain.setTargetAtTime(.001, now, .018);
    oscillator.stop(now + .1);
    this.coil = null;
  }

  play(event) {
    if (!this.context || this.context.state === 'closed') return;
    switch (event.type) {
      case 'charge': this.charge(); break;
      case 'cancel': this.stopCharge(); break;
      case 'launch':
        this.stopCharge();
        this.tone(150, 390 + event.power * 380, .19, .23, 'triangle');
        this.tone(430, 190, .12, .085, 'sine', .035);
        break;
      case 'land':
        this.tone(155, 58, .14, .37, 'sine');
        this.tone(336, 175, .085, .13, 'triangle');
        if (event.perfect) {
          const root = 440 * 2 ** ((event.multiplier - 2) / 12);
          [1, 1.25, 1.5, 2].forEach((ratio, index) => {
            this.tone(root * ratio, root * ratio * .997, .27, .16, 'sine', .035 + index * .05);
          });
        }
        break;
      case 'miss': this.tone(345, 98, .35, .19, 'triangle'); break;
      case 'gameover': this.tone(164, 69, .28, .19); break;
      case 'victory':
        [523.25, 659.25, 783.99, 1046.5].forEach((note, index) => {
          this.tone(note, note * .999, .46, .19, 'triangle', .24 + index * .105);
        });
        break;
    }
  }
}
