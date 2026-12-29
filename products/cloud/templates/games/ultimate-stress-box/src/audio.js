// Short material sounds built from pitched partials and a filtered air transient.
export function createAudio() {
  let context, master, air;
  let enabled = true;

  function unlock() {
    if (!enabled || !window.AudioContext) return;
    if (!context) {
      context = new AudioContext();
      master = context.createGain();
      master.gain.value = .38;
      master.connect(context.destination);
      air = context.createBuffer(1, Math.ceil(context.sampleRate * .065), context.sampleRate);
      const samples = air.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(time, start, end, duration, volume, type = 'sine') {
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(start, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + duration * .7);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .007);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    osc.connect(envelope).connect(master);
    osc.start(time);
    osc.stop(time + duration + .01);
  }

  function breath(time, frequency, volume) {
    const noise = context.createBufferSource();
    noise.buffer = air;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 1.15;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + .055);
    noise.connect(filter).connect(envelope).connect(master);
    noise.start(time);
  }

  function play({ kind, color = 0, combo = 1, size = 2 }) {
    if (!enabled || context?.state !== 'running') return;
    const time = context.currentTime;
    const pitch = [392, 440, 494, 587][color] * (1 + Math.min(combo - 1, 7) * .021);
    switch (kind) {
      case 'pop':
        breath(time, 2100 + color * 430, .21);
        voice(time, pitch * 1.27, 105 + color * 32, .12, .29);
        break;
      case 'sort':
        voice(time, pitch, pitch * .985, .27, .23);
        voice(time + .009, pitch * 2.76, pitch * 2.75, .10, .075);
        break;
      case 'stack':
        voice(time, 240 - size * 31, 130 - size * 15, .15, .27, 'triangle');
        voice(time + .024, pitch * .82, pitch * .77, .17, .10);
        break;
      case 'pick': voice(time, pitch * .63, pitch * .74, .085, .11); break;
      case 'reject': voice(time, 179, 112, .11, .09, 'triangle'); break;
      case 'complete':
        [392, 494, 587, 784].forEach((note, index) => voice(time + .12 + index * .085, note, note * .995, .48, .17));
        break;
    }
  }

  return {
    unlock,
    play,
    get enabled() { return enabled; },
    toggle() {
      enabled = !enabled;
      if (master) master.gain.setTargetAtTime(enabled ? .38 : 0, context.currentTime, .015);
      unlock();
      return enabled;
    },
  };
}
