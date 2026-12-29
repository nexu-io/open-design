export function createAudio() {
  let context, bus, noise;
  let muted = false;
  let lastShot = -Infinity;
  let lastDown = -Infinity;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = 0.32;
        bus.connect(context.destination);
        noise = context.createBuffer(1, Math.floor(context.sampleRate * 0.3), context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Audio is optional when a host blocks its creation.
    }
  }

  function connect(source, output, at, duration, volume) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    output.connect(gain).connect(bus);
    source.start(at);
    source.stop(at + duration + 0.014);
  }

  function tone(at, duration, from, to, volume, type = 'triangle') {
    const source = context.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(from, at);
    source.frequency.exponentialRampToValueAtTime(to, at + duration);
    connect(source, source, at, duration, volume);
  }

  function grit(at, duration, frequency, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    source.buffer = noise;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.34, at + duration);
    source.connect(filter);
    connect(source, filter, at, duration, volume);
  }

  function play(event) {
    if (muted || context?.state !== 'running') return;
    const now = context.currentTime;
    if (event.kind === 'shot') {
      const tank = event.type === 'tank';
      if (!tank && now - lastShot < 0.077) return;
      if (tank && now - lastShot < 0.032) return;
      lastShot = now;
      grit(now, tank ? 0.24 : 0.078, tank ? 980 : 3300, tank ? 0.25 : 0.13);
      tone(now, tank ? 0.22 : 0.05, tank ? 132 : 330, tank ? 42 : 137, tank ? 0.26 : 0.07,
        event.team === 'blue' ? 'triangle' : 'square');
    }
    if (event.kind === 'down' && now - lastDown > 0.12) {
      lastDown = now;
      grit(now, 0.12, 820, 0.14);
      tone(now, 0.13, 174, 73, 0.12);
    }
    if (event.kind === 'recruit') {
      [392, 494, 587, 784].forEach((note, i) => tone(now + i * 0.047, 0.17, note, note * 1.013, 0.25));
      grit(now, 0.14, 1900, 0.065);
    }
    if (event.kind === 'capture' || event.kind === 'win' || event.kind === 'start') {
      const notes = event.kind === 'win' ? [392, 494, 587, 784, 988] : event.kind === 'start' ? [196, 293.7] : [293.7, 440, 587.3];
      const delay = event.kind === 'win' ? 0.26 : 0;
      notes.forEach((note, i) => {
        tone(now + delay + i * 0.104, 0.34, note, note * 0.994, 0.19);
        tone(now + delay + i * 0.104, 0.1, note * 2, note * 1.97, 0.05, 'sawtooth');
      });
    }
    if (event.kind === 'loss') {
      tone(now, 0.46, 210, 91, 0.25);
      tone(now + 0.19, 0.5, 139, 58, 0.15);
    }
  }

  function toggleMute() {
    muted = !muted;
    if (!muted) unlock();
    if (bus) bus.gain.setTargetAtTime(muted ? 0 : 0.32, context.currentTime, 0.015);
    return muted;
  }

  return { unlock, play, toggleMute };
}
