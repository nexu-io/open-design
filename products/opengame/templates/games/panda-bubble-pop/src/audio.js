const TONES = { m: 440, r: 523.25, b: 587.33, y: 659.25, p: 783.99 };

export class GroveAudio {
  unlock() {
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      if (!this.ctx) {
        this.ctx = new Context();
        this.mix = this.ctx.createGain();
        this.mix.gain.value = .31;
        this.mix.connect(this.ctx.destination);
        this.air = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * .21), this.ctx.sampleRate);
        const samples = this.air.getChannelData(0);
        for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Silent play remains available if the browser blocks audio.
    }
  }

  note({ pitch, end = pitch, volume, time, length, wave = 'sine' }) {
    const oscillator = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(pitch, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + length);
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + Math.min(.02, length * .22));
    gain.gain.exponentialRampToValueAtTime(.0001, time + length);
    oscillator.connect(gain).connect(this.mix);
    oscillator.start(time);
    oscillator.stop(time + length + .02);
  }

  breath(time, pitch, end, length, volume) {
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.air;
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(pitch, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + length);
    gain.gain.setValueAtTime(.001, time);
    gain.gain.linearRampToValueAtTime(volume, time + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, time + length);
    source.connect(filter).connect(gain).connect(this.mix);
    source.start(time);
    source.stop(time + length);
  }

  react(event) {
    if (this.ctx?.state !== 'running') return;
    const time = this.ctx.currentTime + .008;
    const pitch = TONES[event.color] || 392;
    if (event.type === 'shoot') {
      this.breath(time, 420, 2300, .13, .37);
      this.note({ pitch: pitch * .65, end: pitch * 1.5, volume: .24, time, length: .15 });
    }
    if (event.type === 'bounce' || event.type === 'land') {
      this.note({ pitch: event.type === 'bounce' ? 420 : 275, end: 175, volume: .22, time, length: .08, wave: 'triangle' });
    }
    if (event.type === 'swap') {
      this.note({ pitch: 700, end: 1040, volume: .14, time, length: .10 });
    }
    if (event.type === 'pop') {
      const count = Math.min(7, event.popped.length + event.dropped.length);
      const lift = 1 + Math.min(5, event.combo - 1) * .068;
      for (let index = 0; index < count; index++) {
        const start = time + index * .024;
        const note = pitch * (1 + index * .065) * lift;
        this.note({ pitch: note * 1.6, end: note * .59, volume: .24, time: start, length: .14 });
        this.breath(start, 2200, 750, .062, .16);
      }
      if (event.rescued.length) this.chimes([659.25, 783.99, 1046.5], time + .16, .08);
    }
    if (event.type === 'start') this.chimes([392, 523.25, 659.25], time, .085);
    if (event.type === 'victory') this.chimes([523.25, 659.25, 783.99, 1046.5], time + .45, .106);
    if (event.type === 'gameover') this.chimes([392, 329.63, 261.63], time + .22, .14);
  }

  chimes(pitches, time, spacing) {
    pitches.forEach((pitch, index) => {
      const start = time + index * spacing;
      this.note({ pitch, volume: .22, time: start, length: .34, wave: 'triangle' });
      this.note({ pitch: pitch * 2.01, volume: .055, time: start, length: .19 });
    });
  }
}
