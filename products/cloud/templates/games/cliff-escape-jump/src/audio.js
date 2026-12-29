export function createCanyonAudio() {
  let ctx, master, grit;
  let muted = false;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!ctx) {
        ctx = new Audio();
        master = ctx.createGain();
        master.gain.value = .34;
        master.connect(ctx.destination);
        grit = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .55), ctx.sampleRate);
        const samples = grit.getChannelData(0);
        let drift = 0;
        for (let i = 0; i < samples.length; i++) {
          drift = drift * .77 + (Math.random() * 2 - 1) * .23;
          samples[i] = drift * (.55 + Math.random() * .45);
        }
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch {
      // Audio availability does not affect the run.
    }
  }

  function voice(source, route, time, length, volume) {
    const gain = ctx.createGain();
    source.connect(route);
    route.connect(gain);
    gain.connect(master);
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .008);
    gain.gain.exponentialRampToValueAtTime(.001, time + length);
    source.start(time);
    source.stop(time + length + .01);
    source.onended = () => {
      source.disconnect();
      if (route !== source) route.disconnect();
      gain.disconnect();
    };
  }

  function bell(time, pitch, decay, volume, target = pitch) {
    const tone = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(pitch, time);
    tone.frequency.exponentialRampToValueAtTime(target, time + decay * .7);
    filter.type = 'lowpass';
    filter.frequency.value = 2100;
    voice(tone, filter, time, decay, volume);
  }

  function scrape(time, from, to, decay, volume) {
    const stone = ctx.createBufferSource();
    stone.buffer = grit;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = .85;
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + decay);
    voice(stone, filter, time, decay, volume);
  }

  function play(type, precise = false) {
    if (muted || ctx?.state !== 'running') return;
    const t = ctx.currentTime;
    switch (type) {
      case 'start':
        bell(t, 196, .18, .19);
        bell(t + .11, 293.66, .29, .24, 392);
        break;
      case 'turn':
        scrape(t, 1750, 690, .17, .3);
        bell(t + .03, precise ? 587.33 : 392, .25, .2);
        break;
      case 'jump':
        scrape(t, 450, 2600, .26, .29);
        bell(t, 247, .23, .23, precise ? 740 : 494);
        break;
      case 'land':
        bell(t, 120, .15, .25, 53);
        scrape(t, 1220, 270, .22, .35);
        break;
      case 'fall':
        bell(t, 190, .48, .27, 45);
        scrape(t, 1800, 170, .51, .51);
        break;
      case 'checkpoint':
      case 'win':
        [293.66, 440, 587.33, 739.99].forEach((pitch, i) => bell(t + i * .083, pitch, .46, .19));
        break;
      case 'early':
        scrape(t, 740, 330, .09, .16);
        break;
      case 'step':
        scrape(t, 1200, 430, .068, .11);
        break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (!muted) unlock();
    if (master) master.gain.setTargetAtTime(muted ? 0 : .34, ctx.currentTime, .025);
  }

  return { unlock, play, setMuted };
}
