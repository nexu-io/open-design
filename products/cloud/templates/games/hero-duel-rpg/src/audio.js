export function createAudio() {
  let context;
  let output;
  let noise;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = 0.25;
      output.connect(context.destination);
      noise = context.createBuffer(1, Math.ceil(context.sampleRate * 0.32), context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(at, frequency, end, length, volume, shape = 'sine') {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(frequency, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + length);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + Math.min(0.012, length / 3));
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(output);
    osc.start(at);
    osc.stop(at + length);
  }

  function texture(at, pitch, length, volume, type) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = type;
    filter.frequency.setValueAtTime(pitch, at);
    filter.frequency.exponentialRampToValueAtTime(pitch / 3, at + length);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    source.connect(filter).connect(envelope).connect(output);
    source.start(at);
    source.stop(at + length);
  }

  function play(event) {
    if (!context || muted || context.state !== 'running') return;
    const at = context.currentTime;
    if (event.type === 'hit') {
      if (event.skill === 'strike') {
        texture(at, 3750, 0.11, 0.47, 'bandpass');
        tone(at + 0.02, 196, 71, 0.14, 0.38, 'triangle');
        tone(at + 0.015, 1523, 1111, 0.18, 0.06);
      } else if (event.skill === 'ember') {
        texture(at, 1580, 0.28, 0.55, 'lowpass');
        tone(at, 118, 38, 0.29, 0.52, 'triangle');
        tone(at, 245, 70, 0.24, 0.12, 'sawtooth');
      } else {
        texture(at, 4900, 0.19, 0.24, 'highpass');
        [698, 1046, 1397].forEach((note, i) => tone(at + i * 0.039, note, note * 0.91, 0.26, 0.14));
      }
    } else if (event.type === 'windup') {
      tone(at, 89, 143, 0.32, 0.24, 'triangle');
      tone(at + 0.04, 75, 107, 0.29, 0.15);
    } else if (event.type === 'guard' || (event.type === 'enemyHit' && event.guarded)) {
      [293, 587, 885].forEach((note, i) => tone(at + i * 0.012, note, note * 0.96, 0.22, 0.15));
    } else if (event.type === 'enemyHit') {
      texture(at, 800, 0.17, 0.43, 'lowpass');
      tone(at, 125, 35, 0.20, 0.38, 'triangle');
    } else if (['round', 'victory', 'loss', 'upgrade'].includes(event.type)) {
      const motif = { round: [147, 220, 294], victory: [294, 370, 440, 587], loss: [247, 196, 147], upgrade: [440, 660] };
      motif[event.type].forEach((note, i) => {
        tone(at + i * 0.095, note, note * 0.998, 0.41, 0.18, 'triangle');
        tone(at + i * 0.095, note * 2.01, note * 2, 0.18, 0.06);
      });
    }
  }

  function toggle() {
    muted = !muted;
    if (!muted) unlock();
    if (output) output.gain.value = muted ? 0 : 0.25;
    return muted;
  }

  return { unlock, play, toggle };
}
