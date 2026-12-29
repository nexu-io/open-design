const STAR_NOTES = [659.25, 880, 1174.66];

export class WorkshopAudio {
  muted = false;

  unlock() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (this.muted || !Audio) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.output = this.ctx.createGain();
        this.output.gain.value = .32;
        this.output.connect(this.ctx.destination);
        this.fibers = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * .095), this.ctx.sampleRate);
        const samples = this.fibers.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
          samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2;
        }
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Audio is optional on browsers that prevent playback.
    }
  }

  mute(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : .32, this.ctx.currentTime, .018);
    if (!muted) this.unlock();
  }

  tone(time, hz, endHz, length, peak, wave = 'sine') {
    const oscillator = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(hz, time);
    oscillator.frequency.exponentialRampToValueAtTime(endHz, time + length);
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(peak, time + .009);
    gain.gain.exponentialRampToValueAtTime(.001, time + length);
    oscillator.connect(gain).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + length + .01);
  }

  play(type, combo) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const t = this.ctx.currentTime;
    if (type === 'cut') {
      const noise = this.ctx.createBufferSource();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      noise.buffer = this.fibers;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(3200, t);
      filter.frequency.exponentialRampToValueAtTime(880, t + .08);
      filter.Q.value = .8;
      gain.gain.value = .46;
      noise.connect(filter).connect(gain).connect(this.output);
      noise.start();
      this.tone(t, 242, 96, .085, .22, 'triangle');
    } else if (type === 'star') {
      const note = STAR_NOTES[combo - 1] ?? STAR_NOTES[0];
      this.tone(t, note, note * .997, .23, .31);
      this.tone(t + .035, note * 2.01, note * 2, .12, .09);
    } else if (type === 'victory') {
      this.tone(t, 129, 62, .17, .44, 'triangle');
      [523.25, 659.25, 783.99, 1046.5].forEach((note, index) => {
        this.tone(t + .09 + index * .068, note, note * .998, .22, .24);
      });
    } else if (type === 'bump') {
      this.tone(t, 374, 155, .085, .17, 'triangle');
      this.tone(t, 1040, 746, .065, .08);
    } else if (type === 'gameover') {
      this.tone(t, 220, 144, .19, .24, 'triangle');
      this.tone(t + .11, 159, 101, .25, .21);
    } else if (type === 'start') {
      this.tone(t, 330, 378, .11, .15, 'triangle');
      this.tone(t + .055, 565, 590, .13, .13);
    }
  }
}
