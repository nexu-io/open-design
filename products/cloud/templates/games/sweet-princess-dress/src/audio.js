// The atelier motif is a six-eight celesta waltz. Wardrobe changes borrow notes from its scale.
const WALTZ = [
  [74, 78, 81, 85, 81, 78], [73, 76, 81, 83, 81, 76],
  [71, 74, 78, 81, 78, 74], [69, 73, 76, 79, 76, 73],
];
const ROOTS = [50, 45, 47, 45];
const FIT_NOTES = [74, 76, 78, 81, 83, 85];
const BEAT = .245;

export function createAudio() {
  let ctx;
  let output;
  let music;
  let muted = false;
  let running = false;
  let noteIndex = 0;
  let nextNote = 0;

  function unlock() {
    if (muted) return;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    if (!ctx) {
      ctx = new AudioEngine();
      output = ctx.createGain();
      output.gain.value = .39;
      output.connect(ctx.destination);
      music = ctx.createGain();
      music.gain.value = .47;
      music.connect(output);
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
  }

  function bell(note, at, volume, duration, bus = output) {
    const pitch = 440 * 2 ** ((note - 69) / 12);
    for (const [partial, strength, decay] of [[1, 1, 1], [2.01, .31, .54], [3.98, .09, .25]]) {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      const end = at + duration * decay;
      osc.frequency.value = pitch * partial;
      amp.gain.setValueAtTime(.0001, at);
      amp.gain.exponentialRampToValueAtTime(volume * strength, at + .009);
      amp.gain.exponentialRampToValueAtTime(.0001, end);
      osc.connect(amp).connect(bus);
      osc.start(at);
      osc.stop(end);
      osc.onended = () => { osc.disconnect(); amp.disconnect(); };
    }
  }

  function setMuted(value) {
    muted = value;
    if (!value) unlock();
    if (ctx) output.gain.setTargetAtTime(value ? 0 : .39, ctx.currentTime, .025);
  }

  function sync(active) {
    if (running === active) return;
    running = active;
    if (ctx) {
      nextNote = ctx.currentTime + .04;
      music.gain.setTargetAtTime(active ? .47 : .0001, ctx.currentTime, .04);
    }
  }

  function update() {
    if (!ctx || ctx.state !== 'running' || muted || !running) return;
    if (nextNote < ctx.currentTime) nextNote = ctx.currentTime + .025;
    while (nextNote < ctx.currentTime + .11) {
      const measure = Math.floor(noteIndex / 6) % WALTZ.length;
      const subdivision = noteIndex % 6;
      bell(WALTZ[measure][subdivision], nextNote, .077, .40, music);
      if (subdivision === 0 || subdivision === 3) bell(ROOTS[measure] + (subdivision ? 12 : 0), nextNote, .09, .74, music);
      nextNote += BEAT;
      noteIndex += 1;
    }
  }

  function cue(type, data) {
    if (!ctx || muted) return;
    const motifs = {
      start: [69, 74, 78],
      next_level: [69, 74, 81],
      equip: data.gain > 0 ? [FIT_NOTES[Math.min(data.streak, FIT_NOTES.length - 1)], 86] : [72],
      submit: [69, 74, 77, 81],
      win: [74, 78, 81, 86, 90],
      loss: [77, 73, 69],
    };
    const notes = motifs[type] || [];
    const at = ctx.currentTime + .015;
    notes.forEach((note, i) => bell(note, at + i * (type === 'equip' ? .055 : .10), .13, .51));
  }

  return { unlock, setMuted, sync, update, cue };
}
