export function createAudio() {
  let context, bus, muted = false, lastShot = -1, lastHit = -1;
  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      bus = context.createGain();
      bus.gain.value = muted ? 0 : .32;
      bus.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(type, from, to, when, duration, amplitude) {
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, when);
    osc.frequency.exponentialRampToValueAtTime(to, when + duration);
    envelope.gain.setValueAtTime(.0001, when);
    envelope.gain.exponentialRampToValueAtTime(amplitude, when + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, when + duration);
    osc.connect(envelope).connect(bus);
    osc.start(when);
    osc.stop(when + duration + .005);
  }

  function event(name, data) {
    if (!context || muted || context.state !== 'running') return;
    const at = context.currentTime;
    const notes = (frequencies, step, amplitude = .22) => frequencies.forEach((f, i) =>
      tone('triangle', f, f * .986, at + i * step, .17, amplitude));
    switch (name) {
      case 'fire':
        if (at - lastShot < .095) break;
        lastShot = at;
        if (data.type === 'frost') {
          tone('sine', 1420, 740, at, .16, .085);
          tone('triangle', 770, 486, at + .019, .1, .045);
        } else tone('sine', data.type === 'sun' ? 660 : 412, 144, at, .085, .115);
        break;
      case 'hit':
        if (at - lastHit < .055) break;
        lastHit = at;
        tone('triangle', 142, 68, at, .06, .14);
        break;
      case 'plant':
        tone('sine', 330, 178, at, .13, .24);
        tone('triangle', 538, 474, at + .025, .12, .1);
        break;
      case 'merge':
        tone('triangle', 160, 440, at, .17, .27);
        notes([523.25, 659.25, 783.99, 1046.5], .063);
        break;
      case 'income': notes([659.25, 987.77], .052, .085); break;
      case 'kill': tone('triangle', 234, 84, at, .14, .19); break;
      case 'breach':
        tone('sawtooth', 182, 49, at, .34, .11);
        tone('sine', 83, 38, at, .38, .38);
        break;
      case 'start': notes([293.66, 392, 493.88, 587.33], .085); break;
      case 'wave': notes([196, 246.94, 196], .13, .18); break;
      case 'clear': notes([392, 493.88, 659.25], .075, .16); break;
      case 'win': notes([392, 493.88, 587.33, 783.99, 987.77], .10); break;
      case 'loss': notes([349.23, 293.66, 220, 146.83], .15); break;
    }
  }

  function setMuted(value) {
    muted = value;
    if (bus) bus.gain.setTargetAtTime(muted ? 0 : .32, context.currentTime, .025);
  }

  return { unlock, event, setMuted };
}
