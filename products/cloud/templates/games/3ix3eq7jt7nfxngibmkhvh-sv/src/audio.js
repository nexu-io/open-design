// Short rubber impacts and pitched coin partials share one unlocked audio bus.
export function createAudio() {
  let context;
  let bus;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = 0.33;
        bus.connect(context.destination);
      }
      if (context.state === 'suspended' || context.state === 'interrupted') context.resume().catch(() => {});
    } catch {
      context = null;
      bus = null;
    }
  }

  function voice(at, duration, start, end, volume, shape = 'sine') {
    const tone = context.createOscillator();
    const envelope = context.createGain();
    tone.type = shape;
    tone.frequency.setValueAtTime(start, at);
    tone.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    tone.connect(envelope).connect(bus);
    tone.addEventListener('ended', () => { tone.disconnect(); envelope.disconnect(); }, { once: true });
    tone.start(at);
    tone.stop(at + duration + 0.01);
  }

  function play(type, combo = 1) {
    if (!enabled || context?.state !== 'running') return;
    const at = context.currentTime;
    switch (type) {
      case 'cash': {
        const note = [659, 784, 880, 988, 1175, 1319][Math.min(combo - 1, 5)];
        voice(at, 0.14, 215, 74, 0.32, 'triangle');
        voice(at + 0.034, 0.18, note, note * 0.993, 0.2);
        voice(at + 0.037, 0.09, note * 2.74, note * 2.73, 0.075);
        break;
      }
      case 'draw':
        voice(at, 0.075, 235, 517, 0.085, 'triangle');
        break;
      case 'bumper':
        voice(at, 0.11, 380, 105, 0.15, 'triangle');
        break;
      case 'drop':
        voice(at, 0.24, 202, 48, 0.23, 'triangle');
        break;
      case 'upgrade':
        [523, 659, 1047].forEach((note, i) => voice(at + i * 0.055, 0.17, note, note * 1.01, 0.17));
        break;
      case 'victory':
        [523, 659, 784, 1047].forEach((note, i) => voice(at + i * 0.086, 0.3, note, note, 0.18, 'triangle'));
        break;
      case 'gameover':
        [277, 196].forEach((note, i) => voice(at + i * 0.14, 0.24, note, note * 0.55, 0.14, 'triangle'));
        break;
      case 'start':
        [349, 698].forEach((note, i) => voice(at + i * 0.06, 0.13, note, note * 1.08, 0.13));
        break;
    }
  }

  function toggle() {
    enabled = !enabled;
    if (enabled) unlock();
    if (bus) bus.gain.setTargetAtTime(enabled ? 0.33 : 0, context.currentTime, 0.015);
    return enabled;
  }

  return { unlock, play, toggle };
}
