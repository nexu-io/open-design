import { sdkStorage } from './sdk.js';
const STORAGE_SLOT = 'shanghai-vice.sound';

export function createAudio() {
  let muted = false;
  try { muted = sdkStorage.getItem(STORAGE_SLOT) === 'off'; } catch {}
  let ctx, master, engine, siren, engineGain, sirenGain, filter, tires, tireGain, noise;
  let nextBeat = 0, beat = 0;

  function oscillator(type, output) {
    const source = ctx.createOscillator();
    source.type = type;
    source.connect(output);
    return source;
  }

  function unlock() {
    if (muted) return;
    if (!ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      ctx = new Audio();
      master = ctx.createGain();
      master.gain.value = .45;
      const compressor = ctx.createDynamicsCompressor();
      master.connect(compressor);
      compressor.connect(ctx.destination);
      engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      filter = ctx.createBiquadFilter();
      filter.frequency.value = 160;
      filter.Q.value = .9;
      filter.connect(engineGain).connect(master);
      engine = [oscillator('sawtooth', filter), oscillator('triangle', filter)];
      engine.forEach(source => source.start());
      sirenGain = ctx.createGain();
      sirenGain.gain.value = 0;
      sirenGain.connect(master);
      siren = oscillator('triangle', sirenGain);
      siren.start();

      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const samples = noise.getChannelData(0);
      let last = 0;
      for (let i = 0; i < samples.length; i++) {
        last = last * .33 + (Math.random() * 2 - 1) * .67;
        samples[i] = last;
      }
      tires = ctx.createBufferSource();
      tires.buffer = noise;
      tires.loop = true;
      const tireFilter = ctx.createBiquadFilter();
      tireFilter.type = 'bandpass';
      tireFilter.frequency.value = 1050;
      tireFilter.Q.value = 1.7;
      tireGain = ctx.createGain();
      tireGain.gain.value = 0;
      tires.connect(tireFilter).connect(tireGain).connect(master);
      tires.start();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function tone(at, from, to, length, volume, wave = 'sine') {
    const gain = ctx.createGain();
    const source = oscillator(wave, gain);
    source.frequency.setValueAtTime(from, at);
    source.frequency.exponentialRampToValueAtTime(to, at + length);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.linearRampToValueAtTime(volume, at + Math.min(.025, length * .25));
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    gain.connect(master);
    source.onended = () => gain.disconnect();
    source.start(at);
    source.stop(at + length);
  }

  function impact(at, high, length, volume) {
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const crack = ctx.createBiquadFilter();
    crack.type = 'bandpass';
    crack.frequency.setValueAtTime(high, at);
    crack.frequency.exponentialRampToValueAtTime(135, at + length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    source.connect(crack).connect(gain).connect(master);
    source.onended = () => gain.disconnect();
    source.start(at);
    source.stop(at + length);
  }

  function effect(type) {
    if (muted || !ctx || ctx.state !== 'running') return;
    const at = ctx.currentTime;
    if (type === 'gate' || type === 'win') {
      const notes = type === 'win' ? [293.66, 440, 587.33, 739.99, 880] : [587.33, 739.99, 880];
      notes.forEach((note, i) => tone(at + i * .075, note, note * .998, .22, .15, 'triangle'));
    } else if (type === 'beam' || type === 'transform') {
      const beam = type === 'beam';
      impact(at, beam ? 3200 : 1070, .28, .19);
      tone(at, beam ? 930 : 62, beam ? 68 : 440, .32, .19, 'sawtooth');
      tone(at + .036, beam ? 281 : 99, beam ? 37 : 660, .36, .12, 'triangle');
    } else if (type === 'hit' || type === 'disable' || type === 'loss') {
      impact(at, 1230, .27, .36);
      tone(at, 94, 29, .34, .36, 'triangle');
    } else if (type === 'start' || type === 'switch') {
      tone(at, 155, 233, .12, .14, 'triangle');
      tone(at + .08, 311, 466, .18, .12, 'triangle');
    }
  }

  function update(game) {
    if (!ctx || ctx.state !== 'running') return;
    const at = ctx.currentTime, p = game.player;
    const active = !muted && game.phase === 'playing';
    const rpm = Math.min(1, Math.abs(p.speed) / 80);
    const mechanical = p.form === 'mecha';
    const running = active && p.form !== 'foot';
    engineGain.gain.setTargetAtTime(running ? .105 + rpm * .087 : 0, at, .075);
    filter.frequency.setTargetAtTime(93 + rpm * 420 + (mechanical ? 125 : 0), at, .08);
    engine[0].frequency.setTargetAtTime((mechanical ? 37 : 29) + rpm * 79, at, .06);
    engine[1].frequency.setTargetAtTime((mechanical ? 72 : 58) + rpm * 161, at, .06);
    siren.frequency.setTargetAtTime(563 + (Math.sin(game.elapsed * 6.8) * .5 + .5) * 466, at, .08);
    sirenGain.gain.setTargetAtTime(active ? .015 + game.heat * .006 : 0, at, .12);
    tireGain.gain.setTargetAtTime(running ? rpm * Math.abs(p.steer) * .095 : 0, at, .08);
    if (!active) { nextBeat = at; return; }
    if (at < nextBeat) return;
    nextBeat = at + .285;
    const step = beat++ % 8;
    if (step % 2 === 0) {
      const note = [73.42, 73.42, 65.41, 87.31][step / 2];
      tone(at, note * 1.65, note, .18, .13, 'triangle');
    } else impact(at, 4600, .075, step === 3 || step === 7 ? .082 : .045);
  }

  function toggle() {
    muted = !muted;
    try { sdkStorage.setItem(STORAGE_SLOT, muted ? 'off' : 'on'); } catch {}
    if (!muted) unlock();
    if (ctx) master.gain.setTargetAtTime(muted ? 0 : .45, ctx.currentTime, .045);
    return muted;
  }
  return { unlock, effect, update, toggle, isMuted: () => muted };
}
