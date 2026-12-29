export class PinballAudio {
  muted = false;

  unlock() {
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine || this.muted) return;
    try {
      if (!this.context) {
        this.context = new AudioEngine();
        this.bus = this.context.createGain();
        this.bus.gain.value = .52;
        this.bus.connect(this.context.destination);
        this.noise = this.context.createBuffer(1, Math.round(this.context.sampleRate * .12), this.context.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The table is still playable when sound is unavailable.
    }
  }

  mute(muted) {
    this.muted = muted;
    if (this.bus) this.bus.gain.setTargetAtTime(muted ? 0 : .52, this.context.currentTime, .018);
  }

  voice(type, from, to, decay, volume, delay = 0) {
    const context = this.context;
    const at = context.currentTime + delay;
    const osc = context.createOscillator(), amp = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + decay);
    amp.gain.setValueAtTime(.001, at);
    amp.gain.linearRampToValueAtTime(volume, at + .006);
    amp.gain.exponentialRampToValueAtTime(.001, at + decay);
    osc.connect(amp).connect(this.bus);
    osc.start(at);
    osc.stop(at + decay + .012);
  }

  metal(frequency, decay, volume) {
    const context = this.context;
    const at = context.currentTime;
    const sample = context.createBufferSource(), filter = context.createBiquadFilter(), amp = context.createGain();
    sample.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 2.2;
    amp.gain.setValueAtTime(volume, at);
    amp.gain.exponentialRampToValueAtTime(.001, at + decay);
    sample.connect(filter).connect(amp).connect(this.bus);
    sample.start(at);
    sample.stop(at + decay);
  }

  play(kind, event = {}) {
    if (this.muted || this.context?.state !== 'running') return;
    switch (kind) {
      case 'flip':
        this.metal(event.side ? 1580 : 1210, .045, .18);
        this.voice('triangle', 132, 57, .055, .11);
        break;
      case 'rail':
        if (this.context.currentTime < (this.lastRail ?? 0) + .045) return;
        this.lastRail = this.context.currentTime;
        this.metal(2400, .035, .09);
        break;
      case 'shot':
        this.voice('triangle', 88, 160, .075, .18);
        this.metal(940, .055, .18);
        break;
      case 'launch':
        this.metal(1260, .10, .23);
        this.voice('sawtooth', 80, 45, .10, .12);
        this.voice('triangle', 110, 380 + event.power * 320, .31, .20, .018);
        break;
      case 'sling':
        this.metal(900, .10, .26);
        this.voice('triangle', 250, 85, .15, .22);
        break;
      case 'bumper': {
        const root = { ION: 330, PULSE: 415, NOVA: 523 }[event.label] * (1 + Math.min(6, event.combo - 1) * .035);
        this.voice('triangle', root * 1.35, root, .19, .24);
        this.voice('sine', root * 2.7, root * 2.1, .12, .14);
        this.metal(2050, .052, .13);
        break;
      }
      case 'ramp':
        [330, 440, 660, 880, 1320].forEach((tone, i) => this.voice('triangle', tone, tone * 1.025, .18, .15, i * .053));
        break;
      case 'drain':
        this.metal(490, .115, .22);
        this.voice('triangle', 170, 55, event.last ? .49 : .24, .26);
        break;
      case 'start':
      case 'win':
        [261.63, 392, 523.25, 659.25].slice(kind === 'win' ? 0 : 2).forEach((tone, i) => {
          this.voice('triangle', tone, tone, .33, .18, i * .095);
          this.voice('sine', tone * 2, tone * 2, .39, .075, i * .095);
        });
        break;
    }
  }
}
