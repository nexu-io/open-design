export function createAudio(muted = false) {
  let context;
  let output;
  let tapNoise;

  function unlock() {
    if (muted) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .52;
        output.connect(context.destination);
        tapNoise = context.createBuffer(1, Math.floor(context.sampleRate * .085), context.sampleRate);
        const samples = tapNoise.getChannelData(0);
        for (let i = 0; i < samples.length; i += 1) {
          samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2;
        }
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Audio can be unavailable in embedded previews.
    }
  }

  function voice(at, from, to, duration, volume, type = 'sine') {
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.type = type;
    tone.frequency.setValueAtTime(from, at);
    tone.frequency.exponentialRampToValueAtTime(to, at + duration * .75);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    tone.connect(gain);
    gain.connect(output);
    tone.start(at);
    tone.stop(at + duration + .012);
  }

  function cushion(at, brightness, volume) {
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    noise.buffer = tapNoise;
    filter.type = 'lowpass';
    filter.frequency.value = brightness;
    gain.gain.value = volume;
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(output);
    noise.start(at);
  }

  function bells(notes, at, spacing = .074) {
    notes.forEach((note, index) => {
      const start = at + index * spacing;
      voice(start, note, note * .996, .29, .13, 'triangle');
      voice(start, note * 2.01, note * 2.01, .15, .027);
    });
  }

  function play(event, data) {
    if (!context || !output || !tapNoise || context.state !== 'running' || muted) return;
    const at = context.currentTime;
    switch (event) {
      case 'start':
        bells([392, 523.25, 659.25], at);
        break;
      case 'jump':
        voice(at, 219, 503, .135, .22);
        voice(at + .014, 581, 870, .075, .042, 'triangle');
        break;
      case 'land':
        cushion(at, 760, .32);
        voice(at, 144, 81, .13, .22);
        if (data.perfect) {
          const root = [659.25, 783.99, 880, 987.77, 1046.5][Math.min(data.combo - 1, 4)];
          bells([root, root * 1.5], at + .014, .058);
        } else {
          voice(at + .02, 349.23, 333, .156, .09, 'triangle');
        }
        break;
      case 'win':
        bells([523.25, 659.25, 783.99, 1046.5, 1318.51], at + .16, .1);
        break;
      case 'loss':
        cushion(at, 425, .43);
        voice(at, 244, 98, .24, .19, 'triangle');
        voice(at + .11, 329.63, 261.63, .31, .1);
        break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (output) output.gain.setTargetAtTime(value ? .0001 : .52, context.currentTime, .012);
  }

  return { unlock, play, setMuted };
}
