export class CoreAudio {
  constructor() {
    this.enabled = false;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.context || this.context.state === 'closed') this.build();
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  build() {
    const ctx = new AudioContext();
    this.context = ctx;
    this.bus = ctx.createGain();
    this.bus.gain.value = .32;
    const guard = ctx.createDynamicsCompressor();
    this.bus.connect(guard).connect(ctx.destination);

    this.drone = ctx.createOscillator();
    this.drone.type = 'triangle';
    this.drone.frequency.value = 55;
    this.side = ctx.createOscillator();
    this.side.frequency.value = 82.4;
    this.murmur = ctx.createGain();
    this.murmur.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.frequency.value = 640;
    this.drone.connect(filter);
    this.side.connect(filter);
    filter.connect(this.murmur).connect(this.bus);
    this.drone.start();
    this.side.start();

    this.noise = ctx.createBuffer(1, ctx.sampleRate * .23, ctx.sampleRate);
    const samples = this.noise.getChannelData(0);
    let smooth = 0;
    for (let i = 0; i < samples.length; i++) {
      smooth = .82 * smooth + .18 * (Math.random() * 2 - 1);
      samples[i] = smooth;
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    this.unlock();
    if (!this.enabled) this.update(0, false, 55);
    return this.enabled;
  }

  update(energy, charging, pitch) {
    const ctx = this.context;
    if (ctx?.state !== 'running') return;
    const now = ctx.currentTime;
    this.bus.gain.setTargetAtTime(this.enabled ? .32 : 0, now, .033);
    this.drone.frequency.setTargetAtTime(pitch * .43 + energy * 58, now, .05);
    this.side.frequency.setTargetAtTime(pitch * .65 + energy * 89, now, .06);
    this.murmur.gain.setTargetAtTime(this.enabled && charging ? .028 + energy * .065 : 0, now, .045);
  }

  play(event, pitch) {
    if (!this.enabled || this.context?.state !== 'running') return;
    switch (event.type) {
      case 'start':
        this.tone(pitch, pitch * 1.5, 0, .22, .11);
        this.tone(pitch * 2, pitch * 2, .11, .28, .065);
        break;
      case 'pulse':
        this.tone(pitch * 1.5, pitch, 0, .24, .19, 'triangle');
        this.tone(pitch * (event.perfect ? 4 : 3), pitch * 2, .026, .3, .085);
        if (event.combo > 1) this.tone(pitch * 3, pitch * 4, .12, .22, .07);
        this.hiss(.07, 1650, .09);
        break;
      case 'overheat':
      case 'timeout':
        this.hiss(.21, 480, .22);
        this.tone(pitch, 46, 0, .32, .13, 'triangle');
        break;
      case 'miss':
        this.tone(pitch * .75, pitch * .48, 0, .16, .065);
        break;
      case 'particle':
        this.tone(pitch * 2, pitch * 3, 0, .15, .105);
        break;
      case 'style':
        this.tone(pitch * 3, pitch * 2.7, 0, .12, .07);
        break;
    }
  }

  tone(from, to, delay, length, gain, type = 'sine') {
    const ctx = this.context;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const envelope = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(to, start + length);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + .018);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
    osc.connect(envelope).connect(this.bus);
    osc.start(start);
    osc.stop(start + length);
  }

  hiss(length, frequency, volume) {
    const ctx = this.context;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    const fade = ctx.createGain();
    fade.gain.setValueAtTime(volume, now);
    fade.gain.exponentialRampToValueAtTime(.0001, now + length);
    source.connect(filter).connect(fade).connect(this.bus);
    source.start(now);
    source.stop(now + length);
  }
}
