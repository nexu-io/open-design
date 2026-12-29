export class TrailAudio {
  unlock() {
    try {
      const Context = window.AudioContext ?? window.webkitAudioContext;
      if (!Context) return;
      if (!this.context) {
        this.context = new Context();
        this.master = this.context.createGain();
        this.master.gain.value = .36;
        this.master.connect(this.context.destination);
        this.rustle = this.context.createBuffer(1, this.context.sampleRate * .22, this.context.sampleRate);
        const samples = this.rustle.getChannelData(0);
        let grain = 0;
        for (let i = 0; i < samples.length; i++) {
          grain = grain * .45 + (Math.random() * 2 - 1) * .55;
          samples[i] = grain;
        }
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The trail stays playable when audio is unavailable.
    }
  }

  tone(at, from, to, duration, shape, volume) {
    const ctx = this.context, voice = ctx.createOscillator(), envelope = ctx.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    voice.connect(envelope).connect(this.master);
    voice.start(at);
    voice.stop(at + duration + .01);
  }

  scrape(at, from, to, volume, duration) {
    const ctx = this.context, source = ctx.createBufferSource(), filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.rustle;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    filter.Q.value = .7;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(at);
    source.stop(at + duration);
  }

  play(event) {
    if (this.context?.state !== 'running') return;
    const at = this.context.currentTime + .008;
    switch (event.type) {
      case 'jump':
        this.scrape(at, 930, 1700, .18, .09);
        this.tone(at, event.air ? 380 : 210, event.air ? 740 : 400, .14, 'triangle', .19);
        if (event.air) this.tone(at + .045, 690, 1120, .12, 'sine', .13);
        break;
      case 'land':
        this.scrape(at, 760, 180, .18, .11);
        this.tone(at, 105, 49, .09, 'sine', .13);
        break;
      case 'slide':
        this.scrape(at, 2100, 300, .33, .21);
        this.tone(at, 130, 69, .11, 'triangle', .10);
        break;
      case 'clear': {
        const pitch = 520 * 2 ** (Math.min(event.combo, 7) / 12);
        this.tone(at, pitch, pitch * 1.015, .12, 'sine', .22);
        this.tone(at + .05, pitch * 1.5, pitch * 1.49, .18, 'sine', .13);
        break;
      }
      case 'gameover':
        this.scrape(at, 1100, 80, .38, .22);
        this.tone(at, 187, 39, .29, 'triangle', .31);
        break;
      case 'start':
      case 'victory': {
        const notes = event.type === 'start' ? [293.7, 440, 587.3] : [392, 493.9, 587.3, 784];
        notes.forEach((pitch, i) => this.tone(at + i * .082, pitch, pitch, .19, 'triangle', .17));
        break;
      }
    }
  }
}
