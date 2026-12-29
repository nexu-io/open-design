export class IceAudio {
  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.master = this.ctx.createGain();
        this.master.gain.value = .28;
        this.master.connect(this.ctx.destination);
        this.noise = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * .5), this.ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        this.iceBed = this.ctx.createBufferSource();
        this.iceBed.buffer = this.noise;
        this.iceBed.loop = true;
        this.iceFilter = this.ctx.createBiquadFilter();
        this.iceFilter.type = 'bandpass';
        this.iceFilter.Q.value = .8;
        this.iceGain = this.ctx.createGain();
        this.iceGain.gain.value = 0;
        this.iceBed.connect(this.iceFilter).connect(this.iceGain).connect(this.master);
        this.iceBed.start();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  roll(speed, radius) {
    if (this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.iceFilter.frequency.setTargetAtTime(940 + speed * 8.5 - radius * 12, now, .08);
    this.iceGain.gain.setTargetAtTime(Math.min(.12, speed * .00082), now, .07);
  }

  tone(time, length, from, to, volume, shape = 'sine') {
    const oscillator = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + length);
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .009);
    gain.gain.exponentialRampToValueAtTime(.0001, time + length);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + length);
  }

  crack(time, length, from, to, volume) {
    const grain = this.ctx.createBufferSource();
    grain.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = .72;
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + length);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(.0001, time + length);
    grain.connect(filter).connect(gain).connect(this.master);
    grain.start(time, Math.random() * .15);
    grain.stop(time + length);
  }

  cue(type, events = {}) {
    if (!this.ctx || this.ctx.state === 'closed') return;
    const now = this.ctx.currentTime;
    switch (type) {
      case 'start':
        [392, 523.25, 659.25].forEach((note, i) => this.tone(now + i * .055, .21, note, note * 1.006, .18, 'triangle'));
        break;
      case 'snow':
        this.tone(now, .14, 880, 1318.5, .17);
        this.tone(now + .04, .12, 1760, 1568, .055);
        break;
      case 'throw':
        this.crack(now, .31, 2600, 410, .65);
        this.tone(now, .19, 260, 104, .21, 'triangle');
        break;
      case 'hit':
        if (now < (this.nextImpact ?? 0)) break;
        this.nextImpact = now + .075;
        this.crack(now, .18, 4400, 670, .3 + (events.strength ?? 0) * .38);
        this.tone(now, .18, 140, 52, .30, 'triangle');
        break;
      case 'fall':
        this.crack(now, .32, 1300, 170, .53);
        this.tone(now, .30, 240, 53, .24);
        if (events.points) this.tone(now + .13, .18, 660, 988, .13);
        break;
      case 'win':
        [523.25, 659.25, 783.99, 1046.5].forEach((note, i) => this.tone(now + i * .097, .38, note, note * .998, .17, 'triangle'));
        break;
      case 'loss':
        [330, 247, 165].forEach((note, i) => this.tone(now + i * .115, .24, note, note * .86, .14, 'triangle'));
        break;
    }
  }
}
