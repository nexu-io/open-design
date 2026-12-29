const ROOTS = [261.63, 220, 174.61, 196];
const PULSE = 0.27;

export function createAudio() {
  let context;
  let master;
  let enabled = true;
  let noteIndex = 0;
  let nextBeat = 0;

  function unlock() {
    if (!enabled || !window.AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        master = context.createGain();
        master.gain.value = 0.48;
        master.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Audio is optional on devices that cannot create a context.
    }
  }

  function voice({ from, to = from, offset = 0, duration, volume, wave = 'sine', purr = false }) {
    if (!enabled || context?.state !== 'running') return;
    const start = context.currentTime + offset;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration * 0.86);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + 0.025);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(envelope);
    envelope.connect(master);
    if (purr) {
      const flutter = context.createOscillator();
      const depth = context.createGain();
      flutter.frequency.value = 27;
      depth.gain.value = 18;
      flutter.connect(depth);
      depth.connect(oscillator.frequency);
      flutter.start(start);
      flutter.stop(start + duration);
    }
    oscillator.start(start);
    oscillator.stop(start + duration + 0.015);
  }

  function play(type, state) {
    const chime = (notes, spacing) => notes.forEach((from, i) =>
      voice({ from, offset: i * spacing, duration: 0.23, volume: 0.15, wave: 'triangle' }));
    if (type === 'start') {
      noteIndex = 0;
      nextBeat = 0;
      chime([392, 523.25, 659.25, 783.99], 0.07);
    }
    if (type === 'fish') {
      const base = 659.25 * 2 ** (Math.min(state.combo - 1, 7) / 12);
      chime([base, base * 1.5], 0.055);
    }
    if (type === 'jump') voice({ from: 325, to: 825, duration: 0.24, volume: 0.15, wave: 'triangle' });
    if (type === 'slide') voice({ from: 235, to: 71, duration: 0.27, volume: 0.13, purr: true });
    if (type === 'lane') voice({ from: 440, to: 315, duration: 0.085, volume: 0.06 });
    if (type === 'dodge') chime([540, 810], 0.043);
    if (type === 'hit') voice({ from: 151, to: 52, duration: 0.33, volume: 0.26, wave: 'triangle', purr: true });
    if (type === 'win') chime([523.25, 659.25, 783.99, 1046.5, 1318.51], 0.103);
    if (type === 'loss') chime([329.63, 293.66, 196], 0.12);
  }

  function update(playing) {
    if (!playing || !enabled || context?.state !== 'running') {
      nextBeat = 0;
      return;
    }
    const now = context.currentTime;
    if (nextBeat > now + 0.024) return;
    const root = ROOTS[Math.floor(noteIndex / 4) % ROOTS.length];
    const beat = noteIndex % 4;
    const interval = [1, 2.5, 1.5, 2][beat];
    if (beat % 2 === 0) voice({ from: root / 2, duration: 0.22, volume: 0.105, purr: beat === 0 });
    voice({ from: root * interval, duration: 0.14, volume: 0.055, wave: 'triangle' });
    nextBeat = Math.max(nextBeat, now) + PULSE + (beat % 2 ? -0.035 : 0.035);
    noteIndex++;
  }

  function toggle() {
    enabled = !enabled;
    if (enabled) unlock();
    if (master) master.gain.setTargetAtTime(enabled ? 0.48 : 0, context.currentTime, 0.03);
    return enabled;
  }
  return { unlock, play, update, toggle };
}
