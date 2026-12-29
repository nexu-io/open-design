export function createAudio() {
  let context;
  let scrape;
  let muted = false;

  function wake() {
    try {
      context ||= new AudioContext();
      if (context.state === 'suspended') context.resume().catch(() => {});
      if (!scrape) {
        scrape = context.createBuffer(1, Math.round(context.sampleRate * .065), context.sampleRate);
        const samples = scrape.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
          samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 3.4;
        }
      }
    } catch {
      context = undefined;
    }
  }

  function mallet(hz, at, length, volume) {
    for (const [ratio, gain, tail] of [[1, 1, 1], [2.76, .2, .52], [4.08, .08, .27]]) {
      const tone = context.createOscillator();
      const envelope = context.createGain();
      tone.frequency.setValueAtTime(hz * ratio, at);
      envelope.gain.setValueAtTime(.0001, at);
      envelope.gain.exponentialRampToValueAtTime(volume * gain, at + .008);
      envelope.gain.exponentialRampToValueAtTime(.0001, at + length * tail);
      tone.connect(envelope).connect(context.destination);
      tone.start(at);
      tone.stop(at + length * tail + .015);
    }
  }

  function contact(at, frequency, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = scrape;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = .86;
    gain.gain.value = volume;
    source.connect(filter).connect(gain).connect(context.destination);
    source.start(at);
  }

  return {
    wake,
    get muted() { return muted; },
    toggle() { muted = !muted; return muted; },
    play(kind, combo = 1) {
      if (muted || context?.state !== 'running') return;
      const at = context.currentTime + .006;
      const notes = [392, 440, 493.88, 587.33, 659.25, 783.99];
      if (kind === 'lift') {
        contact(at, 1750, .067);
        mallet(293.66, at, .09, .035);
      } else if (kind === 'miss') {
        contact(at, 520, .17);
        mallet(177, at, .15, .049);
      } else if (kind === 'snap') {
        const pitch = notes[Math.min(notes.length - 1, combo - 1)];
        contact(at, 1030, .27);
        mallet(pitch, at, .32, .115);
        mallet(pitch * 1.5, at + .061, .25, .049);
      } else if (kind === 'complete') {
        [392, 493.88, 587.33, 783.99, 987.77].forEach((note, index) =>
          mallet(note, at + index * .086, .55, .085 - index * .008));
      } else {
        mallet(329.63, at, .2, .056);
        mallet(493.88, at + .055, .26, .045);
      }
    },
  };
}
