export function createAudio() {
  let context;
  let master;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createDynamicsCompressor();
      master.threshold.value = -16;
      master.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function note(type, from, to, at, length, volume) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + Math.min(0.019, length / 3));
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    oscillator.connect(envelope).connect(master);
    oscillator.start(at);
    oscillator.stop(at + length + 0.02);
  }

  function play(kind, combo = 0) {
    if (!context || context.state !== 'running' || muted) return;
    const t = context.currentTime;
    switch (kind) {
      case 'bounce': {
        const pitch = 1 + Math.min(8, combo) * 0.055;
        note('sine', 370 * pitch, 112 * pitch, t, 0.19, 0.13);
        note('triangle', 630 * pitch, 430 * pitch, t + 0.014, 0.083, 0.045);
        break;
      }
      case 'spring':
        note('triangle', 175, 820, t, 0.24, 0.1);
        note('sine', 540, 1060, t + 0.045, 0.19, 0.075);
        note('sine', 1110, 880, t + 0.13, 0.115, 0.055);
        break;
      case 'fruit':
        [523, 784, 1047, 1319].forEach((hz, i) => note('sine', hz, hz * 0.99, t + i * 0.047, 0.24, 0.065));
        note('triangle', 240, 680, t, 0.16, 0.05);
        break;
      case 'win':
        [523, 659, 784, 1175, 1047].forEach((hz, i) => {
          note('triangle', hz, hz * 0.995, t + i * 0.091, 0.42, 0.064);
          note('sine', hz * 2, hz * 1.98, t + i * 0.091, 0.2, 0.028);
        });
        break;
      case 'loss':
        note('triangle', 268, 73, t, 0.42, 0.12);
        note('sine', 174, 50, t + 0.066, 0.43, 0.12);
        break;
      case 'start':
        note('sine', 262, 392, t, 0.12, 0.09);
        note('triangle', 523, 587, t + 0.075, 0.21, 0.075);
        break;
    }
  }

  return { unlock, play, setMuted: value => { muted = value; } };
}
