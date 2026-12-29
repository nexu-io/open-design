// The freehub follows wheel speed. Dirt impacts use a short, filtered gravel burst.
export function createAudio() {
  let context, master, gravel, muted = false, nextClick = 0;

  function unlock() {
    if (muted) return;
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      context = new Audio();
      master = context.createGain();
      master.gain.value = .55;
      master.connect(context.destination);
      gravel = context.createBuffer(1, Math.ceil(context.sampleRate * .22), context.sampleRate);
      const data = gravel.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(hz, end, duration, volume, type = 'sine', delay = 0) {
    const at = context.currentTime + delay;
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(hz, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .004);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    voice.connect(envelope).connect(master);
    voice.start(at);
    voice.stop(at + duration);
  }

  function grit(frequency, length, volume, mode = 'bandpass') {
    const at = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = gravel;
    filter.type = mode;
    filter.frequency.value = frequency;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    source.connect(filter).connect(envelope).connect(master);
    source.start(at);
    source.stop(at + length);
  }

  function available() { return !muted && context?.state === 'running'; }

  function update(ride) {
    const s = ride.state;
    if (!available() || s.phase !== 'playing' || !s.grounded || context.currentTime < nextClick) return;
    nextClick = context.currentTime + 21 / s.speed;
    if (s.pedal) {
      grit(860 + s.speed * 2.2, .029, .047);
      tone(138, 96, .045, .026, 'triangle');
    } else grit(3200, .018, .031, 'highpass');
  }

  function onEvent({ kind, force, combo }) {
    if (!available()) return;
    switch (kind) {
      case 'hop': tone(145, 300, .12, .067, 'triangle'); grit(1440, .07, .14); break;
      case 'land':
        tone(100, 44, .12, Math.min(.13, force / 2400), 'triangle');
        grit(560 + force * 2, .13, .20);
        break;
      case 'coin': {
        const note = [660, 784, 880, 988, 1175][Math.min(combo, 5) - 1];
        tone(note, note, .16, .085, 'triangle');
        tone(note * 1.5, note * 1.49, .12, .043, 'sine', .03);
        break;
      }
      case 'airtime': tone(440, 660, .24, .081, 'sine'); break;
      case 'victory': [392, 494, 587, 784].forEach((note, i) => tone(note, note, .30, .10, 'triangle', i * .10)); break;
      case 'gameover': tone(153, 37, .34, .14, 'triangle'); grit(360, .21, .42, 'lowpass'); break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (master) master.gain.setTargetAtTime(value ? 0 : .55, context.currentTime, .035);
    if (!value) unlock();
  }

  return { unlock, update, onEvent, setMuted };
}
