export function createAudio() {
  let context, master, texture;
  let enabled = true;
  let lastHit = -1;

  function unlock() {
    if (!enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = .39;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -16;
      master.connect(limiter).connect(context.destination);
      texture = context.createBuffer(1, Math.round(context.sampleRate * .28), context.sampleRate);
      const noise = texture.getChannelData(0);
      for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(shape, from, to, volume, lifetime, delay = 0) {
    const t = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const level = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(from, t);
    oscillator.frequency.exponentialRampToValueAtTime(to, t + lifetime);
    level.gain.setValueAtTime(.001, t);
    level.gain.linearRampToValueAtTime(volume, t + Math.min(.018, lifetime * .25));
    level.gain.exponentialRampToValueAtTime(.001, t + lifetime);
    oscillator.connect(level).connect(master);
    oscillator.start(t); oscillator.stop(t + lifetime);
  }

  function scrape(from, to, volume, duration, resonance = 1.2) {
    const t = context.currentTime;
    const grains = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const level = context.createGain();
    grains.buffer = texture;
    filter.type = 'bandpass'; filter.Q.value = resonance;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + duration);
    level.gain.setValueAtTime(volume, t);
    level.gain.exponentialRampToValueAtTime(.001, t + duration);
    grains.connect(filter).connect(level).connect(master);
    grains.start(); grains.stop(t + duration);
  }

  function horn(notes, interval = .115) {
    notes.forEach((pitch, index) => {
      tone('triangle', pitch * .99, pitch, .16, .28, index * interval);
      tone('sine', pitch / 2, pitch / 2, .17, .34, index * interval);
    });
  }

  function play(event) {
    if (!enabled || context?.state !== 'running') return;
    switch (event.type) {
      case 'start': horn([147, 196, 294]); break;
      case 'wave':
        tone('sine', 112, 48, .4, .26);
        horn([98, 147], .17);
        break;
      case 'swing':
        scrape(event.fury ? 2850 : 1700, 250, .42, .19);
        tone('triangle', 520, 105, .077, .16);
        break;
      case 'dash': scrape(470, 1870, .31, .2, .7); tone('sine', 126, 52, .22, .15); break;
      case 'hit':
        if (context.currentTime - lastHit < .047) break;
        lastHit = context.currentTime;
        scrape(990, 283, .3, .08, 1.8);
        tone('sine', 104, 44, .34, .12);
        tone('triangle', 920, 610, .075, .075);
        break;
      case 'hurt': scrape(610, 182, .26, .17); tone('sawtooth', 122, 47, .12, .21); break;
      case 'shot': tone('triangle', 665, 270, .07, .12); break;
      case 'pickup': horn([523, 659], .07); break;
      case 'levelup': horn([196, 294, 392, 494], .08); break;
      case 'upgrade': horn([294, 440], .08); break;
      case 'victory': horn([147, 196, 247, 294, 392], .12); break;
      case 'gameover': horn([196, 165, 110, 82], .16); break;
    }
  }

  function setEnabled(value) {
    enabled = value;
    if (context) master.gain.setTargetAtTime(value ? .39 : 0, context.currentTime, .018);
    if (value) unlock();
  }

  return { unlock, play, setEnabled };
}
