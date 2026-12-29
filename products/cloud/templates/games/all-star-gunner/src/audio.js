// The armory uses layered coil chirps, a filtered plasma snap, and pitched metal cues.
export function createAudio() {
  let context;
  let output;
  let noise;
  let muted = false;
  let lastShot = -1;

  function unlock() {
    if (muted || !window.AudioContext) return;
    if (!context) {
      context = new AudioContext();
      output = context.createGain();
      output.gain.value = .36;
      output.connect(context.destination);
      noise = context.createBuffer(1, Math.floor(context.sampleRate * .13), context.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(pitch, end, duration, volume, type = 'sine', delay = 0) {
    const time = context.currentTime + delay;
    const osc = context.createOscillator();
    const env = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(pitch, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + duration);
    env.gain.setValueAtTime(.0001, time);
    env.gain.exponentialRampToValueAtTime(volume, time + .008);
    env.gain.exponentialRampToValueAtTime(.0001, time + duration);
    osc.connect(env).connect(output);
    osc.start(time);
    osc.stop(time + duration);
  }

  function crack(center, duration, volume) {
    const time = context.currentTime;
    const sample = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const env = context.createGain();
    sample.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.value = center;
    filter.Q.value = .75;
    env.gain.setValueAtTime(volume, time);
    env.gain.exponentialRampToValueAtTime(.0001, time + duration);
    sample.connect(filter).connect(env).connect(output);
    sample.start(time);
    sample.stop(time + duration);
  }

  function play(event) {
    if (muted || context?.state !== 'running') return;
    switch (event.type) {
      case 'shot': {
        const time = context.currentTime;
        if (time - lastShot < .064) break;
        lastShot = time;
        const tier = Math.max(0, event.tier);
        crack(2350 - tier * 320, .045 + tier * .013, .22 + tier * .035);
        tone(275 - tier * 30, 78 - tier * 8, .095 + tier * .02, .12, 'triangle');
        if (tier >= 2) tone(480, 137, .16, .055, 'square');
        break;
      }
      case 'merge': {
        const root = 220 * Math.pow(1.15, event.tier);
        [1.5, 2, 3].forEach((ratio, i) => tone(root * ratio, root * ratio * .985, .23, .15, 'triangle', i * .055));
        crack(3800, .11, .11);
        break;
      }
      case 'buy':
        tone(425, 570, .085, .12, 'triangle');
        tone(870, 740, .085, .07, 'sine', .052);
        break;
      case 'kill':
        tone(222 + Math.min(event.combo, 10) * 41, 110, .10, .085, 'triangle');
        break;
      case 'breach':
        tone(118, 42, .28, .26, 'sawtooth');
        crack(470, .12, .24);
        break;
      case 'start':
      case 'wave':
        tone(165, 165, .29, .15, 'triangle');
        tone(330, 440, .29, .12, 'sine', .14);
        break;
      case 'win':
        [261.6, 329.6, 392, 523.2].forEach((pitch, i) => tone(pitch, pitch * .993, .38, .16, 'triangle', i * .09));
        break;
      case 'loss':
        tone(147, 76, .45, .22, 'triangle');
        tone(110, 54, .55, .21, 'triangle', .19);
        break;
    }
  }

  return {
    unlock, play,
    toggle() {
      muted = !muted;
      if (output) output.gain.setTargetAtTime(muted ? 0 : .36, context.currentTime, .018);
      unlock();
      return muted;
    },
  };
}
