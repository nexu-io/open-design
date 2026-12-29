const NOTES = [146.83, 220, 261.63, 293.66, 349.23, 440, 523.25, 587.33];

export class PulseAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.context = null;
    this.lastHit = -Infinity;
    this.lastReturn = -Infinity;
  }

  unlock() {
    if (this.muted) return;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.bus = this.context.createGain();
      this.bus.gain.value = 0.55;
      this.limiter = this.context.createDynamicsCompressor();
      this.bus.connect(this.limiter).connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (this.context) {
      this.bus.gain.setTargetAtTime(muted ? 0 : 0.55, this.context.currentTime, 0.018);
    }
  }

  // Each voice is shaped before it reaches the mix bus, so dense cascades stay legible.
  voice(type, frequency, endFrequency, volume, duration, offset = 0, pan = 0) {
    const ctx = this.context;
    const start = ctx.currentTime + offset;
    const osc = ctx.createOscillator();
    const envelope = ctx.createGain();
    const stereo = ctx.createStereoPanner();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    osc.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + 0.013);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    stereo.pan.value = pan;
    osc.connect(envelope).connect(stereo).connect(this.bus);
    osc.start(start);
    osc.stop(start + duration + 0.002);
    osc.onended = () => {
      osc.disconnect();
      envelope.disconnect();
      stereo.disconnect();
    };
  }

  event(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const time = this.context.currentTime;
    const pan = event.x == null ? 0 : Math.max(-0.8, Math.min(0.8, (event.x - 180) / 180));
    const play = (type, start, end, vol, length, delay = 0) =>
      this.voice(type, start, end, vol, length, delay, pan);
    const melody = (notes, spacing, duration, volume) => notes.forEach((note, i) =>
      play('triangle', note, note * 0.998, volume, duration, spacing * i));
    switch (event.type) {
      case 'start':
        melody([293.66, 440, 587.33], 0.056, 0.22, 0.082);
        break;
      case 'fire':
        play('triangle', 173, 620, 0.15, 0.24);
        play('sine', 305, 92, 0.17, 0.19);
        break;
      case 'hit': {
        if (time - this.lastHit < 0.033) break;
        this.lastHit = time;
        const note = NOTES[event.hp % NOTES.length] * 2;
        play('sine', note * 1.5, note, 0.092, 0.093);
        play('triangle', note * 2, note * 1.13, 0.029, 0.065);
        break;
      }
      case 'break': {
        const note = NOTES[Math.min(event.chain, NOTES.length - 1)];
        play('triangle', note, note * 0.97, 0.115, 0.18);
        play('sine', note * 2, note * 1.98, 0.075, 0.19, 0.022);
        break;
      }
      case 'blast':
        if (event.effect === 'nova') {
          play('sine', 158, 36, 0.27, 0.46);
          play('triangle', 209, 53, 0.12, 0.31);
          melody([440, 659.25, 880], 0.034, 0.19, 0.09);
        } else {
          const slope = event.effect === 'column' ? 2 : 1;
          play('sawtooth', 940 * slope, 106 * slope, 0.079, 0.31);
          play('triangle', 221, 777, 0.12, 0.27);
          if (event.effect === 'cross') play('square', 137, 382, 0.038, 0.2, 0.04);
        }
        break;
      case 'orb':
        melody([587.33, 880, 1174.66], 0.044, 0.18, 0.078);
        break;
      case 'return':
        if (time - this.lastReturn < 0.08) break;
        this.lastReturn = time;
        play('sine', 455, 203, 0.047, 0.09);
        break;
      case 'recall':
        play('triangle', 615, 112, 0.12, 0.32);
        break;
      case 'shift':
        play('sine', 98, 46, 0.11, 0.19);
        break;
      case 'victory':
        melody([293.66, 440, 587.33, 698.46, 880, 1174.66], 0.095, 0.46, 0.12);
        break;
      case 'gameover':
        melody([261.63, 220, 146.83, 73.42], 0.16, 0.44, 0.14);
        break;
    }
  }
}
