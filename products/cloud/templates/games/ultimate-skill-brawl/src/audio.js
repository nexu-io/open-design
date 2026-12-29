// A plucked string, a struck gong and filtered air keep each technique distinct.
export class ArenaAudio {
  unlock() {
    if (!this.context) {
      if (!window.AudioContext) return;
      this.context = new AudioContext();
      this.output = this.context.createDynamicsCompressor();
      this.output.connect(this.context.destination);
      this.air = this.context.createBuffer(1, Math.floor(this.context.sampleRate * .5), this.context.sampleRate);
      const data = this.air.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  tone(at, duration, from, to, volume, wave = 'sine') {
    const c = this.context;
    const voice = c.createOscillator();
    const env = c.createGain();
    voice.type = wave;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + duration * .86);
    env.gain.setValueAtTime(.001, at);
    env.gain.exponentialRampToValueAtTime(volume, at + Math.min(.015, duration / 5));
    env.gain.exponentialRampToValueAtTime(.001, at + duration);
    voice.connect(env).connect(this.output);
    voice.start(at);
    voice.stop(at + duration);
  }

  sweep(at, duration, from, to, volume) {
    const c = this.context;
    const source = c.createBufferSource();
    const filter = c.createBiquadFilter();
    const env = c.createGain();
    source.buffer = this.air;
    filter.type = 'bandpass';
    filter.Q.value = 1.05;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    env.gain.setValueAtTime(.001, at);
    env.gain.exponentialRampToValueAtTime(volume, at + duration * .19);
    env.gain.exponentialRampToValueAtTime(.001, at + duration);
    source.connect(filter).connect(env).connect(this.output);
    source.start(at, 0, duration);
  }

  gong(at, root, volume) {
    for (const [ratio, sustain, gain] of [[1, .64, 1], [2.76, .39, .32], [4.12, .23, .18], [5.37, .16, .08]]) {
      this.tone(at, sustain, root * ratio, root * ratio * .98, volume * gain);
    }
  }

  phrase(at, notes, gap) {
    notes.forEach((note, i) => {
      this.tone(at + i * gap, .32, note * 1.02, note, .055, 'triangle');
      this.tone(at + i * gap, .12, note * 2.01, note * 2, .023);
    });
  }

  play({ type, combo }) {
    if (this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    if (type === 'strike' || type === 'slash') {
      const allied = type === 'strike';
      this.sweep(t, .145, allied ? 4600 : 1700, allied ? 650 : 330, .12);
      this.tone(t + .011, .13, allied ? 320 : 201, 87, .045, 'triangle');
    } else if (type === 'hit' || type === 'hurt') {
      this.tone(t, .12, type === 'hit' ? 164 : 112, 43, .12, 'triangle');
      this.sweep(t, .09, 950, 170, .07);
    } else if (type === 'volley') {
      this.sweep(t, .24, 490, 2100, .10);
    } else if (type === 'down') {
      const note = [392, 440, 523, 587, 659][Math.min(combo - 1, 4)];
      this.tone(t, .22, note, note * .985, .07, 'triangle');
      this.tone(t + .025, .21, note * 2.62, note * 2.61, .023);
    } else if (type === 'ultimate') {
      this.gong(t, 103, .24);
      this.sweep(t, .48, 460, 6400, .19);
      this.tone(t + .085, .43, 77, 31, .21);
    } else if (type === 'wave') {
      this.gong(t, 131, .082);
    } else if (type === 'scroll' || type === 'learn') {
      this.phrase(t, type === 'scroll' ? [293.66, 392, 440] : [440, 587.33], .079);
    } else if (type === 'win' || type === 'loss') {
      this.gong(t, type === 'win' ? 147 : 78, .11);
      this.phrase(t + .08, type === 'win' ? [293.66, 392, 440, 587.33] : [293.66, 220, 146.83], .13);
    }
  }
}
