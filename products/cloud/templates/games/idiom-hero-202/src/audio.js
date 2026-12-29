const TUNING = [196, 220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25];

export function createAudio() {
  let context, bus;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (muted || !Audio) return;
    try {
      if (!context) {
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = .7;
        bus.connect(context.destination);
      }
      if (context.state === "suspended") context.resume().catch(() => {});
    } catch {
      context = null;
    }
  }

  // Decaying upper partials give the notes a plucked silk-string attack.
  function string(note, time, volume = .1, color = 1) {
    const partials = [[1, 1, .33], [2.005, .41, .17], [3.012, .19 * color, .10], [4.04, .11 * color, .047]];
    for (const [ratio, weight, decay] of partials) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.frequency.value = note * ratio;
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(volume * weight, time + .004);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + decay);
      oscillator.connect(envelope).connect(bus);
      oscillator.start(time);
      oscillator.stop(time + decay + .006);
    }
  }

  function phrase(notes, spacing, volume) {
    notes.forEach((note, i) => string(TUNING[note], context.currentTime + i * spacing, volume));
  }

  return {
    unlock,
    setMuted(value) {
      muted = value;
      if (bus) bus.gain.setValueAtTime(value ? 0 : .7, context.currentTime);
    },
    cue(event) {
      if (!context || muted || !event) return;
      if (event.type === "start") phrase([0, 2, 4, 5], .055, .12);
      if (event.type === "select") string(TUNING[2], context.currentTime, .048, .5);
      if (event.type === "wrong") phrase(event.ended ? [2, 1, 0] : [1, 0], .10, .10);
      if (event.type === "right") {
        if (event.ended) phrase([0, 2, 4, 5, 7, 9, 7], .082, .12);
        else if (event.completed.length) phrase([3, 5, 7], .064, .10);
        else string(TUNING[3 + event.combo % 5], context.currentTime, .10);
      }
    },
  };
}
