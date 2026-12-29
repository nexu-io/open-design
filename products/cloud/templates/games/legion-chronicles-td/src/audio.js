// An antiphonal horn, a frame drum, and foley synthesized from filtered air.
export class LegionAudio {
  constructor() {
    this.muted = false;
    this.last = {};
  }

  unlock() {
    try {
      const Audio = window.AudioContext ?? window.webkitAudioContext;
      if (!Audio) return;
      if (!this.context) {
        this.context = new Audio();
        this.master = this.context.createGain();
        this.master.gain.value = this.muted ? 0 : 0.44;
        const limiter = this.context.createDynamicsCompressor();
        this.master.connect(limiter).connect(this.context.destination);
        const size = Math.ceil(this.context.sampleRate * 0.85);
        this.air = this.context.createBuffer(1, size, this.context.sampleRate);
        const channel = this.air.getChannelData(0);
        for (let i = 0; i < size; i++) channel[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Sound remains optional when the browser disables Web Audio.
    }
  }

  mute(value) {
    this.muted = value;
    if (this.master) this.master.gain.setTargetAtTime(value ? 0 : 0.44, this.context.currentTime, 0.025);
  }

  envelope(source, at, duration, volume, accent = 0.018) {
    const amp = this.context.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.linearRampToValueAtTime(volume, at + accent);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(amp).connect(this.master);
  }

  tone(at, from, to, duration, volume, shape, accent) {
    const voice = this.context.createOscillator();
    voice.type = shape;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + duration);
    this.envelope(voice, at, duration, volume, accent);
    voice.start(at);
    voice.stop(at + duration + 0.005);
  }

  breath(at, pitch, end, duration, volume) {
    const source = this.context.createBufferSource();
    source.buffer = this.air;
    const reed = this.context.createBiquadFilter();
    reed.type = 'bandpass';
    reed.Q.value = 0.95;
    reed.frequency.setValueAtTime(pitch, at);
    reed.frequency.exponentialRampToValueAtTime(end, at + duration);
    source.connect(reed);
    this.envelope(reed, at, duration, volume, 0.009);
    source.start(at);
    source.stop(at + duration + 0.005);
  }

  drum(at, power = 1) {
    this.tone(at, 117, 43, 0.27, 0.48 * power, 'sine', 0.008);
    this.breath(at, 530, 130, 0.32, 0.28 * power);
  }

  horn(at, root, duration, volume) {
    this.tone(at, root * 0.987, root, duration, volume, 'triangle', 0.09);
    this.tone(at, root * 2.01, root * 2, duration * 0.83, volume * 0.24, 'triangle', 0.06);
    this.breath(at, 740, 340, 0.19, volume * 0.4);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const name = event.kind === 'strike' ? event.type : event.kind;
    const cooldown = { spawn: 0.08, knight: 0.12, archer: 0.14, siege: 0.2, gate: 0.16, fall: 0.15 }[name] ?? 0.04;
    if (now - (this.last[name] ?? -1) < cooldown) return;
    this.last[name] = now;
    switch (name) {
      case 'wave':
        this.horn(now, 98, 0.62, 0.20);
        this.drum(now + 0.16, 0.42);
        this.horn(now + 0.28, 130.8, 0.68, 0.15);
        break;
      case 'spawn':
        if (event.side === 'ally') this.horn(now, { knight: 146.8, archer: 220, siege: 110 }[event.type], 0.31, 0.16);
        else this.drum(now, 0.17);
        break;
      case 'knight':
        this.breath(now, 2320, 810, 0.13, 0.22);
        this.tone(now, 564, 402, 0.14, 0.07, 'triangle');
        break;
      case 'archer':
        this.breath(now, 3000, 860, 0.16, 0.18);
        break;
      case 'siege':
      case 'gate':
        this.drum(now, event.type === 'siege' ? 0.74 : 0.49);
        this.breath(now + 0.04, 1050, 205, 0.40, 0.17);
        break;
      case 'fall':
        if (event.combo) this.tone(now, 330 + Math.min(event.combo, 5) * 48, 384 + Math.min(event.combo, 5) * 48, 0.24, 0.09, 'triangle');
        break;
      case 'volley':
        for (let i = 0; i < 5; i++) this.breath(now + i * 0.047, 3900 - i * 280, 500, 0.30, 0.25);
        this.drum(now + 0.18, 0.59);
        break;
      case 'rally':
        [146.8, 220, 293.7].forEach((note, i) => this.horn(now + i * 0.105, note, 0.59, 0.18));
        break;
      case 'win':
      case 'loss': {
        const notes = name === 'win' ? [146.8, 220, 293.7, 370] : [146.8, 123.5, 98];
        notes.forEach((note, i) => this.horn(now + i * 0.155, note, 0.77, 0.23));
        this.drum(now, 0.8);
        break;
      }
    }
  }
}
