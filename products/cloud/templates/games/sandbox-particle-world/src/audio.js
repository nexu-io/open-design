// Crushed grit, poured glass and resonant collector bowls synthesized locally.
export function createAudio() {
  let context, master, grit, lastGrain = -1;
  let muted = false;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = .44;
      master.connect(context.destination);
      grit = context.createBuffer(1, context.sampleRate * .19, context.sampleRate);
      const sample = grit.getChannelData(0);
      for (let i = 0; i < sample.length; i++) sample[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function bowl(time, frequency, end, duration, strength, shape = 'sine') {
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.type = shape;
    tone.frequency.setValueAtTime(frequency, time);
    tone.frequency.exponentialRampToValueAtTime(end, time + duration);
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(strength, time + .008);
    gain.gain.exponentialRampToValueAtTime(.001, time + duration);
    tone.connect(gain).connect(master);
    tone.start(time);
    tone.stop(time + duration);
  }

  function rasp(time, frequency, length, strength) {
    const noise = context.createBufferSource();
    const throat = context.createBiquadFilter();
    const gain = context.createGain();
    noise.buffer = grit;
    throat.type = 'bandpass';
    throat.Q.value = 1.7;
    throat.frequency.setValueAtTime(frequency, time);
    throat.frequency.exponentialRampToValueAtTime(frequency * .45, time + length);
    gain.gain.setValueAtTime(strength, time);
    gain.gain.exponentialRampToValueAtTime(.001, time + length);
    noise.connect(throat).connect(gain).connect(master);
    noise.start(time);
    noise.stop(time + length);
  }

  function play(event) {
    if (!context || context.state !== 'running' || muted) return;
    const t = context.currentTime;
    if (event.type === 'catch') {
      if (event.complete || event.combo % 3 === 1) {
        const base = { 4: 392, 5: 523, 6: 294 }[event.kind];
        const note = base * [1, 1.125, 1.25, 1.5, 1.667][(event.combo - 1) % 5];
        bowl(t, note * 1.02, note, .17, .09);
        if (event.complete) bowl(t + .055, note * 2, note * 1.98, .31, .09);
      }
    } else if (event.type === 'victory' || event.type === 'gameover') {
      const notes = event.type === 'victory' ? [392, 494, 587, 784] : [246, 196, 123];
      notes.forEach((note, i) => bowl(t + i * .075, note, note * .99, .29, .14, 'triangle'));
    } else if (t - lastGrain > .049) {
      lastGrain = t;
      if (event.type === 'build') {
        bowl(t, 288, 145, .12, .17, 'triangle');
        bowl(t, 925, 885, .08, .055);
      } else if (event.type === 'water') {
        bowl(t, 430, 810, .095, .1);
      } else {
        const band = { dig: 890, sand: 1550, lava: 430, react: 3300, spill: 240 }[event.type] ?? 780;
        rasp(t, band, .105, event.type === 'dig' ? .34 : .21);
      }
    }
  }

  return {
    unlock, play,
    setMuted(value) {
      muted = value;
      if (master) master.gain.value = muted ? 0 : .44;
      if (!muted) unlock();
    }
  };
}
