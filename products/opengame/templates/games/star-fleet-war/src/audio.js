export function createFleetAudio() {
  let context;
  let mix;
  let noise;
  let muted = false;
  let pulseAt = 0;
  let pulseStep = 0;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -18;
      mix = context.createGain();
      mix.gain.value = .48;
      mix.connect(limiter).connect(context.destination);
      noise = context.createBuffer(1, Math.floor(context.sampleRate * .54), context.sampleRate);
      const data = noise.getChannelData(0);
      let previous = 0;
      for (let i = 0; i < data.length; i++) {
        previous = (previous + (Math.random() * 2 - 1) * .62) / 1.12;
        data[i] = Math.max(-1, Math.min(1, previous));
      }
    }
    if (context.state === "suspended") context.resume().catch(() => {});
  }

  function pitch(at, type, from, to, duration, volume, detune = 0) {
    const osc = context.createOscillator();
    const gate = context.createGain();
    osc.type = type;
    osc.detune.value = detune;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration);
    gate.gain.setValueAtTime(.0001, at);
    gate.gain.exponentialRampToValueAtTime(volume, at + .008);
    gate.gain.exponentialRampToValueAtTime(.0001, at + duration);
    osc.connect(gate).connect(mix);
    osc.start(at);
    osc.stop(at + duration + .01);
  }

  function burst(at, from, to, duration, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gate = context.createGain();
    source.buffer = noise;
    filter.type = "bandpass";
    filter.Q.value = .72;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    gate.gain.setValueAtTime(volume, at);
    gate.gain.exponentialRampToValueAtTime(.0001, at + duration);
    source.connect(filter).connect(gate).connect(mix);
    source.start(at);
    source.stop(at + duration);
  }

  function play(type, power) {
    if (muted || context?.state !== "running") return;
    const at = context.currentTime + .008;
    switch (type) {
      case "laser":
        pitch(at, "triangle", 980 + power * 210, 216, .085, .105);
        pitch(at, "sine", 1600 + power * 180, 630, .044, .075, 19);
        break;
      case "salvo":
        pitch(at, "sawtooth", 173, 72, .15, .065);
        break;
      case "explosion":
        burst(at, 1260, 90, .24, .42);
        pitch(at, "sine", 91, 42, .20, .18);
        break;
      case "pickup":
        for (const [index, note] of [392, 523, 659, 988].entries()) {
          pitch(at + index * .045, "sine", note, note * 1.018, .18, .20);
        }
        break;
      case "damage":
        burst(at, 690, 140, .23, .58);
        pitch(at, "triangle", 102, 43, .19, .27);
        break;
      case "warning":
        for (let beat = 0; beat < 3; beat++) {
          pitch(at + beat * .25, "triangle", 238, 196, .17, .20);
          pitch(at + beat * .25, "sine", 358, 294, .16, .15);
        }
        break;
      case "launch":
        pitch(at, "triangle", 94, 432, .35, .21);
        burst(at, 140, 1140, .33, .25);
        pulseStep = 0;
        pulseAt = at + .42;
        break;
      case "victory":
        burst(at, 1220, 65, .53, .69);
        for (const [index, note] of [196, 294, 392, 494, 587].entries()) {
          pitch(at + .15 + index * .095, "triangle", note, note, .36, .22);
        }
        break;
      case "loss":
        pitch(at, "triangle", 150, 34, .49, .28);
        burst(at, 786, 54, .43, .63);
        break;
    }
  }

  return {
    unlock,
    play,
    setMuted(value) {
      muted = Boolean(value);
      if (mix) mix.gain.setTargetAtTime(muted ? 0 : .48, context.currentTime, .015);
      if (!muted) unlock();
    },
    tick(boss, tempo) {
      if (muted || context?.state !== "running" || context.currentTime < pulseAt) return;
      const beat = pulseStep++ % 8;
      const at = context.currentTime + .008;
      pulseAt = at + .34 / Math.sqrt(tempo);
      const note = (boss ? [49,49,58,49,46,49,55,58] : [55,55,65,55,55,73,65,82])[beat];
      pitch(at, "triangle", note * 1.08, note, .20, beat % 4 === 0 ? .24 : .13);
      if (beat % 2 === 1) burst(at, 4800, 2300, .045, .11);
    },
  };
}
