const signatures = {
  star: [220, 330, 554, 880],
  planet: [164, 247, 330, 494],
  human: [392, 587, 784],
  asteroid: [118, 87],
  blackhole: [148, 99, 55, 37],
  clear: [220, 330, 440, 554, 660, 880],
  error: [105, 74],
  undo: [370, 240],
};

export function createAudio(initialMuted) {
  let context;
  let output;
  let muted = initialMuted;

  function unlock() {
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine || muted) return;
    try {
      if (!context) {
        context = new AudioEngine();
        output = context.createGain();
        output.gain.value = 0.32;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = undefined;
    }
  }

  function tone(frequency, start, duration, shape, amplitude, end = frequency) {
    const wave = context.createOscillator();
    const gain = context.createGain();
    wave.type = shape;
    wave.frequency.setValueAtTime(frequency, start);
    wave.frequency.exponentialRampToValueAtTime(end, start + duration);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(amplitude, start + Math.min(0.04, duration / 4));
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    wave.connect(gain).connect(output);
    wave.start(start);
    wave.stop(start + duration + 0.02);
    wave.onended = () => { wave.disconnect(); gain.disconnect(); };
  }

  function play(kind, linked = 0) {
    unlock();
    if (muted || !context || !signatures[kind]) return;
    const now = context.currentTime + 0.01;
    const dark = kind === 'blackhole' || kind === 'asteroid';
    const step = kind === 'clear' ? 0.092 : 0.043;
    signatures[kind].forEach((frequency, i) => {
      tone(frequency, now + i * step, dark ? 0.28 : 0.34, dark ? 'triangle' : 'sine', 0.18 / (1 + i * 0.2), dark ? frequency * 0.58 : frequency);
    });
    if (dark) tone(49, now, 0.35, 'sine', 0.2, 28);
    if (linked) {
      tone(1047, now + 0.15, 0.36, 'sine', 0.12);
      tone(1568, now + 0.21, 0.4, 'sine', 0.09);
    }
  }

  return {
    play,
    unlock,
    setMuted(next) {
      muted = next;
      if (output) output.gain.setTargetAtTime(muted ? 0 : 0.32, context.currentTime, 0.025);
      if (!muted) unlock();
    },
  };
}
