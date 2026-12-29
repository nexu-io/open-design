export function createAudio() {
  let context;
  let output;
  let noise;
  let enabled = true;

  function wake() {
    if (!enabled) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = .28;
        output.connect(context.destination);
        noise = context.createBuffer(1, Math.round(context.sampleRate * .12), context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === "suspended") context.resume().catch(() => {});
    } catch {
      enabled = false;
    }
  }

  function tone(hz, endHz, delay, duration, volume, wave = "sine") {
    const start = context.currentTime + delay;
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(hz, start);
    osc.frequency.exponentialRampToValueAtTime(endHz, start + duration);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .008);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    osc.connect(gain).connect(output);
    osc.start(start);
    osc.stop(start + duration);
  }

  function paper(delay, hz, duration, volume) {
    const start = context.currentTime + delay;
    const source = context.createBufferSource();
    const band = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noise;
    band.type = "bandpass";
    band.frequency.value = hz;
    band.Q.value = .85;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    source.connect(band).connect(gain).connect(output);
    source.start(start);
    source.stop(start + duration);
  }

  function bell(hz, delay = 0, duration = .32) {
    tone(hz, hz * .997, delay, duration, .22);
    tone(hz * 2.71, hz * 2.62, delay, duration * .66, .075);
    tone(hz * 4.07, hz * 4.04, delay, duration * .43, .045);
  }

  function play(event, amount) {
    if (!enabled || !context || context.state === "closed") return;
    switch (event) {
      case "start":
        paper(0, 1680, .095, .34);
        bell(329.63, .015, .35);
        bell(493.88, .075, .4);
        break;
      case "decision":
        paper(0, 440, .09, .36);
        tone(146, 72, 0, .12, .25, "triangle");
        paper(.074, 2350, .05, .16);
        break;
      case "task":
        paper(0, 2850, .048, .24);
        tone(260 + amount * 91, 260 + amount * 91, .011, .10, .15, "triangle");
        break;
      case "deal":
        paper(0, 1080, .087, .32);
        [659, 988, 1319].forEach((hz, i) => bell(hz, i * .051, .29));
        break;
      case "invest":
        bell(amount > 0 ? 879 : 440, 0, .26);
        if (amount > 0) bell(1318, .09, .30);
        break;
      case "promote":
      case "win":
        [392, 493.88, 587.33, 783.99].forEach((hz, i) => bell(hz, i * .083, event === "win" ? .8 : .33));
        if (event === "win") bell(1046.5, .42, .9);
        break;
      case "setback":
      case "loss":
        paper(0, 190, .11, .38);
        tone(event === "loss" ? 196 : 150, 67, 0, .37, .22, "triangle");
        break;
    }
  }

  function toggle() {
    enabled = !enabled;
    if (enabled) wake();
    if (output) output.gain.value = enabled ? .28 : 0;
    return enabled;
  }

  return { play, wake, toggle };
}
