export function createAudio() {
  let context;
  let output;
  let thread;
  let enabled = true;

  function wake() {
    if (!enabled || !window.AudioContext) return;
    if (!context) {
      context = new AudioContext();
      output = context.createGain();
      output.gain.value = .48;
      output.connect(context.destination);
      thread = context.createBuffer(1, Math.ceil(context.sampleRate * .21), context.sampleRate);
      const data = thread.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function envelope(source, start, length, volume) {
    const amp = context.createGain();
    amp.gain.setValueAtTime(.001, start);
    amp.gain.exponentialRampToValueAtTime(volume, start + .008);
    amp.gain.exponentialRampToValueAtTime(.001, start + length);
    amp.connect(output);
    source.start(start);
    source.stop(start + length);
    source.addEventListener('ended', () => amp.disconnect(), { once: true });
    return amp;
  }

  function pluck(frequency, start, length, volume, bend = .83) {
    const osc = context.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(frequency, start);
    osc.frequency.exponentialRampToValueAtTime(frequency * bend, start + length * .58);
    osc.connect(envelope(osc, start, length, volume));
  }

  function felt(center, start, length, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    source.buffer = thread;
    filter.type = 'bandpass';
    filter.Q.value = .9;
    filter.frequency.setValueAtTime(center, start);
    filter.frequency.exponentialRampToValueAtTime(center * .33, start + length);
    source.connect(filter);
    filter.connect(envelope(source, start, length, volume));
  }

  function play(kind) {
    if (!enabled || context?.state !== 'running') return;
    const t = context.currentTime + .005;
    switch (kind) {
      case 'pick': pluck(380, t, .06, .09); break;
      case 'weave':
        felt(2300, t, .12, .22);
        pluck(295, t + .025, .12, .18, 1.09);
        break;
      case 'merge':
        felt(1700, t, .08, .2);
        [393, 523, 659].forEach((n, i) => pluck(n, t + i * .035, .19, .2, .98));
        break;
      case 'assemble':
        [262, 392, 523, 784].forEach((n, i) => pluck(n, t + i * .054, .24, .2, .99));
        felt(1800, t + .07, .17, .2);
        break;
      case 'hit':
        pluck(165, t, .13, .32, .3);
        felt(1400, t + .02, .13, .34);
        pluck(750, t + .038, .17, .12, .93);
        break;
      case 'miss':
        felt(3100, t, .17, .28);
        pluck(180, t + .04, .14, .15, .54);
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((n, i) => pluck(n, t + .11 + i * .07, .28, .22, .99));
        break;
      case 'loss':
        [294, 220, 147].forEach((n, i) => pluck(n, t + .11 + i * .09, .24, .17, .9));
        break;
    }
  }

  function toggle() {
    enabled = !enabled;
    if (enabled) wake();
    if (output) output.gain.value = enabled ? .48 : 0;
    return enabled;
  }

  return { wake, play, toggle };
}
