// A pocket detective leitmotif: brushed shutter clicks, glass evidence chimes and a noir cadence.
export function createAudio() {
  let context;
  let bus;
  let enabled = true;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !enabled) return;
    if (!context) {
      context = new Audio();
      bus = context.createGain();
      bus.gain.value = .6;
      bus.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(time, frequency, duration, volume, shape, end = frequency) {
    const osc = context.createOscillator();
    const amp = context.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(frequency, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + duration);
    amp.gain.setValueAtTime(.0001, time);
    amp.gain.exponentialRampToValueAtTime(volume, time + .009);
    amp.gain.exponentialRampToValueAtTime(.0001, time + duration);
    osc.connect(amp).connect(bus);
    osc.start(time);
    osc.stop(time + duration + .02);
  }

  function glass(t, note, volume = .13) {
    voice(t, note, .24, volume, 'sine');
    voice(t + .006, note * 2.74, .095, volume * .23, 'sine');
  }

  function play(event) {
    if (!enabled || !context || context.state === 'closed') return;
    const t = context.currentTime + .018;
    switch (event.kind) {
      case 'start':
        [130.81, 155.56, 196, 293.66].forEach((note, i) => voice(t + i * .075, note, .24, .15 - i * .019, 'triangle'));
        break;
      case 'found':
      case 'win': {
        const notes = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66];
        const pitch = notes[Math.min(event.combo - 1, notes.length - 1)];
        voice(t, 124, .073, .15, 'triangle', 56);
        glass(t + .025, pitch);
        glass(t + .09, pitch * 1.5, .09);
        if (event.kind === 'win') {
          [196, 261.63, 349.23, 440, 523.25].forEach((note, i) => glass(t + .25 + i * .079, note));
        }
        break;
      }
      case 'miss':
        voice(t, 214, .135, .18, 'triangle', 77);
        voice(t + .041, 596, .044, .045, 'square', 160);
        break;
      case 'loss':
        [233.08, 196, 155.56].forEach((note, i) => voice(t + i * .16, note, .32, .15, 'triangle', note * .85));
        break;
      case 'warning':
        voice(t, 495, .08, .078, 'sine', 350);
        break;
    }
  }

  function setEnabled(value) {
    enabled = value;
    if (bus) bus.gain.setTargetAtTime(value ? .6 : .0001, context.currentTime, .022);
    if (value) unlock();
  }

  return { play, unlock, setEnabled };
}
