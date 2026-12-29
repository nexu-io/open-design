// A short steel ring layered with the dry bite of the timber.
export function createAudio() {
  let context;
  let output;
  let grain;
  let enabled = true;
  let available = true;

  function unlock() {
    if (!enabled || !available) return;
    try {
      if (!context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) {
          available = false;
          return;
        }
        context = new Audio();
        output = context.createGain();
        output.gain.value = .52;
        output.connect(context.destination);
        grain = context.createBuffer(1, context.sampleRate * .24, context.sampleRate);
        const samples = grain.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      available = false;
    }
  }

  function resonance(time, frequency, end, duration, volume, shape = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .006);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  function rasp(time, frequency, end, duration, volume, q) {
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    noise.buffer = grain;
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .005);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    noise.connect(filter).connect(envelope).connect(output);
    noise.start(time);
    noise.stop(time + duration);
  }

  function play(event) {
    if (!enabled || context?.state !== 'running') return;
    const now = context.currentTime;
    const color = event.owner === 0 ? 1 : 1.16;
    switch (event.type) {
      case 'throw':
        rasp(now, 540, 3290 * color, .13, .16, 1.45);
        break;
      case 'hit':
        resonance(now, 178, 62, .095, .34, 'triangle');
        rasp(now, 1200, 310, .063, .48, .85);
        resonance(now + .009, 1550 * color, 1330 * color, .12, .055);
        if (event.precision) resonance(now + .054, 2100 * color, 2095 * color, .18, .055);
        break;
      case 'clash':
        rasp(now, 3620, 930, .14, .34, 2.5);
        resonance(now, 1180, 712, .21, .19, 'triangle');
        resonance(now + .014, 1830, 1610, .25, .09);
        break;
      case 'round':
        [392, 494, 659].slice(0, event.matchOver ? 3 : 2).forEach((frequency, index) => {
          const start = now + .17 + index * .072;
          resonance(start, frequency * color, frequency * color * .998, .22, .067, 'triangle');
        });
        break;
    }
  }

  return {
    unlock, play,
    toggle() {
      enabled = !enabled;
      if (enabled) unlock();
      if (output) output.gain.setTargetAtTime(enabled ? .52 : 0, context.currentTime, .018);
      return enabled;
    },
  };
}
