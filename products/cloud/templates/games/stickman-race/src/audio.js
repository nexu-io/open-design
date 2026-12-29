export function createAudio() {
  let context;
  let out;
  let dust;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      const limiter = context.createDynamicsCompressor();
      out = context.createGain();
      out.gain.value = muted ? 0 : 0.42;
      out.connect(limiter).connect(context.destination);
      dust = context.createBuffer(1, Math.ceil(context.sampleRate * 0.25), context.sampleRate);
      const data = dust.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(time, start, end, duration, volume, type = 'triangle') {
    const source = context.createOscillator();
    const envelope = context.createGain();
    source.type = type;
    source.frequency.setValueAtTime(start, time);
    source.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    source.connect(envelope).connect(out);
    source.start(time);
    source.stop(time + duration + 0.01);
  }

  function cloth(time, duration, volume, start, end) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = dust;
    filter.type = 'bandpass';
    filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(start, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    source.connect(filter).connect(envelope).connect(out);
    source.start(time);
    source.stop(time + duration);
  }

  function play({ kind, combo }) {
    if (!context || context.state !== 'running' || muted) return;
    const now = context.currentTime;
    switch (kind) {
      case 'start':
        [196, 293.66, 392].forEach((note, i) => tone(now + i * 0.064, note, note, 0.15, 0.18));
        break;
      case 'jump':
        tone(now, 145, 490, 0.16, 0.17);
        cloth(now, 0.14, 0.23, 780, 3450);
        break;
      case 'slide':
        cloth(now, 0.24, 0.44, 1950, 530);
        tone(now, 116, 59, 0.17, 0.13, 'sine');
        break;
      case 'land':
        cloth(now, 0.09, 0.19, 610, 155);
        tone(now, 102, 54, 0.07, 0.19, 'sine');
        break;
      case 'charge': {
        const note = [523.25, 659.25, 783.99, 880, 1046.5][Math.min(combo, 5) - 1];
        tone(now, note, note * 1.01, 0.11, 0.19, 'sine');
        tone(now + 0.022, note * 2, note * 2, 0.18, 0.07, 'sine');
        break;
      }
      case 'clear':
        tone(now, 290, 332, 0.08, 0.11, 'sine');
        break;
      case 'win':
        [392, 493.88, 587.33, 783.99].forEach((note, i) => tone(now + i * 0.087, note, note, 0.37, 0.18));
        tone(now + 0.25, 196, 196, 0.44, 0.17, 'sine');
        break;
      case 'loss':
        cloth(now, 0.18, 0.41, 1200, 200);
        tone(now, 200, 49, 0.36, 0.25);
        break;
    }
  }

  return {
    unlock, play,
    mute(value) {
      muted = value;
      if (context) out.gain.setTargetAtTime(value ? 0 : 0.42, context.currentTime, 0.025);
    },
  };
}
