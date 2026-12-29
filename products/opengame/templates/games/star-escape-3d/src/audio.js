const NOTES = [43, 55, 50, 58, 43, 55, 61, 58, 39, 51, 46, 58, 41, 53, 48, 60];
const hz = note => 440 * 2 ** ((note - 69) / 12);

export class FlightAudio {
  constructor(enabled) {
    this.enabled = enabled;
    this.beat = 0;
  }

  wake() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.ctx) {
      const ctx = this.ctx = new Audio();
      this.bus = ctx.createGain();
      this.bus.gain.value = 0.34;
      this.bus.connect(ctx.destination);
      const humFilter = ctx.createBiquadFilter();
      humFilter.type = 'lowpass';
      humFilter.frequency.value = 150;
      this.engine = ctx.createOscillator();
      this.engine.type = 'sawtooth';
      this.engine.frequency.value = 44;
      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0;
      this.engine.connect(humFilter).connect(this.engineGain).connect(this.bus);
      this.engine.start();
      this.noise = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      this.nextBeat = ctx.currentTime;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.wake();
    if (this.ctx) this.bus.gain.setTargetAtTime(enabled ? 0.34 : 0, this.ctx.currentTime, 0.05);
  }

  tone(time, from, to, duration, volume, type = 'sine') {
    const voice = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, time);
    voice.frequency.exponentialRampToValueAtTime(to, time + duration);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + 0.013);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    voice.connect(gain).connect(this.bus);
    voice.start(time);
    voice.stop(time + duration);
  }

  event(type, combo = 1) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    if (type === 'launch') this.tone(now, 52, 240, 0.52, 0.2, 'sawtooth');
    if (type === 'charge') {
      const root = hz(70 + (combo % 5));
      [1, 1.5, 2.24].forEach((ratio, i) => this.tone(now + i * 0.045, root * ratio, root * ratio * 1.04, 0.3, 0.14, 'triangle'));
    }
    if (type === 'victory' || type === 'sector') {
      [55, 62, 67, 74].forEach((note, i) => this.tone(now + i * 0.095, hz(note), hz(note), 0.48, 0.16, 'triangle'));
    }
    if (type === 'impact') {
      const hit = this.ctx.createBufferSource();
      hit.buffer = this.noise;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1850, now);
      filter.frequency.exponentialRampToValueAtTime(130, now + 0.24);
      const amp = this.ctx.createGain();
      amp.gain.setValueAtTime(0.75, now);
      amp.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      hit.connect(filter).connect(amp).connect(this.bus);
      hit.start(now);
      hit.stop(now + 0.29);
      this.tone(now, 141, 31, 0.31, 0.33, 'triangle');
    }
  }

  update(flight) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const time = this.ctx.currentTime;
    const racing = this.enabled && flight.phase === 'playing';
    this.engineGain.gain.setTargetAtTime(racing ? 0.17 : 0, time, 0.12);
    if (!racing) {
      this.nextBeat = time;
      return;
    }
    this.engine.frequency.setTargetAtTime(31 + flight.speed * 0.81 + Math.abs(flight.bank) * 9, time, 0.09);
    if (this.nextBeat < time - 0.2) this.nextBeat = time;
    while (this.nextBeat < time + 0.055) {
      const note = hz(NOTES[this.beat % NOTES.length]);
      this.tone(this.nextBeat, note, note * 0.995, 0.22, this.beat % 2 ? 0.069 : 0.105, 'triangle');
      if (this.beat % 4 === 0) this.tone(this.nextBeat, 94, 34, 0.15, 0.31);
      this.beat++;
      this.nextBeat += flight.boost > 0 ? 0.19 : 0.245;
    }
  }
}
