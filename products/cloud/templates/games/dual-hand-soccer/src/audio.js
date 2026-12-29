export function createAudio() {
  let context;
  let master;
  let noise;
  let muted = false;

  function unlock(ready) {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        master = context.createGain();
        master.gain.value = muted ? 0 : .48;
        master.connect(context.destination);
        noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().then(() => ready?.()).catch(() => {});
      else ready?.();
    } catch {
      // Audio is optional on browsers that cannot create a playback context.
    }
  }

  function envelope(time, duration, volume, attack = .005) {
    const node = context.createGain();
    node.gain.setValueAtTime(.001, time);
    node.gain.exponentialRampToValueAtTime(volume, time + attack);
    node.gain.exponentialRampToValueAtTime(.001, time + duration);
    node.connect(master);
    return node;
  }

  function tone(time, from, to, length, level, shape = 'sine') {
    const osc = context.createOscillator();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + length);
    osc.connect(envelope(time, length, level));
    osc.start(time);
    osc.stop(time + length);
  }

  function texture(time, frequency, length, level, attack) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = .72;
    source.buffer = noise;
    source.connect(filter);
    filter.connect(envelope(time, length, level, attack));
    source.start(time, Math.random() * .3);
    source.stop(time + length);
  }

  function boot(time, strong) {
    tone(time, strong ? 148 : 218, 48, .14, .23, 'triangle');
    texture(time, strong ? 650 : 1350, .085, .29);
  }

  function whistle(time, down = false) {
    tone(time, 1820, down ? 1370 : 2170, .19, .052, 'triangle');
    tone(time + .028, 2250, down ? 1760 : 2530, .16, .031);
  }

  function cue(event, mode) {
    if (muted || context?.state !== 'running') return;
    const now = context.currentTime + .008;
    switch (event.type) {
      case 'start': whistle(now); break;
      case 'kick':
        boot(now, true);
        texture(now + .055, 1830, .3, .125, .044);
        break;
      case 'hit':
        if (mode === 'strike') {
          texture(now, 3300, .18, .17);
          texture(now + .035, 840, .63, .29, .095);
          tone(now + .05, 520, 516, .24, .075, 'triangle');
          tone(now + .12, 660, 658, .25, .062, 'triangle');
        } else {
          boot(now, false);
          if (mode === 'dribble') texture(now + .035, 1900, .23, .22);
          if (event.direction === 'both') boot(now + .048, false);
        }
        break;
      case 'miss':
        tone(now, 113, 43, .24, .25, 'triangle');
        texture(now, 490, .21, .19);
        break;
      case 'win':
        texture(now + .1, 930, .76, .32, .12);
        [392, 494, 587, 784].forEach((note, index) => tone(now + .16 + index * .093, note, note * .994, .35, .08, 'triangle'));
        break;
      case 'loss': whistle(now + .12, true); break;
    }
  }

  return {
    unlock, cue,
    toggle() {
      muted = !muted;
      if (master) master.gain.setTargetAtTime(muted ? 0 : .48, context.currentTime, .025);
      return muted;
    },
  };
}
