export function createAudio() {
  let context, master, texture;
  let muted = false;

  function unlock() {
    if (!window.AudioContext && !window.webkitAudioContext) return;
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      context = new Audio();
      master = context.createGain();
      master.gain.value = muted ? 0 : .48;
      master.connect(context.destination);
      texture = context.createBuffer(1, Math.floor(context.sampleRate * .35), context.sampleRate);
      const samples = texture.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(time, from, to, length, volume, shape = 'sine') {
    const osc = context.createOscillator();
    const amp = context.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + length);
    amp.gain.setValueAtTime(.0001, time);
    amp.gain.exponentialRampToValueAtTime(volume, time + .008);
    amp.gain.exponentialRampToValueAtTime(.0001, time + length);
    osc.connect(amp).connect(master);
    osc.start(time);
    osc.stop(time + length + .01);
  }

  function fizz(time, from, to, length, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const amp = context.createGain();
    filter.type = 'bandpass';
    filter.Q.value = 1.35;
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + length);
    amp.gain.setValueAtTime(volume, time);
    amp.gain.exponentialRampToValueAtTime(.0001, time + length);
    source.buffer = texture;
    source.connect(filter).connect(amp).connect(master);
    source.start(time);
    source.stop(time + length);
  }

  function play(event) {
    if (muted || !context || context.state !== 'running') return;
    const t = context.currentTime + .005;
    switch (event.type) {
      case 'fire':
        voice(t, 235, 78, .073, .17, 'triangle');
        fizz(t, 2700, 650, .064, .25);
        break;
      case 'hit':
        voice(t, 415, 270, .05, .075);
        break;
      case 'pop':
        voice(t, event.heavy ? 195 : 360, event.heavy ? 62 : 105, .16, .27);
        voice(t + .018, 620, 910, .094, .07, 'triangle');
        fizz(t, 960, 310, .15, .3);
        break;
      case 'coin':
        voice(t, 930, 1020, .08, .085, 'triangle');
        voice(t + .046, 1470, 1590, .12, .10);
        break;
      case 'breach':
        voice(t, 93, 39, .26, .37, 'triangle');
        fizz(t, 430, 120, .23, .35);
        break;
      case 'pulse':
        voice(t, 124, 39, .31, .33, 'sawtooth');
        fizz(t, 4650, 450, .33, .46);
        event.nodes.slice(0, 6).forEach((_, i) => voice(t + i * .038, 330 + i * 130, 175 + i * 85, .13, .115, 'triangle'));
        break;
      case 'start':
      case 'upgrade':
      case 'clear':
      case 'loss': {
        const tune = {
          start: [262, 392, 523], upgrade: [440, 659, 880],
          clear: [392, 494, 587, 784], loss: [330, 277, 196, 131]
        };
        tune[event.type].forEach((note, i) => voice(t + i * .093, note, note * .993, .29, .14, 'triangle'));
        break;
      }
      default:
        break;
    }
  }

  return {
    unlock, play,
    toggle() {
      muted = !muted;
      if (!muted) unlock();
      if (master) master.gain.setTargetAtTime(muted ? 0 : .48, context.currentTime, .025);
      return muted;
    }
  };
}
