export class RaceAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      const ctx = this.ctx = new Audio();
      this.output = ctx.createGain();
      this.output.gain.value = 0;
      const compressor = ctx.createDynamicsCompressor();
      this.output.connect(compressor).connect(ctx.destination);

      this.engine = ctx.createOscillator();
      this.engine.type = 'sawtooth';
      this.engine.frequency.value = 46;
      this.harmonic = ctx.createOscillator();
      this.harmonic.type = 'triangle';
      this.harmonic.frequency.value = 92;
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 380;
      this.motor = ctx.createGain();
      this.motor.gain.value = 0;
      this.engine.connect(engineFilter);
      this.harmonic.connect(engineFilter);
      engineFilter.connect(this.motor).connect(this.output);
      this.engine.start();
      this.harmonic.start();

      this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
      const track = ctx.createBufferSource();
      track.buffer = this.noise;
      track.loop = true;
      this.traction = ctx.createBiquadFilter();
      this.traction.type = 'bandpass';
      this.traction.frequency.value = 200;
      this.traction.Q.value = 1.4;
      this.tires = ctx.createGain();
      this.tires.gain.value = 0;
      track.connect(this.traction).connect(this.tires).connect(this.output);
      track.start();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (muted && this.ctx) this.output.gain.setTargetAtTime(0, this.ctx.currentTime, .03);
  }

  update(race, events) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const running = race.phase === 'playing';
    const drift = running && race.held && race.progress >= 0 && !race.settled;
    const gear = Math.floor(race.speed / 58);
    const revs = 38 + gear * 4 + race.speed % 58 * .82;
    const rpm = revs + Math.sin(now * 33) * (drift ? 4 : 1.8);
    this.output.gain.setTargetAtTime(.62, now, .06);
    this.motor.gain.setTargetAtTime(running ? .14 : 0, now, .07);
    this.engine.frequency.setTargetAtTime(rpm, now, .07);
    this.harmonic.frequency.setTargetAtTime(rpm * 2.025, now, .05);
    this.traction.frequency.setTargetAtTime(drift ? 1730 + Math.sin(now * 13) * 180 : 290, now, .06);
    this.tires.gain.setTargetAtTime(running ? (drift ? .19 : .045) : 0, now, .06);

    for (const event of events) {
      if (event.type === 'boost') {
        this.sweep(340, 1700, .48, .115, 'sine');
        this.sweep(510, 2400, .29, .055, 'triangle', .075);
        this.grit(910, 3200, .35, .12);
      } else if (event.type === 'scrape') {
        this.grit(1750, 280, .42, .29);
        this.sweep(112, 40, .23, .11, 'triangle');
      } else if (event.type === 'win') {
        [392, 523.25, 659.25, 1046.5].forEach((note, i) => this.sweep(note, note, .34, .12, 'triangle', i * .105));
      } else if (event.type === 'loss') {
        this.sweep(134, 36, .65, .14, 'triangle');
      }
    }
  }

  sweep(from, to, length, volume, type, delay = 0) {
    const at = this.ctx.currentTime + delay;
    const sound = this.ctx.createOscillator();
    sound.type = type;
    sound.frequency.setValueAtTime(from, at);
    sound.frequency.exponentialRampToValueAtTime(to, at + length * .84);
    this.play(sound, sound, at, length, volume);
  }

  grit(from, to, length, volume) {
    const at = this.ctx.currentTime;
    const sound = this.ctx.createBufferSource();
    sound.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = .9;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + length);
    sound.connect(filter);
    this.play(sound, filter, at, length, volume);
  }

  play(source, output, start, length, volume) {
    const envelope = this.ctx.createGain();
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .025);
    envelope.gain.exponentialRampToValueAtTime(.001, start + length);
    output.connect(envelope).connect(this.output);
    source.start(start);
    source.stop(start + length + .02);
    source.onended = () => envelope.disconnect();
  }
}
