export function createAudio() {
  let context;
  let master;
  let texture;
  let muted = false;
  let lastShot = -1;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = muted ? 0 : 0.42;
      master.connect(context.destination);
      texture = context.createBuffer(1, Math.floor(context.sampleRate * 0.5), context.sampleRate);
      const samples = texture.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(now, type, from, to, length, strength) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, now);
    oscillator.frequency.exponentialRampToValueAtTime(to, now + length);
    envelope.gain.setValueAtTime(0.001, now);
    envelope.gain.linearRampToValueAtTime(strength, now + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + length);
    oscillator.connect(envelope).connect(master);
    oscillator.start(now);
    oscillator.stop(now + length);
  }

  function burst(now, band, length, strength) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = texture;
    filter.type = 'bandpass';
    filter.Q.value = 0.65;
    filter.frequency.setValueAtTime(band, now);
    filter.frequency.exponentialRampToValueAtTime(band * 0.35, now + length);
    envelope.gain.setValueAtTime(strength, now);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + length);
    source.connect(filter).connect(envelope).connect(master);
    source.start(now);
    source.stop(now + length);
  }

  function play(event) {
    if (!context || muted || context.state !== 'running') return;
    const now = context.currentTime;
    if (event === 'shot' || event === 'boostShot') {
      if (now - lastShot < 0.075) return;
      lastShot = now;
      const rapid = event === 'boostShot';
      burst(now, rapid ? 2250 : 1550, 0.12, rapid ? 0.23 : 0.19);
      tone(now, 'triangle', rapid ? 212 : 141, 48, 0.105, 0.19);
    } else if (event === 'hit' || event === 'kill') {
      burst(now, event === 'kill' ? 490 : 1900, 0.105, 0.115);
    } else if (event === 'hurt') {
      burst(now, 390, 0.24, 0.38);
      tone(now, 'sawtooth', 105, 38, 0.26, 0.22);
    } else if (event === 'ammo') {
      tone(now, 'square', 260, 710, 0.085, 0.075);
      tone(now + 0.08, 'triangle', 710, 1040, 0.15, 0.11);
    } else if (event === 'rescue') {
      [392, 587, 784].forEach((note, i) => tone(now + i * 0.085, 'triangle', note, note * 0.98, 0.24, 0.13));
    } else if (event === 'rotor') {
      burst(now, 135, 0.21, 0.23);
      tone(now, 'sine', 59, 44, 0.20, 0.15);
    } else if (event === 'win' || event === 'loss') {
      const notes = event === 'win' ? [196, 293, 392, 493] : [196, 147, 98];
      notes.forEach((note, i) => tone(now + i * 0.135, 'triangle', note, note * 0.99, 0.36, 0.20));
    }
  }

  return {
    unlock, play,
    toggle() {
      muted = !muted;
      if (master) master.gain.setTargetAtTime(muted ? 0 : 0.42, context.currentTime, 0.025);
      return muted;
    },
  };
}
