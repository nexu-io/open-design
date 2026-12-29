export function createAudio() {
  let context;
  let output;
  let wind;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      try {
        context = new Audio();
        output = context.createGain();
        output.gain.value = 0.42;
        output.connect(context.destination);
        wind = context.createBuffer(1, context.sampleRate * 0.24, context.sampleRate);
        const samples = wind.getChannelData(0);
        for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
      } catch {
        context = undefined;
        return;
      }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(frequency, end, offset, duration, volume, wave = 'sine') {
    const at = context.currentTime + offset;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.016);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  function rustle(frequency, volume, duration) {
    const at = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = wind;
    filter.type = 'bandpass';
    filter.Q.value = 1.3;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.39, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter).connect(envelope).connect(output);
    source.start(at);
    source.stop(at + duration);
  }

  function play(event, info) {
    if (context?.state !== 'running') return;
    switch (event) {
      case 'scope':
        rustle(1550, 0.16, 0.16);
        tone(info.enabled ? 370 : 540, info.enabled ? 720 : 290, 0, 0.15, 0.09, 'triangle');
        break;
      case 'hit': {
        const root = 480 * 2 ** ((Math.min(info.combo, 7) - 1) / 12);
        rustle(1600, 0.26, 0.13);
        tone(220, 69, 0, 0.16, 0.35, 'triangle');
        tone(root, root * 0.94, 0.04, 0.28, 0.19);
        tone(root * 1.5, root * 1.48, 0.09, 0.33, 0.14);
        break;
      }
      case 'miss':
      case 'blocked':
        rustle(event === 'miss' ? 1300 : 780, 0.24, 0.2);
        tone(210, 70, 0, 0.2, 0.22, 'triangle');
        break;
      case 'start':
        [196, 293.66, 440].forEach((note, index) => tone(note, note * 0.99, index * 0.08, 0.34, 0.13));
        break;
      case 'victory':
        [392, 523.25, 659.25, 783.99].forEach((note, index) => tone(note, note, 0.16 + index * 0.08, 0.48, 0.15));
        break;
      case 'gameover':
        rustle(645, 0.23, 0.23);
        tone(168, 67, 0, 0.8, 0.18, 'triangle');
        break;
    }
  }

  return { unlock, play };
}
