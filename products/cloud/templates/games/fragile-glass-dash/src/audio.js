export function createGlassAudio() {
  let context, output, splinters;
  let muted = false;
  const overtones = [1, 2.76, 5.39, 8.93];

  function wake() {
    if (muted) return;
    try {
      if (!context) {
        context = new AudioContext();
        output = context.createGain();
        output.gain.value = .58;
        output.connect(context.destination);
        splinters = context.createBuffer(1, Math.floor(context.sampleRate * .26), context.sampleRate);
        const data = splinters.getChannelData(0);
        for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (data.length * .22));
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Audio is optional when the host device does not expose it.
    }
  }

  function crystal(pitch, at, strength, length = .46) {
    overtones.forEach((ratio, index) => {
      const mode = context.createOscillator();
      const envelope = context.createGain();
      const duration = length / (1 + index * .55);
      mode.frequency.value = pitch * ratio;
      envelope.gain.setValueAtTime(.0001, at);
      envelope.gain.exponentialRampToValueAtTime(strength / (1 + index * 1.7), at + .006);
      envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
      mode.connect(envelope).connect(output);
      mode.start(at);
      mode.stop(at + duration);
    });
  }

  function play(type, combo = 0) {
    if (muted || !output || context.state === 'closed') return;
    const now = context.currentTime;
    if (type === 'break') {
      const grit = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const spread = context.createGain();
      grit.buffer = splinters;
      filter.type = 'bandpass';
      filter.Q.value = .82;
      filter.frequency.setValueAtTime(5400, now);
      filter.frequency.exponentialRampToValueAtTime(780, now + .23);
      spread.gain.value = .35;
      grit.connect(filter).connect(spread).connect(output);
      grit.start(now);
      [1030, 1510, 740, 470, 285].forEach((pitch, i) => crystal(pitch, now + i * .021, .11 / (1 + i * .22), .3));
    } else if (type === 'clear') {
      const scale = [587, 659, 784, 880, 988, 1175];
      crystal(scale[Math.min(combo, scale.length - 1)], now, combo ? .15 : .075);
      if (combo > 1) crystal(1175, now + .055, .055, .28);
    } else {
      const notes = type === 'finish' ? [523, 659, 784, 1047] : [392, 587, 784];
      notes.forEach((pitch, i) => crystal(pitch, now + i * .083, .12, .64));
    }
  }

  return {
    wake, play,
    setMuted(value) {
      muted = value;
      if (output) output.gain.setTargetAtTime(value ? 0 : .58, context.currentTime, .025);
    },
  };
}
