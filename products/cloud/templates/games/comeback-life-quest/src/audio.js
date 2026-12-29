// Pitched kettle whistles, wood knocks, and little brass coin sounds.
export function createAudio() {
  let context;
  let output;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (muted || !Audio) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .50;
        output.connect(context.destination);
      }
      if (context.state === "suspended") context.resume().catch(() => {});
    } catch {
      // The game stays playable if the browser denies audio.
    }
  }

  function setMuted(value) {
    muted = value;
    if (output) output.gain.setTargetAtTime(value ? 0 : .50, context.currentTime, .025);
  }

  function tone(frequency, delay, length, strength, shape = "sine", end = frequency) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const start = context.currentTime + delay;
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + length);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(strength, start + Math.min(.014, length / 4));
    envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
    oscillator.connect(envelope);
    envelope.connect(output);
    oscillator.start(start);
    oscillator.stop(start + length + .02);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  function brass(note, at) {
    tone(note, at, .32, .13, "triangle");
    tone(note * 2.71, at, .12, .043);
  }

  function play({ kind, lane }) {
    if (!context || muted) return;
    switch (kind) {
      case "start":
        [293.66, 440, 587.33].forEach((note, i) => brass(note, i * .075));
        break;
      case "serve":
      case "combo":
        if (lane === 0) tone(870, 0, .12, .095, "sine", 1200);
        if (lane === 1) tone(174, 0, .10, .12, "triangle", 83);
        if (lane === 2) {
          tone(670, 0, .08, .075, "triangle", 250);
          tone(1270, .04, .09, .057);
        }
        brass(783.99, .055);
        if (kind === "combo") brass(1174.66, .125);
        break;
      case "miss":
        tone(228, 0, .19, .13, "triangle", 83);
        break;
      case "deal":
      case "upgrade":
        [440, 587.33, 739.99].forEach((note, i) => brass(note, i * .07));
        break;
      case "win":
        [392, 493.88, 587.33, 783.99, 987.77].forEach((note, i) => brass(note, .12 + i * .085));
        tone(196, .12, .65, .14, "triangle");
        break;
      case "loss":
        [392, 329.63, 220].forEach((note, i) => tone(note, i * .12, .35, .09, "triangle"));
        break;
    }
  }

  return { unlock, setMuted, play };
}
