import { PALETTE } from './config.js';

export function createAudio() {
  let context;
  let output;

  function unlock() {
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    if (!context) {
      context = new AudioEngine();
      output = context.createGain();
      output.gain.value = .29;
      const limiter = context.createDynamicsCompressor();
      output.connect(limiter).connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(type, from, to, length, volume, delay = 0, cutoff = 3400) {
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + length);
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + Math.min(.035, length / 3));
    envelope.gain.exponentialRampToValueAtTime(.001, start + length);
    oscillator.connect(filter).connect(envelope).connect(output);
    oscillator.start(start);
    oscillator.stop(start + length + .01);
  }

  function event(event, vehicle) {
    if (context?.state !== 'running') return;
    const pitch = vehicle ? PALETTE[vehicle.color].note : 523;
    switch (event.type) {
      case 'dispatch':
        voice('sawtooth', 61, vehicle.seats > 2 ? 115 : 162, .35, .15, 0, 295);
        voice('triangle', 140, 211, .16, .07, .12, 440);
        break;
      case 'board':
        voice('sine', pitch * .87, pitch, .115, .16);
        voice('triangle', pitch * 2, pitch * 1.99, .055, .055, .027);
        break;
      case 'depart': {
        const base = 392 * 2 ** ((Math.min(event.combo, 5) - 1) / 12);
        [1, 1.25, 1.5].forEach((ratio, index) => voice('triangle', base * ratio, base * ratio, .25, .13, index * .052));
        break;
      }
      case 'blocked':
        voice('square', 228, 202, .13, .13, 0, 490);
        voice('triangle', 188, 153, .15, .09, .045, 590);
        break;
      case 'win':
        [523, 659, 784, 1047, 784, 1047].forEach((note, index) => voice('triangle', note, note, .43, .17, index * .096));
        break;
      case 'loss':
        [294, 247, 196].forEach((note, index) => voice('sawtooth', note, note * .84, .34, .11, index * .13, 620));
        break;
    }
  }

  return { unlock, event };
}
