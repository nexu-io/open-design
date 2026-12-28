// A struck ceramic click, a walnut tray knock, and a bright pentatonic match chime.
export function createAudio() {
  let context;
  let bus;
  let muted = false;

  function unlock() {
    if (muted) return;
    const AudioContext = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        bus = context.createGain();
        bus.gain.value = 0.46;
        bus.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Gameplay continues in browsers without an available audio device.
    }
  }

  function note(start, pitch, decay, amplitude, wave, endPitch = pitch) {
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = wave;
    voice.frequency.setValueAtTime(pitch, start);
    voice.frequency.exponentialRampToValueAtTime(endPitch, start + decay);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.linearRampToValueAtTime(amplitude, start + 0.005);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + decay);
    voice.connect(envelope).connect(bus);
    voice.start(start);
    voice.stop(start + decay + 0.015);
  }

  function ceramic(at, pitch, volume) {
    note(at, pitch, 0.105, volume, 'triangle', pitch * 0.88);
    note(at + 0.003, pitch * 2.67, 0.044, volume * 0.25, 'sine');
  }

  function chime(at, notes) {
    notes.forEach((pitch, index) => {
      const beat = at + index * 0.079;
      note(beat, pitch, 0.54, 0.12, 'sine');
      note(beat + 0.002, pitch * 2.01, 0.25, 0.034, 'sine');
      note(beat + 0.004, pitch * 3.98, 0.10, 0.012, 'sine');
    });
  }

  return {
    unlock,
    isMuted: () => muted,
    toggle() {
      muted = !muted;
      if (bus) {
        bus.gain.cancelScheduledValues(context.currentTime);
        bus.gain.setTargetAtTime(muted ? 0 : 0.46, context.currentTime, 0.012);
      }
      return muted;
    },
    play(type, phase) {
      if (muted || context?.state !== 'running') return;
      const time = context.currentTime + 0.01;
      if (type === 'pick' || type === 'match') {
        ceramic(time, 1200, 0.105);
        note(time + 0.26, 225, 0.13, 0.14, 'triangle', 134);
      }
      if (type === 'match' || type === 'clear') {
        const pitches = phase === 'victory' ? [587.33, 739.99, 880, 1174.66] : [659.25, 880, 987.77];
        chime(time + (type === 'match' ? 0.42 : 0.08), pitches);
      }
      if (type === 'deal' || type === 'shuffle') {
        for (let step = 0; step < 6; step++) {
          ceramic(time + step * 0.043, 580 + (step * 197) % 520, 0.095 - step * 0.009);
        }
      }
      if (type === 'undo' || type === 'flip') {
        ceramic(time, 720, 0.082);
        ceramic(time + 0.072, type === 'undo' ? 490 : 1080, 0.067);
      }
      if (type === 'hint') chime(time, [783.99, 880]);
      if (phase === 'gameover') note(time + 0.35, 265, 0.31, 0.12, 'triangle', 165);
    },
  };
}
