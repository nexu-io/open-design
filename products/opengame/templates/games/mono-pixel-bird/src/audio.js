export function createArcadeAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    if (muted) return;
    try {
      context ??= new AudioContext();
      if (!output) {
        output = context.createGain();
        output.gain.value = 0.55;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Audio is optional when the browser or embed blocks it.
    }
  }

  function tone(wave, from, to, length, volume, offset = 0) {
    const time = context.currentTime + offset;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + length);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + length);
    oscillator.connect(envelope).connect(output);
    oscillator.start(time);
    oscillator.stop(time + length);
  }

  function impact() {
    const length = 0.16;
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * length), context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3 * 0.32;
    }
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    noise.buffer = buffer;
    filter.type = 'lowpass';
    filter.frequency.value = 870;
    noise.connect(filter).connect(output);
    noise.start();
    tone('triangle', 140, 39, 0.24, 0.22);
  }

  return {
    unlock,
    setMuted(value) {
      muted = value;
      if (output) output.gain.setTargetAtTime(muted ? 0 : 0.55, context.currentTime, 0.015);
    },
    play(event, combo) {
      if (muted || !output || context.state !== 'running') return;
      switch (event) {
        case 'flap':
          tone('square', 191, 504, 0.074, 0.065);
          tone('triangle', 294, 680, 0.085, 0.1, 0.015);
          break;
        case 'point':
          tone('triangle', 654, 733, 0.12, 0.13);
          break;
        case 'perfect': {
          const lift = 1 + Math.min(combo - 1, 6) * 0.053;
          tone('square', 660 * lift, 740 * lift, 0.095, 0.06);
          tone('triangle', 990 * lift, 1320 * lift, 0.15, 0.13, 0.06);
          break;
        }
        case 'crash':
          impact();
          break;
        case 'clear':
          [392, 523, 659, 784].forEach((note, index) => {
            tone('triangle', note, note * 1.01, 0.31, 0.15, index * 0.095 + 0.14);
          });
          break;
      }
    },
  };
}
