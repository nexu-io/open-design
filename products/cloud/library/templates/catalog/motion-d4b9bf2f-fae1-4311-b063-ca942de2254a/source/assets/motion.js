(() => {
  const FPS = 30000 / 1001;
  const D = 29.996633;
  const clamp = value => Math.max(0, Math.min(1, value));
  const smooth = value => value * value * (3 - 2 * value);
  const select = selector => {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`Missing required template element ${selector}`);
    return element;
  };
  const handle = value => select(`[data-hf-id="${value}"]`);
  const fade = (time, start, end) => {
    const enter = smooth(clamp((time - start) / 0.35));
    const leave = 1 - smooth(clamp((time - end) / 0.35));
    return enter * leave;
  };
  const scenes = ['prompt1', 'workspace1', 'prompt2', 'workspace2', 'slashes', 'logo'].map(id => select(`#${id}`));
  const ranges = [[0, 4.1], [3.3, 11.2], [10.2, 16], [15.4, 23.2], [21.5, 26.4], [25.1, D]];
  const firstPrompt = handle('hf-typed1');
  const followupCopy = handle('hf-followupCopy');
  const designSystem = handle('hf-fozg');
  const cms = handle('hf-cms');
  const brand = handle('hf-brand');
  const skills = handle('hf-skills');
  const firstPromptStates = [
    { start: 0, end: 1, duration: 0.75, text: 'No gradients.' },
    { start: 1, end: 2, duration: 0.75, text: 'Use curly quotes' },
    { start: 2, end: Infinity, duration: 1.05, text: 'Use Inter Medium, never light' },
  ];

  function typeText(element, text, progress) {
    element.textContent = text.slice(0, Math.floor(text.length * clamp(progress)));
  }

  function render(time) {
    const t = Math.max(0, Math.min(D, time));
    scenes.forEach((scene, index) => {
      const opacity = fade(t, ranges[index][0], ranges[index][1]);
      scene.style.opacity = String(opacity);
      scene.style.transform = `translateY(${8 - 8 * opacity}px) scale(${0.99 + 0.01 * opacity})`;
    });

    const prompt = firstPromptStates.find(state => t < state.end);
    typeText(firstPrompt, prompt.text, (t - prompt.start) / prompt.duration);
    typeText(followupCopy, 'Create a new About page for the site\nuse ', (t - 10.45) / 2);
    typeText(designSystem, '/design-system', (t - 12.5) / 0.9);
    designSystem.style.opacity = t > 12.5 ? '1' : '0';
    cms.style.opacity = String(fade(t, 21.8, 22.6));
    brand.style.opacity = String(fade(t, 22.6, 23.65));
    skills.style.opacity = String(fade(t, 23.7, 26.4));
    skills.style.transform = `scale(${1 + 0.08 * Math.sin(Math.max(0, t - 23.7) * 8)})`;
    if (t < 0.02) scenes.forEach((scene, index) => { scene.style.opacity = index === 0 ? '1' : '0'; });
  }

  const clock = { time: 0 };
  const timeline = gsap.timeline({ paused: true });
  timeline.to(clock, { time: D, duration: D, ease: 'none', onUpdate: () => render(clock.time) }, 0);
  render(0);
  window.__templateScene = { render, fps: FPS };
  window.__timelines = { main: timeline };
})();
