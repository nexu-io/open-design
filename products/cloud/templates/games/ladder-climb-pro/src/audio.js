export function createAudio() {
  let context;
  let output;
  let footfall;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = 0.46;
        output.connect(context.destination);

        const length = Math.floor(context.sampleRate * 0.065);
        footfall = context.createBuffer(1, length, context.sampleRate);
        const samples = footfall.getChannelData(0);
        for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      muted = true;
    }
  }

  function tone(start, frequency, end, duration, gain, type) {
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(frequency, start);
    voice.frequency.exponentialRampToValueAtTime(end, start + duration);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + 0.007);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    voice.connect(envelope).connect(output);
    voice.start(start);
    voice.stop(start + duration + 0.01);
  }

  function tread(start, frequency) {
    const grit = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    grit.buffer = footfall;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 0.65;
    envelope.gain.value = 0.29;
    grit.connect(filter).connect(envelope).connect(output);
    grit.start(start);
    tone(start, 115, 54, 0.085, 0.19, 'triangle');
  }

  function play(type, combo = 0) {
    if (muted || context?.state !== 'running') return;
    const at = context.currentTime;
    if (type === 'step' || type === 'turn') {
      const scale = [392, 440, 493.88, 587.33, 659.25, 783.99];
      const pitch = scale[Math.min(5, Math.floor(combo / 4))];
      tread(at, type === 'turn' ? 1900 : 980);
      tone(at + 0.014, pitch, pitch * 0.99, 0.15, 0.14, 'sine');
      if (type === 'turn') tone(at + 0.047, pitch * 0.76, pitch * 1.51, 0.13, 0.09, 'triangle');
    } else if (type === 'loss') {
      tread(at, 690);
      tone(at, 380, 67, 0.52, 0.22, 'triangle');
      tone(at + 0.08, 152, 48, 0.4, 0.14, 'sine');
    } else if (type === 'win' || type === 'start') {
      const notes = type === 'win' ? [392, 523.25, 659.25, 783.99, 1046.5] : [349.23, 523.25, 698.46];
      notes.forEach((note, i) => {
        tone(at + i * 0.076, note, note * 0.998, 0.26, 0.13, 'triangle');
        tone(at + i * 0.076, note * 2, note * 1.98, 0.16, 0.055, 'sine');
      });
    }
  }

  function setMuted(value) {
    muted = value;
    if (output) output.gain.setTargetAtTime(muted ? 0 : 0.46, context.currentTime, 0.02);
    if (!muted) unlock();
  }

  return { unlock, play, setMuted };
}
