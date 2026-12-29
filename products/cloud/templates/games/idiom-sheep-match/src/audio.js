// Short bamboo and ceramic voices, followed by a pentatonic garden chime.
export function createAudio() {
  let context;
  let out;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      out = context.createGain();
      out.gain.value = .32;
      out.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(time, hz, decay, amplitude, waveform, bend = 1) {
    const osc = context.createOscillator();
    const volume = context.createGain();
    osc.type = waveform;
    osc.frequency.setValueAtTime(hz, time);
    osc.frequency.exponentialRampToValueAtTime(hz * bend, time + decay);
    volume.gain.setValueAtTime(.0001, time);
    volume.gain.exponentialRampToValueAtTime(amplitude, time + .006);
    volume.gain.exponentialRampToValueAtTime(.0001, time + decay);
    osc.connect(volume).connect(out);
    osc.start(time);
    osc.stop(time + decay + .012);
  }

  function ceramic(time, hz, strength) {
    voice(time, hz, .24, strength, 'sine', .998);
    voice(time, hz * 2.76, .095, strength * .19, 'sine', .99);
    voice(time, hz * 4.1, .032, strength * .08, 'sine');
  }

  function play(cue, value = 0) {
    if (!context || context.state === 'closed') return;
    const t = context.currentTime + .012;
    const scale = [392, 440, 523.25, 587.33, 659.25, 783.99];
    switch (cue) {
      case 'pick': {
        const pitch = scale[value % scale.length];
        voice(t, pitch * .64, .082, .17, 'triangle', .72);
        voice(t, pitch * 2.9, .037, .07, 'sine', .7);
        break;
      }
      case 'blocked':
        voice(t, 168, .088, .13, 'triangle', .70);
        break;
      case 'undo':
        voice(t, 440, .16, .11, 'sine', .55);
        break;
      case 'hint':
        ceramic(t, 659.25, .14);
        ceramic(t + .08, 880, .11);
        break;
      case 'match': {
        const lift = 1 + (value - 1) * .075;
        [scale[0], scale[2], scale[3], scale[5]].forEach((note, index) =>
          ceramic(t + .04 + index * .045, note * lift, .19 - index * .025));
        break;
      }
      case 'win':
        [523.25, 587.33, 659.25, 783.99, 1046.5].forEach((note, index) =>
          ceramic(t + .26 + index * .09, note, .17));
        break;
      case 'loss':
        voice(t, 293.66, .30, .16, 'triangle', .63);
        voice(t + .13, 196, .33, .12, 'sine', .77);
        break;
      case 'start':
        ceramic(t, 392, .14);
        ceramic(t + .065, 587.33, .13);
        break;
    }
  }

  return { unlock, play };
}
