// Keep OpenTV's sticky stage, scroll distance and tab positions within this document.
const wrap = document.querySelector('.fb-scrolly');
const stage = wrap.querySelector('.fb-stage');
const dock = stage.querySelector('.fb-dock');
const tabs = [...dock.querySelectorAll('[data-feature]')];
const panels = [...document.querySelectorAll('[data-tv-feature-panel]')];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
// Localize templates before cloning them for scroll transitions and layout measurements.
if (new URLSearchParams(location.search).get('lang') === 'en') {
  document.documentElement.lang = 'en';
  document.querySelectorAll('[data-locale]').forEach(el => el.dataset.locale = 'en');
  for (const root of [document, ...panels.map(panel => panel.content)]) {
    root.querySelectorAll('[data-en]').forEach(el => el.textContent = el.dataset.en);
    root.querySelectorAll('[data-en-alt]').forEach(img => img.alt = img.dataset.enAlt);
  }
}

let active = 0;
let distance = 0;

function render(container, index) {
  const buttons = container.querySelectorAll('[data-feature]');
  buttons.forEach((button, i) => {
    button.setAttribute('aria-selected', String(i === index));
    button.tabIndex = i === index ? 0 : -1;
  });
  container.querySelector('.fb-mobile-title').textContent =
    buttons[index].querySelector('.feature-tab-title').textContent;
  container.querySelector('.fb-mobile-copy').textContent =
    buttons[index].querySelector('.feature-tab-desc').textContent;
  container.querySelector('.fb-card-wrap').setAttribute('aria-labelledby', tabs[index].id);
  container.querySelector('.selling-art').replaceChildren(panels[index].content.cloneNode(true));
}

function select(index) {
  if (active === index) return;
  active = index;
  const art = stage.querySelector('.selling-art');
  if (!reducedMotion.matches) {
    const ghost = art.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.classList.add('fb-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, {
      position: 'absolute',
      pointerEvents: 'none',
      left: art.offsetLeft + 'px',
      top: art.offsetTop + 'px',
      width: art.offsetWidth + 'px',
      height: art.offsetHeight + 'px',
    });
    art.parentElement.append(ghost);
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: 'forwards' }).onfinish = () =>
      ghost.remove();
    art.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' });
  }
  render(stage, index);
  if (!distance) tabs[index].scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function progress() {
  return parseFloat(stage.style.top) - wrap.getBoundingClientRect().top;
}

function sync() {
  if (!distance) return;
  const fraction = Math.max(0, Math.min(0.9999, progress() / distance));
  select(Math.floor(fraction * tabs.length));
}

function jump(index) {
  if (distance) {
    const middle = (distance * (index + 0.5)) / tabs.length;
    window.scrollTo({ top: scrollY - progress() + middle, behavior: 'instant' });
  }
  select(index);
}

function layout() {
  // Measure every panel first so switching never shifts the scroll thresholds.
  const probe = stage.cloneNode(true);
  probe.querySelectorAll('.fb-ghost').forEach((el) => el.remove());
  probe.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  probe.classList.add('fb-measuring');
  probe.inert = true;
  probe.style.cssText =
    'position:absolute;visibility:hidden;top:0;left:0;height:auto;width:' +
    stage.getBoundingClientRect().width +
    'px';
  wrap.append(probe);
  let height = 0,
    artHeight = 0,
    detailHeight = 0;
  tabs.forEach((_, index) => {
    render(probe, index);
    artHeight = Math.max(artHeight, probe.querySelector('.selling-art').offsetHeight);
    detailHeight = Math.max(detailHeight, probe.querySelector('.fb-mobile-description').offsetHeight);
    height = Math.max(height, probe.offsetHeight);
  });
  for (const el of [stage, probe]) {
    el.style.setProperty('--fb-art-height', artHeight + 'px');
    el.style.setProperty('--fb-detail-height', detailHeight + 'px');
  }
  stage.style.height = Math.max(height, probe.offsetHeight) + 'px';
  probe.remove();
  dock.setAttribute('aria-orientation', innerWidth <= 900 ? 'horizontal' : 'vertical');
  distance = innerWidth > 900 && innerHeight >= 520 ? Math.round(innerHeight * 0.6) * (tabs.length - 1) : 0;
  wrap.classList.toggle('is-scrolly', !!distance);
  wrap.style.height = distance ? stage.offsetHeight + distance + 'px' : '';
  stage.style.top = distance ? Math.max(76, Math.round((innerHeight - stage.offsetHeight) / 2)) + 'px' : '';
  sync();
}

tabs.forEach((button, index) => {
  button.onclick = () => jump(index);
  button.onkeydown = (event) => {
    const next = {
      ArrowLeft: index - 1,
      ArrowUp: index - 1,
      ArrowRight: index + 1,
      ArrowDown: index + 1,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next == null) return;
    event.preventDefault();
    const target = (next + tabs.length) % tabs.length;
    jump(target);
    tabs[target].focus({ preventScroll: true });
  };
});
let resizeTimer;
window.addEventListener('scroll', sync, { passive: true });
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(layout, 150);
});
layout();
document.fonts.ready.then(layout);

const video = document.querySelector('#hero-video');
new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting || reducedMotion.matches) {
    video.pause();
    return;
  }
  video.play().catch(error => {
    // Scrolling out of view can interrupt the pending play request.
    if (error.name !== 'AbortError') console.warn('Short Drama Studio preview playback failed', error);
  });
}).observe(video);
