export function createAudio() {
  let context;
  let master;
  let fizz;
  let muted = false;

  function unlock() {
    if (muted || !window.AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        master = context.createGain();
        master.gain.value = .34;
        master.connect(context.destination);
        fizz = context.createBuffer(1, Math.ceil(context.sampleRate * .23), context.sampleRate);
        const samples = fizz.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // The game stays playable when the host blocks audio.
    }
  }

  function bubble(time, from, to, length, volume, type = 'sine') {
    const tone = context.createOscillator();
    const envelope = context.createGain();
    tone.type = type;
    tone.frequency.setValueAtTime(from, time);
    tone.frequency.exponentialRampToValueAtTime(to, time + length * .58);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    tone.connect(envelope).connect(master);
    tone.start(time);
    tone.stop(time + length);
  }

  function splash(time, frequency, length, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = fizz;
    filter.type = 'bandpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency * .38, time + length);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    source.connect(filter).connect(envelope).connect(master);
    source.start(time);
    source.stop(time + length);
  }

  const pitches = [392, 440, 493.88, 587.33, 659.25, 783.99, 880, 987.77];

  function cue(type, combo = 1) {
    if (muted || context?.state !== 'running') return;
    const t = context.currentTime + .008;
    switch (type) {
      case 'drop': {
        const note = pitches[Math.min(pitches.length, combo) - 1];
        bubble(t, note * .65, note, .18, .22);
        bubble(t + .026, note * 2.16, note * 2, .105, .076);
        splash(t, 1700 + combo * 140, .085, .11);
        break;
      }
      case 'open':
        [392, 587.33, 783.99].forEach((note, i) => bubble(t + i * .07, note * .76, note, .31, .14));
        splash(t, 2900, .21, .23);
        break;
      case 'hit':
        bubble(t, 153, 42, .28, .28, 'triangle');
        splash(t, 970, .2, .32);
        break;
      case 'win':
        [493.88, 659.25, 783.99, 987.77].forEach((note, i) => bubble(t + i * .085, note * .91, note, .47, .17));
        bubble(t + .17, 175, 196, .58, .13);
        break;
      case 'loss':
        bubble(t, 302, 117, .33, .16, 'triangle');
        bubble(t + .14, 149, 65, .43, .17);
        break;
      case 'start':
        bubble(t, 130, 392, .24, .19);
        bubble(t + .075, 490, 740, .19, .10);
        break;
    }
  }

  return {
    unlock,
    cue,
    setMuted(value) {
      muted = value;
      if (master) master.gain.setTargetAtTime(value ? 0 : .34, context.currentTime, .025);
      if (!value) unlock();
    },
  };
}
