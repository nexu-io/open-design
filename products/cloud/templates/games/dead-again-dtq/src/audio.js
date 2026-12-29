// A bowed-metal ambience, glass flares, and a hollow lantern pulse.
export function createAudio(muted = false) {
  let ctx, bus, noise, droneBus, hum;
  let lastImpact = -1;
  const Audio = window.AudioContext || window.webkitAudioContext;

  function unlock() {
    if (!Audio) return;
    if (!ctx) {
      try { ctx = new Audio(); } catch { return; }
      bus = ctx.createGain();
      bus.gain.value = muted ? 0 : .65;
      const limiter = ctx.createDynamicsCompressor();
      bus.connect(limiter).connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      droneBus = ctx.createGain();
      droneBus.gain.value = 0;
      droneBus.connect(bus);
      hum = ctx.createOscillator();
      hum.type = 'sine';
      hum.frequency.value = 47;
      const tremolo = ctx.createOscillator();
      tremolo.frequency.value = .37;
      const depth = ctx.createGain();
      depth.gain.value = 2.6;
      tremolo.connect(depth).connect(hum.frequency);
      hum.connect(droneBus);
      hum.start();
      tremolo.start();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function tone(type, from, to, duration, gain, delay = 0) {
    const time = ctx.currentTime + delay;
    const oscillator = ctx.createOscillator();
    const volume = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + duration);
    volume.gain.setValueAtTime(.001, time);
    volume.gain.exponentialRampToValueAtTime(gain, time + .012);
    volume.gain.exponentialRampToValueAtTime(.001, time + duration);
    oscillator.connect(volume).connect(bus);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  function texture(freq, end, duration, gain) {
    const time = ctx.currentTime;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const volume = ctx.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(freq, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + duration);
    volume.gain.setValueAtTime(gain, time);
    volume.gain.exponentialRampToValueAtTime(.001, time + duration);
    source.connect(filter).connect(volume).connect(bus);
    source.start(time);
    source.stop(time + duration);
  }

  function play({ kind, weapon }) {
    if (!ctx || ctx.state !== 'running' || muted) return;
    switch (kind) {
      case 'start':
        tone('sine', 147, 65, .44, .15);
        tone('triangle', 294, 220, .42, .045, .11);
        break;
      case 'fire':
        tone('triangle', weapon === 'lance' ? 840 : 370, 115, .12, .068);
        texture(weapon === 'scatter' ? 730 : 1100, 340, .11, .07);
        break;
      case 'impact':
        if (ctx.currentTime - lastImpact < .055) break;
        lastImpact = ctx.currentTime;
        tone('sine', 142, 55, .085, .1);
        break;
      case 'kill':
        if (ctx.currentTime - lastImpact < .018) break;
        lastImpact = ctx.currentTime;
        texture(850, 420, .14, .07);
        break;
      case 'hurt':
        texture(230, 75, .3, .22);
        tone('square', 111, 40, .22, .065);
        break;
      case 'burst':
        tone('sine', 310, 39, .41, .32);
        tone('triangle', 152, 48, .36, .075);
        texture(950, 125, .38, .19);
        break;
      case 'pickup':
        [330, 440, 660].forEach((pitch, i) => tone('sine', pitch, pitch * .98, .31, .1, i * .064));
        break;
      case 'victory':
        [196, 294, 392, 587].forEach((pitch, i) => tone('triangle', pitch, pitch * .98, .5, .085, i * .11));
        break;
      case 'gameover':
        tone('triangle', 155, 48, .65, .14);
        tone('sine', 76, 31, .7, .2, .07);
        break;
    }
  }

  return {
    unlock, play,
    ambience(active) { if (ctx) droneBus.gain.setTargetAtTime(active ? .085 : 0, ctx.currentTime, .19); },
    mute(value) { muted = value; if (ctx) bus.gain.setTargetAtTime(value ? 0 : .65, ctx.currentTime, .025); },
  };
}
