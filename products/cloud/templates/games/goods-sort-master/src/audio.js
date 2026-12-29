// Paper rustles, wooden shelf taps and a checkout-scanner chime.
export class MarketAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      this.context = new Context();
      this.bus = this.context.createGain();
      this.bus.gain.value = .32;
      this.bus.connect(this.context.destination);
      const length = Math.ceil(this.context.sampleRate * .18);
      this.paper = this.context.createBuffer(1, length, this.context.sampleRate);
      const samples = this.paper.getChannelData(0);
      for (let i = 0; i < length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(value) {
    this.muted = value;
    if (this.bus) this.bus.gain.setTargetAtTime(value ? 0 : .32, this.context.currentTime, .02);
  }

  tone({ frequency, end = frequency, time, duration, volume, type = 'sine' }) {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .012);
    gain.gain.exponentialRampToValueAtTime(.001, time + duration);
    oscillator.connect(gain);
    gain.connect(this.bus);
    oscillator.start(time);
    oscillator.stop(time + duration + .01);
  }

  rustle(time, duration, brightness, volume) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = this.paper;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(brightness, time);
    filter.frequency.exponentialRampToValueAtTime(brightness * .5, time + duration);
    filter.Q.value = .85;
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .009);
    gain.gain.exponentialRampToValueAtTime(.001, time + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.bus);
    source.start(time);
    source.stop(time + duration);
  }

  play(type, combo = 1) {
    if (!this.context || this.muted || this.context.state !== 'running') return;
    const time = this.context.currentTime + .008;
    if (type === 'pickup' || type === 'move' || type === 'reject') {
      const placement = type === 'move';
      this.rustle(time, .08, placement ? 1400 : 3650, .12);
      if (type !== 'pickup') this.tone({
        frequency: placement ? 250 : 132, end: placement ? 119 : 92, time, duration: .085,
        volume: .22, type: 'triangle',
      });
      return;
    }

    let notes;
    if (type === 'match') {
      const root = 655 * 2 ** ((combo - 1) / 6);
      notes = [root, root * 1.5, root * 2];
      this.rustle(time, .12, 2600, .14);
    } else if (type === 'start' || type === 'restock') {
      notes = type === 'start' ? [392, 523.25, 659.25] : [330, 440, 587.33];
    } else if (type === 'win') {
      notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    } else if (type === 'loss') {
      notes = [390, 311, 233];
    } else {
      return;
    }
    notes.forEach((frequency, i) => {
      const at = time + i * (type === 'match' ? .041 : .085);
      this.tone({ frequency, time: at, duration: type === 'win' ? .38 : .19, volume: .135 });
      this.tone({ frequency: frequency * 2.01, time: at, duration: .08, volume: .043 });
    });
  }
}
