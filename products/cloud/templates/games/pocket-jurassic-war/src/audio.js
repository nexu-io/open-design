export function createAudio() {
  let context;
  let master;
  let noise;
  let enabled = true;
  let beat = 0;
  let nextBeat = 0;
  let lastHit = 0;
  const AmbientContext = window.AudioContext || window.webkitAudioContext;

  function unlock() {
    if (!AmbientContext || !enabled) return;
    if (!context) {
      try { context = new AmbientContext(); } catch { return; }
      const compressor = context.createDynamicsCompressor();
      compressor.threshold.value = -15;
      master = context.createGain();
      master.gain.value = .67;
      master.connect(compressor).connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const samples = noise.getChannelData(0);
      let brown = 0;
      for (let i = 0; i < samples.length; i++) {
        brown = .72 * brown + Math.random() * .56 - .28;
        samples[i] = brown;
      }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(at, from, to, duration, volume, type = 'sine') {
    const osc = context.createOscillator();
    const amp = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration);
    amp.gain.setValueAtTime(.0001, at);
    amp.gain.exponentialRampToValueAtTime(volume, at + .012);
    amp.gain.exponentialRampToValueAtTime(.0001, at + duration);
    osc.connect(amp).connect(master);
    osc.start(at);
    osc.stop(at + duration + .017);
  }

  function breath(at, frequency, end, duration, volume, shape = 'bandpass') {
    const sample = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const amp = context.createGain();
    sample.buffer = noise;
    filter.type = shape;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(end, at + duration);
    filter.Q.value = 1.6;
    amp.gain.setValueAtTime(.0001, at);
    amp.gain.exponentialRampToValueAtTime(volume, at + Math.min(.055, duration * .32));
    amp.gain.exponentialRampToValueAtTime(.0001, at + duration);
    sample.connect(filter).connect(amp).connect(master);
    sample.start(at);
    sample.stop(at + duration + .01);
  }

  function bone(at, pitch, level) {
    tone(at, pitch * 1.034, pitch, .21, level, 'triangle');
    tone(at, pitch * 2.63, pitch * 2.55, .075, level * .28);
    breath(at, 2050, 980, .055, level * .7);
  }

  function play(kind, data = {}) {
    if (!enabled || context?.state !== 'running') return;
    const t = context.currentTime + .008;
    switch (kind) {
      case 'start':
        beat = 0;
        nextBeat = t + .19;
        tone(t, 149, 53, .29, .24);
        bone(t + .09, 330, .09);
        tone(t + .21, 222, 330, .36, .064, 'triangle');
        break;
      case 'egg': bone(t, 196, .09); break;
      case 'hatch':
        breath(t, 1900, 3900, .106, .21);
        tone(t + .04, 460, 970, .145, .07, 'triangle');
        bone(t + .12, 587, .07);
        break;
      case 'deploy':
        if (data.enemy) { tone(t, 94, 62, .15, .067); break; }
        tone(t, 98, 48, .21, .21);
        breath(t + .03, 660, 290, .19, .2);
        bone(t + .075, data.breed === 'trike' ? 196 : 294, .07);
        break;
      case 'shot': breath(t, 2100, 620, .11, .075); break;
      case 'hit':
        if (t - lastHit < .075) break;
        lastHit = t;
        tone(t, 132, 61, .095, .073);
        breath(t, 1290, 440, .085, .115);
        break;
      case 'fort':
        if (t - lastHit < .065) break;
        lastHit = t;
        tone(t, 115, 39, .23, .19);
        breath(t, 410, 104, .23, .24, 'lowpass');
        break;
      case 'score':
        bone(t, 450 + Math.min(data.combo, 6) * 46, .088);
        break;
      case 'wave':
        tone(t, 110, 83, .53, .11, 'triangle');
        tone(t + .09, 165, 124, .57, .075);
        break;
      case 'evolve':
        [220, 330, 392, 587].forEach((pitch, index) => bone(t + index * .082, pitch, .105));
        breath(t, 420, 1530, .42, .13);
        break;
      case 'roar':
        tone(t, 127, 43, .68, .24, 'sawtooth');
        tone(t + .035, 82, 35, .72, .18, 'triangle');
        breath(t, 730, 123, .73, .5, 'lowpass');
        breath(t + .06, 1300, 320, .51, .25);
        break;
      case 'win':
        [220, 294, 370, 440, 587].forEach((pitch, index) => bone(t + index * .125, pitch, .13));
        tone(t + .47, 146, 147, .82, .10);
        break;
      case 'loss':
        [220, 185, 123].forEach((pitch, index) => tone(t + index * .18, pitch, pitch * .79, .6, .10, 'triangle'));
        break;
    }
  }

  function ambience(active, stage) {
    if (!enabled || context?.state !== 'running') return;
    const now = context.currentTime;
    if (!active) { nextBeat = now + .13; return; }
    if (nextBeat < now - .09) nextBeat = now + .02;
    if (nextBeat > now + .05) return;
    const at = Math.max(now + .008, nextBeat);
    const step = beat % 16;
    const base = [98, 110, 98, 82][stage % 4];
    if ([0, 6, 8, 11, 14].includes(step)) tone(at, step % 2 ? 111 : 125, 45, .21, step === 0 ? .12 : .078);
    if ([2, 5, 10, 13].includes(step)) bone(at, base * [2, 3, 2.67, 3.56][beat % 4], .054);
    if (step % 2) breath(at, 3400, 1750, .09, .061);
    if (step === 0) {
      tone(at, base * 2, base * 2.004, 1.31, .037, 'triangle');
      tone(at, base * 3, base * 2.995, 1.53, .029);
    }
    beat++;
    nextBeat = at + .245 - Math.min(stage, 9) * .0035;
  }

  function toggle() {
    enabled = !enabled;
    if (enabled) unlock();
    if (context) master.gain.setTargetAtTime(enabled ? .67 : 0, context.currentTime, .026);
    return enabled;
  }

  return { unlock, play, ambience, toggle };
}
