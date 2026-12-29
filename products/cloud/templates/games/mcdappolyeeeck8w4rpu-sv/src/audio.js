const ROOM_CHORDS = [
  [48, 55, 59, 62, 64], [47, 54, 57, 61, 66], [45, 52, 55, 59, 62],
  [53, 57, 60, 64, 67], [46, 53, 57, 60, 65], [48, 55, 60, 64, 69],
  [43, 50, 54, 57, 62], [50, 57, 60, 64, 69], [44, 51, 55, 58, 63],
  [41, 48, 52, 57, 60],
];

export function createAudio() {
  let context, output, echo, damp, pad;
  let muted = false;
  let room = -1;
  let nextChime = 0;
  const hz = note => 440 * 2 ** ((note - 69) / 12);

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      try { context = new Audio(); } catch { return; }
      output = context.createGain();
      output.gain.value = muted ? 0 : .32;
      output.connect(context.destination);
      echo = context.createDelay(.8);
      echo.delayTime.value = .31;
      damp = context.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.value = 1400;
      const feedback = context.createGain();
      feedback.gain.value = .29;
      echo.connect(damp).connect(feedback).connect(echo);
      damp.connect(output);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function voice(note, start, length, gain, shape, slide = 1, attack = .045) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(hz(note), start);
    oscillator.frequency.exponentialRampToValueAtTime(hz(note) * slide, start + length);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + attack);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
    oscillator.connect(envelope);
    envelope.connect(output);
    envelope.connect(echo);
    oscillator.start(start);
    oscillator.stop(start + length + .02);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  function stopPad() {
    if (!pad) return;
    const { nodes, bus } = pad;
    const now = context.currentTime;
    if (bus.gain.cancelAndHoldAtTime) bus.gain.cancelAndHoldAtTime(now);
    else bus.gain.cancelScheduledValues(now);
    bus.gain.linearRampToValueAtTime(0, now + .45);
    for (const node of nodes) node.stop(now + .46);
    nodes[0].onended = () => { nodes.forEach(node => node.disconnect()); bus.disconnect(); };
    pad = null;
  }

  function update(playing, rhythm) {
    if (!context || context.state !== 'running') return;
    if (!playing || muted) { stopPad(); return; }
    const now = context.currentTime;
    const chord = ROOM_CHORDS[rhythm];
    if (room !== rhythm || !pad) {
      stopPad();
      room = rhythm;
      const bus = context.createGain();
      bus.gain.setValueAtTime(0, now);
      bus.gain.linearRampToValueAtTime(.024, now + 1.5);
      bus.connect(output);
      const nodes = [chord[0] - 12, chord[1], chord[2]].map((note, index) => {
        const node = context.createOscillator();
        node.frequency.value = hz(note);
        node.detune.value = [-4, 3, -2][index];
        node.connect(bus);
        node.start();
        return node;
      });
      pad = { bus, nodes };
      nextChime = now + .55;
    }
    if (now >= nextChime) {
      const note = chord[2 + Math.floor(now * .65) % 3] + 12;
      voice(note, now, 2.25, .041, 'sine', .997, .16);
      voice(note + 7, now + .24, 1.85, .013, 'sine', 1, .12);
      nextChime = now + 3.15 - rhythm * .09;
    }
  }

  function touch(event, rhythm) {
    if (!context || muted) return;
    const now = context.currentTime;
    const chord = ROOM_CHORDS[rhythm];
    const note = chord[(event.index + event.combo - 1) % chord.length];
    if (event.kind === 'koi') {
      voice(note + 12, now, .7, .14, 'sine', 1.026);
      voice(note + 24, now + .065, .46, .042, 'sine', .993);
    } else {
      voice(note, now, .32, .075, 'triangle', .65, .018);
      voice(note + 19, now + .07, .54, .046, 'sine', 1);
    }
  }

  function setMuted(value) {
    muted = Boolean(value);
    if (context) output.gain.setTargetAtTime(muted ? 0 : .32, context.currentTime, .035);
  }

  return { unlock, update, touch, setMuted };
}
