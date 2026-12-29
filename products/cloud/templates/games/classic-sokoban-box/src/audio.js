// Short timber, steel and relay sounds synthesized from an original warehouse palette.
export function createAudio() {
  let context;
  let timber;
  function unlock() {
    try {
      context ??= new AudioContext();
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Puzzle play works when the browser has no audio device.
    }
  }

  function voice(time, start, end, length, volume, wave = 'sine') {
    const source = context.createOscillator();
    const envelope = context.createGain();
    source.type = wave;
    source.frequency.setValueAtTime(start, time);
    source.frequency.exponentialRampToValueAtTime(end, time + length);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + length);
    source.connect(envelope).connect(context.destination);
    source.start(time);
    source.stop(time + length);
  }

  function scrape(time, frequency, volume) {
    if (!timber) {
      timber = context.createBuffer(1, Math.ceil(context.sampleRate * 0.14), context.sampleRate);
      const samples = timber.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = timber;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 0.8;
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.13);
    source.connect(filter).connect(envelope).connect(context.destination);
    source.start(time);
  }

  function play(type, combo = 1) {
    if (context?.state !== 'running') return;
    const now = context.currentTime;
    switch (type) {
      case 'step':
        scrape(now, 620, 0.033);
        break;
      case 'bump':
        voice(now, 95, 45, 0.085, 0.08, 'triangle');
        break;
      case 'push':
      case 'dock':
        scrape(now, 290, 0.18);
        voice(now, 135, 57, 0.14, 0.12, 'triangle');
        if (type === 'dock') {
          const note = 523.25 * 2 ** (Math.min(combo - 1, 5) / 12);
          voice(now + 0.04, note, note * 0.998, 0.36, 0.10);
          voice(now + 0.08, note * 1.5, note * 1.496, 0.42, 0.06);
        }
        break;
      case 'victory':
        [523.25, 659.25, 783.99, 1046.5].forEach((note, index) =>
          voice(now + 0.13 + index * 0.11, note, note * 0.998, 0.56, 0.08, 'triangle'));
        break;
      case 'start':
      case 'undo':
        voice(now, type === 'start' ? 220 : 370, type === 'start' ? 330 : 228, 0.15, 0.07, 'triangle');
        break;
    }
  }
  return { unlock, play };
}
