// The flight loop combines a pulse lead, octave bass and filtered noise percussion.
const LEAD = [
  76, 0, 79, 81, 0, 79, 74, 0, 76, 0, 84, 83, 81, 79, 76, 0,
  74, 0, 76, 79, 0, 76, 72, 0, 74, 76, 79, 0, 81, 0, 79, 74,
];
const BASS = [45, 45, 43, 43, 41, 41, 43, 43];
const hz = note => 440 * 2 ** ((note - 69) / 12);

export class FlightAudio {
  muted = false;
  context = null;
  nextBeat = 0;
  beat = 0;
  lastFire = -1;

  unlock() {
    if (!this.context) {
      const AudioEngine = window.AudioContext || window.webkitAudioContext;
      if (!AudioEngine) return;
      try {
        const ctx = new AudioEngine();
        this.context = ctx;
        this.master = ctx.createGain();
        this.master.gain.value = this.muted ? 0 : .34;
        this.master.connect(ctx.destination);
        this.music = ctx.createGain();
        this.music.gain.value = 0;
        this.music.connect(this.master);
        this.noise = ctx.createBuffer(1, ctx.sampleRate * .26, ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.master.gain.setTargetAtTime(muted ? 0 : .34, this.context.currentTime, .018);
  }

  tone(time, from, to, duration, volume, shape, destination = this.master) {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + duration);
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .008);
    gain.gain.exponentialRampToValueAtTime(.001, time + duration);
    oscillator.connect(gain).connect(destination);
    oscillator.start(time);
    oscillator.stop(time + duration + .012);
  }

  crackle(time, frequency, duration, volume, destination = this.master) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(.001, time + duration);
    source.connect(filter).connect(gain).connect(destination);
    source.start(time);
    source.stop(time + duration);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    switch (event.type) {
      case 'fire':
        if (now - this.lastFire < .12) break;
        this.lastFire = now;
        this.tone(now, 710 + event.power * 65, 200, .065, .065, 'square');
        break;
      case 'burst':
        this.crackle(now, event.kind === 'ace' ? 560 : 1100, .12, .28);
        this.tone(now, 139, 34, .12, .16, 'triangle');
        break;
      case 'hit':
        this.crackle(now, 450, .21, .46);
        this.tone(now, 312, 54, .24, .26, 'sawtooth');
        break;
      case 'pickup':
        [76, 81, 88].forEach((n, i) => this.tone(now + i * .055, hz(n), hz(n + 1), .13, .16, 'square'));
        break;
      case 'clear':
        [69, 76, 81, 88].forEach((n, i) => this.tone(now + i * .084, hz(n), hz(n), .26, .14, 'triangle'));
        break;
      case 'stage':
        [57, 64, 69].forEach((n, i) => this.tone(now + i * .09, hz(n), hz(n), .19, .11, 'square'));
        break;
    }
  }

  update(active, pressure) {
    if (this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const playing = active && !this.muted;
    if (this.musicActive !== playing) {
      this.musicActive = playing;
      this.music.gain.setTargetAtTime(playing ? .72 : 0, now, .025);
      this.nextBeat = now + .03;
      if (!active) this.beat = 0;
    }
    if (!playing) return;
    if (this.nextBeat < now) this.nextBeat = now + .018;
    while (this.nextBeat < now + .105) {
      const step = this.beat++ % LEAD.length;
      const at = this.nextBeat;
      const lead = LEAD[step];
      const bass = BASS[Math.floor(step / 4)];
      if (lead) this.tone(at, hz(lead), hz(lead), .10, .083, 'square', this.music);
      if (step % 2 === 0) this.tone(at, hz(bass + (step % 4 ? 12 : 0)), hz(bass), .13, .15, 'triangle', this.music);
      if (step % 4 === 0) this.tone(at, 111, 39, .10, .21, 'sine', this.music);
      else this.crackle(at, step % 4 === 2 ? 3000 : 6500, .046, .11, this.music);
      this.nextBeat += .151 / Math.min(1.23, 1 + (pressure - 1) * .21);
    }
  }
}
