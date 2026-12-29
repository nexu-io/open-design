// A short FM pluck and filtered air pop give each answer its own game-show cue.
export function createAudio() {
  let context;
  let output;
  let enabled = true;

  function wake() {
    if (!enabled) return;
    try {
      if (!context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        context = new Audio();
        output = context.createGain();
        output.gain.value = .23;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = undefined;
    }
  }

  function pluck(frequency, time, length, volume, bend = 1) {
    const carrier = context.createOscillator();
    const modulator = context.createOscillator();
    const depth = context.createGain();
    const envelope = context.createGain();
    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(frequency, time);
    carrier.frequency.exponentialRampToValueAtTime(frequency * bend, time + length);
    modulator.frequency.value = frequency * 2.01;
    depth.gain.setValueAtTime(frequency * 1.2, time);
    depth.gain.exponentialRampToValueAtTime(1, time + length * .65);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    modulator.connect(depth).connect(carrier.frequency);
    carrier.connect(envelope).connect(output);
    for (const voice of [carrier, modulator]) {
      voice.start(time);
      voice.stop(time + length);
    }
  }

  function pop(time) {
    const length = .15;
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * length), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 4;
    }
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2100, time);
    filter.frequency.exponentialRampToValueAtTime(430, time + length);
    source.buffer = buffer;
    source.connect(filter).connect(output);
    source.start(time);
  }

  function play(type, value = 0) {
    if (!enabled || !context || context.state === 'closed') return;
    const now = context.currentTime + .012;
    const riff = (notes, spacing, length) => notes.forEach((frequency, i) => pluck(frequency, now + i * spacing, length, .30));
    switch (type) {
      case 'select': pluck(440, now, .10, .22, 1.14); break;
      case 'start': riff([329.63, 440, 554.37, 659.25], .063, .22); break;
      case 'correct': {
        const base = 440 * 2 ** ((Math.min(value, 5) - 1) / 12);
        riff([base, base * 1.5, base * 2], .059, .28);
        break;
      }
      case 'wrong':
      case 'timeout':
        pop(now);
        pluck(type === 'timeout' ? 165 : 207.65, now + .022, .24, .36, .59);
        break;
      case 'warning': pluck(value === 1 ? 784 : 659, now, .12, .17, .86); break;
      case 'victory': riff([392, 494, 587, 784, 988], .096, .38); break;
      case 'gameover': riff([392, 329.63, 261.63], .13, .30); break;
    }
  }

  return {
    wake, play,
    setEnabled(value) {
      enabled = value;
      if (output) output.gain.setTargetAtTime(value ? .23 : 0, context.currentTime, .015);
    },
  };
}
