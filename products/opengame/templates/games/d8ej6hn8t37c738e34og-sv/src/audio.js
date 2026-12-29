const CHORDS = [[48, 55, 59, 64, 67], [45, 52, 55, 60, 64], [41, 48, 52, 57, 60], [43, 50, 53, 57, 62]];
const hz = note => 440 * 2 ** ((note - 69) / 12);

export function createAudio() {
  let context;
  let output;
  let enabled = false;
  let noise;
  let nextNote = 0;
  let beat = 0;
  let suspendedByPage = false;

  function setup() {
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return false;
    if (context) return true;
    context = new AudioEngine();
    output = context.createGain();
    output.gain.value = 0;
    output.connect(context.destination);
    noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const samples = noise.getChannelData(0);
    for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
    return true;
  }

  async function toggle() {
    if (enabled) {
      enabled = false;
      output.gain.setTargetAtTime(0, context.currentTime, 0.035);
      return false;
    }
    try {
      if (!setup()) return false;
      await context.resume();
      enabled = context.state === 'running';
      output.gain.setTargetAtTime(enabled && !suspendedByPage ? 0.65 : 0, context.currentTime, 0.045);
      nextNote = context.currentTime;
    } catch {
      enabled = false;
    }
    return enabled;
  }

  function silence(hidden) {
    suspendedByPage = hidden;
    if (!enabled) return;
    output.gain.setTargetAtTime(hidden ? 0 : 0.65, context.currentTime, 0.08);
    nextNote = context.currentTime;
  }

  function bell(note, start, duration, volume, type = 'sine') {
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = type;
    osc.frequency.value = hz(note);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + 0.025);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(envelope).connect(output);
    osc.start(start);
    osc.stop(start + duration + 0.015);
  }

  function update() {
    if (!enabled || suspendedByPage || context.state !== 'running') return;
    const now = context.currentTime;
    if (nextNote < now - 0.18) nextNote = now;
    if (nextNote > now + 0.09) return;
    const start = Math.max(now, nextNote);
    const chord = CHORDS[Math.floor(beat / 8) % CHORDS.length];
    const sequence = [0, 2, 3, 4, 1, 3, 2, 4];
    const note = chord[sequence[beat % sequence.length]];
    bell(note + 12, start, 1.75, 0.027);
    bell(note + 24, start + 0.15, 1.25, 0.007);
    if (beat % 4 === 0) bell(chord[0] - 12, start, 3.4, 0.038);
    beat++;
    nextNote = start + 0.47;
  }

  function burst(combo, complete) {
    if (!enabled || suspendedByPage || context.state !== 'running') return;
    const now = context.currentTime;
    const snap = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    snap.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2750, now);
    filter.frequency.exponentialRampToValueAtTime(650, now + 0.24);
    filter.Q.value = 0.8;
    envelope.gain.setValueAtTime(0.095, now);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.31);
    snap.connect(filter).connect(envelope).connect(output);
    snap.start(now, Math.random() * 0.62, 0.34);
    const note = [74, 77, 79, 81, 84, 86][Math.min(combo, 6) - 1];
    bell(note, now + 0.018, 0.4, 0.055, 'triangle');
    bell(note + 12, now + 0.08, 0.52, 0.019);
    if (complete) [72, 76, 79, 84].forEach((pitch, index) => bell(pitch, now + index * 0.096, 1.6, 0.042));
  }

  return { toggle, silence, update, burst };
}
