export function createAudio() {
  let context, output, noise;
  let muted = false;
  let lastBounce = -1;

  function unlock() {
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      context = new Audio();
      output = context.createGain();
      output.gain.value = muted ? 0 : .48;
      output.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate / 2, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function pluck(hz, end, at, duration, volume, type = 'sine') {
    const voice = context.createOscillator();
    const gain = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(hz, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + duration);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    voice.connect(gain).connect(output);
    voice.start(at);
    voice.stop(at + duration);
  }

  function texture(at, length, frequency, level, type = 'bandpass') {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noise;
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * .38, at + length);
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    source.connect(filter).connect(gain).connect(output);
    source.start(at);
    source.stop(at + length);
  }

  function play(event, data = {}) {
    if (!context || muted || context.state !== 'running') return;
    const at = context.currentTime;
    switch (event) {
      case 'shot':
        pluck(420 + data.power * 180, 130, at, .083, .12 + data.power * .13, 'triangle');
        texture(at, .11, 2200, .11 + data.power * .13, 'highpass');
        break;
      case 'bounce':
        if (at - lastBounce < .046) break;
        lastBounce = at;
        pluck(data.material === 'stone' ? 810 : 325, 190, at, .065, .06 + data.power * .17, 'triangle');
        break;
      case 'water':
        texture(at, .36, 1800, .4, 'lowpass');
        pluck(215, 69, at + .03, .19, .24);
        pluck(163, 81, at + .10, .16, .09);
        break;
      case 'cup':
        pluck(183, 65, at, .12, .26);
        texture(at + .026, .12, 1000, .13);
        [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => pluck(hz, hz * .999, at + .11 + i * .074, .31, .13, 'triangle'));
        break;
      case 'start':
        [392, 587.33, 784].forEach((hz, i) => pluck(hz, hz, at + i * .058, .25, .069, 'triangle'));
        break;
      case 'loss':
        [329.63, 261.63, 196].forEach((hz, i) => pluck(hz, hz, at + i * .093, .24, .077, 'triangle'));
        break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (context) output.gain.setTargetAtTime(muted ? 0 : .48, context.currentTime, .016);
  }

  return { unlock, play, setMuted };
}
