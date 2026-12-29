export function createAudio() {
  let audio;
  let output;
  let muted = false;

  function unlock() {
    if (muted || !window.AudioContext) return;
    try {
      if (!audio) {
        audio = new AudioContext();
        output = audio.createGain();
        output.gain.value = .62;
        output.connect(audio.destination);
      }
      if (audio.state === 'suspended') audio.resume().catch(() => {});
    } catch {
      audio = null;
    }
  }

  // Short inharmonic overtones give each struck tile a ceramic edge.
  function strike(time, pitch, weight = .13, length = .27) {
    for (const [ratio, strength, decay] of [[1, 1, 1], [2.73, .34, .36], [5.16, .12, .16]]) {
      const tone = audio.createOscillator();
      const envelope = audio.createGain();
      tone.frequency.setValueAtTime(pitch * ratio, time);
      tone.frequency.exponentialRampToValueAtTime(pitch * ratio * .988, time + length * decay);
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(weight * strength, time + .006);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + length * decay);
      tone.connect(envelope).connect(output);
      tone.start(time);
      tone.stop(time + length * decay + .02);
    }
  }

  function play(kind, combo = 1) {
    if (muted || audio?.state !== 'running') return;
    const now = audio.currentTime;
    if (kind === 'hit') strike(now, [392, 440, 523.25][Math.min(combo - 1, 2)]);
    if (kind === 'miss') strike(now, 134, .22, .12);
    if (kind === 'hint') {
      strike(now, 659.25, .07, .21);
      strike(now + .075, 523.25, .06, .19);
    }
    if (kind === 'start') [293.66, 392].forEach((pitch, i) => strike(now + i * .09, pitch, .09));
    if (kind === 'victory') [392, 440, 523.25, 587.33, 783.99]
      .forEach((pitch, i) => strike(now + i * .086, pitch, .12, .46));
    if (kind === 'gameover') [293.66, 220, 146.83]
      .forEach((pitch, i) => strike(now + i * .14, pitch, .1, .34));
  }

  return {
    unlock, play,
    toggle() {
      muted = !muted;
      if (output) output.gain.setTargetAtTime(muted ? 0 : .62, audio.currentTime, .02);
      if (!muted) unlock();
      return muted;
    },
  };
}
