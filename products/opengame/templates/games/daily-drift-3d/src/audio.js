import { clamp } from './config.js';

export function createAudio() {
  let context;
  let master;
  let engine;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = muted ? 0 : .29;
      master.connect(context.destination);
      const throttle = context.createGain();
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 430;
      filter.Q.value = 2.2;
      filter.connect(throttle).connect(master);
      throttle.gain.value = 0;
      const crank = context.createOscillator();
      const harmonics = context.createOscillator();
      crank.type = 'sawtooth';
      harmonics.type = 'triangle';
      crank.connect(filter);
      harmonics.connect(filter);
      crank.start();
      harmonics.start();
      engine = { throttle, filter, crank, harmonics };
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function setMuted(value) {
    muted = value;
    if (master) master.gain.setTargetAtTime(value ? 0 : .29, context.currentTime, .025);
  }

  function engineSpeed(speed, boost, playing, time) {
    if (!engine) return;
    const now = context.currentTime;
    const gear = Math.floor(speed / 12.5);
    const rev = speed % 12.5;
    const rpm = 37 + gear * 16 + rev * 5 + Math.sin(time * 38) * (boost ? 3 : 1);
    const { crank, harmonics, filter, throttle } = engine;
    crank.frequency.setTargetAtTime(rpm, now, .045);
    harmonics.frequency.setTargetAtTime(rpm * 1.99, now, .05);
    filter.frequency.setTargetAtTime(270 + rpm * (boost ? 6.8 : 2.9), now, .06);
    throttle.gain.setTargetAtTime(playing ? clamp(.07 + speed * .0014, .06, .16) : 0, now, .07);
  }

  function tone(from, to, start, length, type, level) {
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(to, start + length);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(level, start + Math.min(.025, length / 4));
    envelope.gain.exponentialRampToValueAtTime(.001, start + length);
    osc.connect(envelope).connect(master);
    osc.start(start);
    osc.stop(start + length);
    osc.onended = () => { osc.disconnect(); envelope.disconnect(); };
  }

  function noise(start, length, from, to, level) {
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * length), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    const sample = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const volume = context.createGain();
    filter.type = 'bandpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, start + length);
    volume.gain.setValueAtTime(level, start);
    volume.gain.exponentialRampToValueAtTime(.001, start + length);
    sample.buffer = buffer;
    sample.connect(filter).connect(volume).connect(master);
    sample.start(start);
    sample.onended = () => { sample.disconnect(); filter.disconnect(); volume.disconnect(); };
  }

  function effect(type) {
    if (!context || muted) return;
    const now = context.currentTime + .008;
    if (type === 'boost') {
      noise(now, .42, 550, 5200, .6);
      tone(130, 690, now, .38, 'sawtooth', .18);
      tone(320, 810, now + .07, .29, 'triangle', .19);
    } else if (type === 'hit') {
      noise(now, .27, 2100, 260, .72);
      tone(112, 36, now, .25, 'triangle', .58);
    } else if (type === 'drift' || type === 'close') {
      noise(now, .18, type === 'drift' ? 1100 : 3100, 650, .25);
    } else if (type === 'pass' || type === 'merge') {
      [392, 523, 659].forEach((note, index) => tone(note, note * 1.015, now + index * .047, .17, 'triangle', .22));
    } else if (type === 'win' || type === 'loss' || type === 'start') {
      const notes = { win: [392, 494, 587, 784], loss: [392, 330, 262], start: [196, 294, 392] }[type];
      notes.forEach((note, index) => tone(note, note * .988, now + index * .095, .26, 'triangle', .21));
    }
  }

  return { unlock, setMuted, engineSpeed, effect };
}
