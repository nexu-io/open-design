'use strict';

class KitchenAudio {
  unlock() {
    try {
      this.context ??= new AudioContext();
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
      if (this.output) return;
      this.output = this.context.createGain();
      this.output.gain.value = .44;
      this.output.connect(this.context.destination);
      const buffer = this.context.createBuffer(1, this.context.sampleRate / 3, this.context.sampleRate);
      const sample = buffer.getChannelData(0);
      for (let index = 0; index < sample.length; index++) sample[index] = Math.random() * 2 - 1;
      this.noise = buffer;
    } catch { /* Audio is optional on devices without Web Audio access. */ }
  }

  ring(hz, duration, when, volume, wave = 'sine', endHz = hz) {
    const audio = this.context;
    const oscillator = audio.createOscillator();
    const envelope = audio.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(hz, when);
    oscillator.frequency.exponentialRampToValueAtTime(endHz, when + duration);
    envelope.gain.setValueAtTime(.001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + .008);
    envelope.gain.exponentialRampToValueAtTime(.001, when + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(when);
    oscillator.stop(when + duration);
  }

  steam(hz, volume, duration, when) {
    const audio = this.context;
    const source = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const envelope = audio.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(hz, when);
    filter.frequency.exponentialRampToValueAtTime(hz * .45, when + duration);
    filter.Q.value = .8;
    envelope.gain.setValueAtTime(.001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, when + duration);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(when);
    source.stop(when + duration);
  }

  play(type, event = {}) {
    if (!this.output || this.context.state === 'closed') return;
    const now = this.context.currentTime + .012;
    if (type === 'catch') {
      const scale = [523.25, 587.33, 659.25, 783.99, 880];
      const hz = scale[Math.min(scale.length - 1, event.combo - 1)];
      this.ring(hz, .18, now, .17);
      this.ring(hz * 2.6, .055, now, .057);
      this.steam(2900, .075, .083, now);
    } else if (type === 'miss') {
      this.ring(163, .15, now, .12, 'triangle', 79);
      this.steam(1400, .16, .22, now);
    } else if (type === 'select') {
      this.ring(580, .075, now, .09, 'triangle', 440);
    } else {
      const recipes = {
        start: [392, 523.25, 659.25],
        upgrade: [523.25, 659.25, 783.99],
        rush: [659.25, 783.99, 880, 1046.5],
        victory: [392, 523.25, 659.25, 783.99, 1046.5],
        gameover: [392, 349.23, 261.63],
      };
      const notes = recipes[type];
      if (!notes) return;
      notes.forEach((hz, index) => {
        const beat = now + index * .082;
        this.ring(hz, .23, beat, .12, 'triangle');
        this.ring(hz * 2.03, .085, beat, .032);
      });
      if (type === 'rush') this.steam(3500, .22, .29, now);
    }
  }
}
