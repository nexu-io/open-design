(() => {
  const FPS = 30;
  const FRAMES = 116;
  const DURATION = FRAMES / FPS;
  const message = 'Welcome to a whole new Framer';
  const scene = document.getElementById('prism');
  const welcome = document.getElementById('welcome');
  const clamp = v => Math.max(0, Math.min(1, v));
  const smooth = v => {
    const p = clamp(v);
    return p * p * (3 - 2 * p);
  };
  const revealAnchors = [
    [0, 7], [15, 10], [24, 12], [35, 18],
    [45, 22], [55, message.length],
  ];
  const interpolate = (frame, anchors) => {
    for (let i = 1; i < anchors.length; i++) {
      if (frame <= anchors[i][0]) {
        const [a, v] = anchors[i - 1];
        const [b, w] = anchors[i];
        return v + (w - v) * (frame - a) / (b - a);
      }
    }
    return anchors.at(-1)[1];
  };
  let lastState;
  function render(time) {
    const raw = Math.max(0, Number(time) || 0) * FPS;
    const nearest = Math.round(raw);
    const frame = Math.min(FRAMES - 1e-7,
      Math.abs(raw - nearest) < .0001 ? nearest : raw);
    const progress = smooth(frame / 42);
    const length = Math.min(message.length, Math.floor(interpolate(frame, revealAnchors)));
    scene.style.opacity = '1';
    welcome.textContent = message.slice(0, length);
    welcome.style.left = `${170 + 96 * progress}px`;
    welcome.style.top = `${322 + 8 * progress}px`;
    welcome.style.fontSize = `${72 - 16 * smooth(frame / 30)}px`;
    welcome.style.opacity = String(.82 + .18 * smooth(frame / 13));
    const optics = window.__glassPrism.render(frame);
    lastState = {frame, time: frame / FPS, revealedCharacters: length, ...optics};
    return lastState;
  }
  const clock = {time: 0};
  const timeline = gsap.timeline({paused: true});
  timeline.to(clock, {
    time: DURATION, duration: DURATION, ease: 'none',
    onUpdate: () => render(clock.time),
  }, 0);
  render(0);
  window.__templateScene = {
    render, getState: () => lastState, fps: FPS, duration: DURATION,
    text: message, revealAnchors,
  };
  window.__timelines = {main: timeline};
})();
