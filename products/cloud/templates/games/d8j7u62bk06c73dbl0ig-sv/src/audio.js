// Short plucked-glass gestures with a filtered paper rasp underneath.
export function createAudio() {
  let ctx;
  let master;
  let paper;

  function unlock() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    if (!ctx) {
      ctx = new Audio();
      master = ctx.createGain();
      master.gain.value = .36;
      master.connect(ctx.destination);
      paper = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .26), ctx.sampleRate);
      const data = paper.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function strike(pitch, delay, bend = 1.006, volume = .16) {
    const time = ctx.currentTime + delay;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .012);
    gain.gain.exponentialRampToValueAtTime(.001, time + .34);
    gain.connect(master);
    for (const [multiple, weight] of [[1, .75], [2.01, .19], [3.78, .06]]) {
      const oscillator = ctx.createOscillator();
      const mix = ctx.createGain();
      mix.gain.value = weight;
      oscillator.frequency.setValueAtTime(pitch * multiple, time);
      oscillator.frequency.exponentialRampToValueAtTime(pitch * multiple * bend, time + .19);
      oscillator.connect(mix).connect(gain);
      oscillator.start(time);
      oscillator.stop(time + .36);
    }
  }

  function rasp(frequency, volume) {
    const time = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = paper;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency * .45, time + .2);
    filter.Q.value = .65;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(.001, time + .22);
    source.connect(filter).connect(gain).connect(master);
    source.start();
  }

  return {
    unlock,
    play(type, combo = 0) {
      if (!ctx || ctx.state !== 'running') return;
      if (type === 'bend') {
        rasp(2400, .12);
        strike(293.66, 0, 1.34);
      } else if (type === 'miss') {
        rasp(760, .17);
        strike(145, 0, .68, .12);
      } else {
        const root = 440 * 2 ** (Math.min(combo, 8) / 24);
        strike(root, 0);
        strike(root * 1.5, .07);
        if (type === 'clear') strike(root * 2, .15, 1.004, .20);
      }
    },
  };
}
