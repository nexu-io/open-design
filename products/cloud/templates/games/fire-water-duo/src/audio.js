export function createAudio() {
  let context;
  let output;
  let noise;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .44;
        output.connect(context.destination);
        noise = context.createBuffer(1, Math.floor(context.sampleRate * .48), context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state !== 'running') context.resume().catch(() => {});
    } catch {
      // Playback is optional when hosted in a restricted iframe.
    }
  }

  function voice(from, to, time, duration, amp, wave = 'sine') {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + duration);
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(amp, time + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    osc.connect(gain).connect(output);
    osc.start(time);
    osc.stop(time + duration);
  }

  function breath(time, duration, from, to, amp) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.Q.value = 2.5;
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(amp, time);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    source.connect(filter).connect(envelope).connect(output);
    source.start(time);
    source.stop(time + duration);
  }

  function bell(pitch, time, amp = .13) {
    voice(pitch, pitch * .992, time, .36, amp, 'triangle');
    voice(pitch * 2.71, pitch * 2.69, time, .15, amp * .34);
    voice(pitch * 4.17, pitch * 4.13, time, .095, amp * .15);
  }

  function play(kind, event = {}) {
    if (!output || muted || context.state !== 'running') return;
    const t = context.currentTime;
    const wet = event.element === 'water';
    switch (kind) {
      case 'jump':
        if (wet) {
          voice(265, 654, t, .17, .15);
          voice(420, 840, t + .025, .11, .067);
        } else {
          breath(t, .18, 565, 2300, .21);
          voice(120, 292, t, .15, .09, 'triangle');
        }
        break;
      case 'switch':
        bell(wet ? 586 : 391, t, .09);
        voice(wet ? 860 : 430, wet ? 1180 : 280, t, .13, .059);
        break;
      case 'land':
        breath(t, .11, wet ? 890 : 500, 210, .10);
        break;
      case 'gem': {
        const pitch = (wet ? 784 : 659) * 2 ** (((event.combo ?? 1) - 1) / 6);
        bell(pitch, t);
        bell(pitch * 1.5, t + .074, .09);
        break;
      }
      case 'gate':
        breath(t, .4, 244, 93, .38);
        voice(126, 49, t, .31, .17, 'triangle');
        bell(wet ? 440 : 349, t + .11, .12);
        break;
      case 'relay':
      case 'dock':
        bell(wet ? 523 : 440, t);
        bell(wet ? 698 : 660, t + .105);
        break;
      case 'loss':
        breath(t, .42, 1700, 140, .28);
        voice(219, 62, t, .43, .18, 'triangle');
        break;
      case 'win':
        [440, 554, 660, 880, 1109].forEach((pitch, i) => bell(pitch, t + i * .115));
        break;
      case 'begin':
        bell(293, t, .078);
        bell(440, t + .09, .083);
        break;
    }
  }

  function toggle() {
    muted = !muted;
    if (!muted) unlock();
    if (output) output.gain.setTargetAtTime(muted ? 0 : .44, context.currentTime, .016);
    return muted;
  }

  return { unlock, play, toggle };
}
