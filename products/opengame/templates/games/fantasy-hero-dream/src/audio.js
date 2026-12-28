const chords = [[50, 57, 60, 64], [46, 53, 57, 60], [53, 60, 64, 67], [48, 55, 58, 62]];
const pitch = (midi) => 440 * 2 ** ((midi - 69) / 12);

export function createAudio() {
  let context, master, noise, muted = false, nextNote = 0, beat = 0;
  const voices = {
    begin: [62, 69, 72, 77], upgrade: [65, 69, 74], clear: [65, 69, 72, 77],
    victory: [62, 65, 69, 72, 74, 81], defeat: [57, 53, 49, 45],
  };

  function wake() {
    const Synth = window.AudioContext || window.webkitAudioContext;
    if (!Synth) return;
    if (!context) {
      try {
        context = new Synth();
      } catch {
        return;
      }
      master = context.createGain();
      master.gain.value = muted ? 0 : .37;
      master.connect(context.destination);
      noise = context.createBuffer(1, Math.floor(context.sampleRate * .21), context.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended' || context.state === 'interrupted') context.resume().catch(() => {});
  }

  function tone(midi, when, duration, level, shape = 'sine', end = midi) {
    const instrument = context.createOscillator();
    const envelope = context.createGain();
    instrument.type = shape;
    instrument.frequency.setValueAtTime(pitch(midi), when);
    instrument.frequency.exponentialRampToValueAtTime(pitch(end), when + duration * .72);
    envelope.gain.setValueAtTime(.0001, when);
    envelope.gain.exponentialRampToValueAtTime(level, when + Math.min(.018, duration / 3));
    envelope.gain.exponentialRampToValueAtTime(.0001, when + duration);
    instrument.connect(envelope);
    envelope.connect(master);
    instrument.start(when);
    instrument.stop(when + duration + .01);
  }

  function sweep(when, high, low, level) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(high, when);
    filter.frequency.exponentialRampToValueAtTime(low, when + .16);
    envelope.gain.setValueAtTime(level, when);
    envelope.gain.exponentialRampToValueAtTime(.0001, when + .18);
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(master);
    source.start(when);
    source.stop(when + .20);
  }

  function chime(notes, now, spacing, volume) {
    notes.forEach((note, i) => {
      const at = now + i * spacing;
      tone(note, at, .49, volume, 'triangle');
      tone(note + 19, at, .18, volume * .19);
    });
  }

  function play(event) {
    if (!context || context.state !== 'running' || muted) return;
    const now = context.currentTime + .006;
    if (voices[event.type]) {
      chime(voices[event.type], now, .105, .13);
      return;
    }
    switch (event.type) {
      case 'strike':
        sweep(now, 2950, 420, .23);
        tone(69, now, .10, .09, 'triangle', 54);
        break;
      case 'ally':
        tone([55, 73, 67][event.hero], now, .17, .046, 'triangle');
        break;
      case 'ultimate':
        sweep(now, event.hero === 0 ? 3400 : 5900, 210, .39);
        chime(event.hero === 0 ? [55, 67, 74, 79] : [86, 81, 77, 74, 69], now, .053, .16);
        tone(43, now, .41, .14, 'sine', 32);
        break;
      case 'heal':
        chime([60, 67, 72, 76, 79], now, .081, .11);
        break;
      case 'enemy':
        sweep(now, event.guarded ? 1300 : 310, 78, .24);
        tone(event.guarded ? 63 : 43, now, .24, .17, 'triangle', event.guarded ? 57 : 29);
        break;
    }
  }

  function music(playing) {
    if (!context || context.state !== 'running' || muted) return;
    const now = context.currentTime;
    if (now < nextNote) return;
    nextNote = now + (playing ? .32 : .48);
    const chord = chords[Math.floor(beat / 8) % chords.length];
    const note = chord[[0, 1, 2, 1, 3, 2, 1, 2][beat % 8]];
    tone(note + (beat % 4 ? 12 : 0), now, .66, .046, 'triangle');
    if (beat % 8 === 0) tone(chord[0] - 12, now, 1.38, .073);
    beat++;
  }

  function setMuted(value) {
    muted = value;
    if (master) master.gain.setTargetAtTime(muted ? 0 : .37, context.currentTime, .035);
  }

  return { wake, play, music, setMuted };
}
