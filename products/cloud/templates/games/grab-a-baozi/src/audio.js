export function createAudio() {
  let context;
  let output;
  let grain;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = 0.55;
      output.connect(context.destination);
      grain = context.createBuffer(1, Math.ceil(context.sampleRate * 0.12), context.sampleRate);
      const samples = grain.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') void context.resume().catch(() => {});
  }

  function tone(time, pitch, end, length, volume, shape = 'sine') {
    const source = context.createOscillator();
    const envelope = context.createGain();
    source.type = shape;
    source.frequency.setValueAtTime(pitch, time);
    source.frequency.exponentialRampToValueAtTime(end, time + length);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.005);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + length);
    source.connect(envelope).connect(output);
    source.start(time);
    source.stop(time + length + 0.005);
  }

  function hiss(time, pitch, length, volume) {
    const source = context.createBufferSource();
    const band = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = grain;
    band.type = 'bandpass';
    band.frequency.setValueAtTime(pitch, time);
    band.frequency.exponentialRampToValueAtTime(pitch * 0.55, time + length);
    band.Q.value = 0.8;
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + length);
    source.connect(band).connect(envelope).connect(output);
    source.start(time);
    source.stop(time + length);
  }

  function play(event) {
    if (!context || context.state !== 'running' || muted) return;
    const now = context.currentTime + 0.006;
    switch (event.type) {
      case 'snap':
        hiss(now, 1050, 0.075, 0.045);
        tone(now + 0.088, 780, 385, 0.05, 0.13, 'triangle');
        tone(now + 0.088, 1730, 1200, 0.032, 0.054);
        break;
      case 'catch': {
        const pitch = [523.25, 587.33, 659.25, 783.99, 880, 1046.5][Math.min(event.streak - 1, 5)];
        hiss(now, 4100, 0.1, 0.08);
        tone(now, pitch, pitch * 0.91, 0.16, 0.17, 'triangle');
        tone(now + 0.055, pitch * 1.5, pitch * 1.5, 0.19, 0.10);
        if (event.bun === 'gold' || event.perfect) tone(now + 0.113, pitch * 2, pitch * 2, 0.20, 0.075);
        break;
      }
      case 'chili':
        hiss(now, 3500, 0.12, 0.24);
        tone(now, 370, 110, 0.19, 0.13, 'sawtooth');
        break;
      case 'miss':
        tone(now, 207, 115, 0.098, 0.095, 'triangle');
        break;
      case 'start':
        [392, 523.25, 659.25].forEach((pitch, index) =>
          tone(now + index * 0.065, pitch, pitch * 0.98, 0.17, 0.09, 'triangle'));
        break;
      case 'victory':
        [659.25, 783.99, 1046.5, 1318.51].forEach((pitch, index) =>
          tone(now + 0.12 + index * 0.085, pitch, pitch * 0.99, 0.29, 0.12, 'triangle'));
        break;
      case 'gameover':
        [440, 329.63, 261.63].forEach((pitch, index) =>
          tone(now + index * 0.15, pitch, pitch * 0.96, 0.24, 0.09, 'triangle'));
        break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (context) output.gain.setTargetAtTime(value ? 0 : 0.55, context.currentTime, 0.012);
  }

  return { unlock, play, setMuted };
}
