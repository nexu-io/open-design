export function createAudio() {
  let context;
  let master;
  let grit;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = muted ? 0 : .52;
      master.connect(context.destination);
      grit = context.createBuffer(1, context.sampleRate * .16, context.sampleRate);
      const data = grit.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    }
    if (context.state === 'suspended') void context.resume().catch(() => {});
  }

  function voice(now, wave, from, to, length, volume) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, now);
    oscillator.frequency.exponentialRampToValueAtTime(to, now + length);
    envelope.gain.setValueAtTime(volume, now);
    envelope.gain.exponentialRampToValueAtTime(.001, now + length);
    oscillator.connect(envelope).connect(master);
    oscillator.start(now);
    oscillator.stop(now + length);
  }

  function crack(now, frequency, length, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = grit;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = .9;
    envelope.gain.setValueAtTime(volume, now);
    envelope.gain.exponentialRampToValueAtTime(.001, now + length);
    source.connect(filter).connect(envelope).connect(master);
    source.start(now);
    source.stop(now + length);
  }

  return {
    unlock,
    setMuted(value) {
      muted = value;
      if (master) master.gain.setTargetAtTime(muted ? 0 : .52, context.currentTime, .015);
    },
    play(event) {
      if (!context || context.state !== 'running' || muted) return;
      const now = context.currentTime;
      switch (event.type) {
        case 'fire':
          voice(now, 'triangle', 350, 67, .18, .36);
          crack(now, 2200, .09, .43);
          break;
        case 'bank': {
          const pitch = 520 + event.banks * 135;
          voice(now, 'sine', pitch, pitch * .88, .13, .23);
          voice(now, 'triangle', pitch * 2.73, pitch * 2.1, .07, .07);
          break;
        }
        case 'block':
          voice(now, 'square', 155, 82, .12, .1);
          voice(now, 'sine', 890, 450, .12, .11);
          break;
        case 'hit':
          crack(now, 650, .13, .56);
          voice(now, 'triangle', 120, 42, .19, .24);
          voice(now + .04, 'sine', 680 + event.chain * 125, 500 + event.chain * 125, .17, .19);
          break;
        case 'win':
          [392, 494, 587, 784].forEach((pitch, index) => {
            voice(now + index * .075, 'triangle', pitch, pitch * .998, .32, .19);
          });
          break;
        case 'loss':
          voice(now, 'triangle', 230, 83, .37, .23);
          voice(now + .11, 'sine', 125, 48, .5, .25);
          break;
      }
    },
  };
}
