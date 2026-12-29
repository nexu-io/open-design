/* Source-event reconstruction for the independent 161 B candidate. */
(() => {
  const FPS = 30000 / 1001;
  const FRAMES = 899;
  const DURATION = FRAMES / FPS;
  const q = selector => document.querySelector(selector);
  const clamp = value => Math.max(0, Math.min(1, value));
  const smooth = value => { const x = clamp(value); return x * x * (3 - 2 * x); };
  const between = (frame, start, end) => smooth((frame - start) / (end - start));
  const measured = (frame, keys) => {
    if (frame <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      if (frame <= keys[i][0]) {
        const previous = keys[i - 1], next = keys[i];
        return previous[1] + (next[1] - previous[1]) * between(frame, previous[0], next[0]);
      }
    }
    return keys[keys.length - 1][1];
  };
  const setOpacity = (element, value) => { element.style.opacity = clamp(value); };
  const show = (selector, value) => {
    const element = q(selector);
    element.style.visibility = value > .001 ? 'visible' : 'hidden';
    setOpacity(element, value);
  };
  const nav = '<div class="site-nav"><span>Sift®</span><span class="middle">Product<br>Teams<br>Pricing</span><span class="right">Start with Sift →</span></div>';
  const footer = '<div class="site-footer"><span>Sift®</span><span>hello@sift.ai<br>Privacy<br>Terms</span><span>© 2026 Sift Research, Inc.</span></div>';
  const cards = [
    ['Clear by default', 'Complex research workflows should feel understandable from the first question to the final review.'],
    ['Evidence matters', 'Answers should show where the information came from and make the source easy to inspect.'],
    ['Privacy is essential', 'Customer libraries, permissions, and sensitive work should remain under the team’s control.']
  ];
  const cardMarkup = cards.map((item, index) =>
    '<article class="principle-card card-' + index + '"><b>' + item[0] + '</b><p>' + item[1] + '</p></article>'
  ).join('');
  const researchPage = (extraClass) => [
    '<article class="sift-page research-site ', extraClass || '', '">', nav,
    '<section class="page-hero"><div class="eyebrow">ABOUT SIFT</div><h2>Helping teams do<br>better research.</h2>',
    '<p>Sift is a research assistant that helps teams find evidence, understand where it came from, and share conclusions others can verify.</p></section>',
    '<section class="build-row"><h3>What we’re building</h3><div><p>Research teams work across papers, notes, interviews, and web sources. Important context is often lost as information moves between tools and people.</p>',
    '<p>Sift brings that material into one place and keeps answers connected to the original source. The goal is to make research faster without making it harder to review.</p></div></section>',
    '<section class="principle-section"><h3>Our principles</h3><div class="principle-grid">', cardMarkup, '</div></section>',
    '<section class="work-row"><h3>How we work</h3><p>We focus on practical product decisions, dependable systems, and clear communication. We test ideas against real research tasks and improve them with direct feedback.</p></section>',
    footer, '</article>'
  ].join('');
  const mini = (extraClass, title, copy, asset) => [
    '<article class="sift-page side-site ', extraClass, '">', nav,
    '<div class="mini-content"><h2>', title, '</h2><p>', copy, '</p></div>',
    asset ? '<img class="mini-image" src="assets/media/' + asset + '" alt="Replaceable Sift website image">' : '',
    '<div class="mini-list"><span>Ground every answer<br>Quotes link to the evidence.</span><span>Search one shared library<br>Find papers, notes and context.</span>',
    '<span>Review claims faster<br>Keep the result attached.</span><span>Track what changed<br>Sources evolve over time.</span></div>',
    '</article>'
  ].join('');
  const aboutPage = [
    '<article class="sift-page about-page selected">', nav,
    '<section class="about-hero"><span class="eyebrow">About Sift®</span><div><h2>Research should<br>be easier to check.</h2>',
    '<p>Sift helps teams find useful evidence, understand where it came from, and share conclusions that others can verify. We build for researchers who need answers to stay connected to the source.</p></div></section>',
    '<img class="about-figure" src="assets/lfs/about-figures.png" alt="Replaceable blurred figures">',
    '<div class="about-lower"><img src="assets/media/about-landscape.png" alt="Replaceable landscape"><div><h3>Keep the evidence in view.</h3>',
    '<p>Research work often breaks down between discovery and review. Sources live in different tools, useful passages disappear into notes, and final claims become difficult to trace.</p>',
    '<p>Sift closes that gap by keeping every answer connected to a page and passage.</p></div></div>',
    '<section class="about-build"><h3>How we build</h3><div class="build-cards">',
    '<article><b>Show the source</b><p>Every useful answer should make its supporting evidence easy to open and inspect.</p></article>',
    '<article><b>Refuse weak evidence</b><p>A clear limit is more useful than a confident response the available material cannot support.</p></article>',
    '<article><b>Protect the library</b><p>Research permissions and private material should remain under the team’s control.</p></article>',
    '<article><b>Design for review</b><p>Shared work should help another person understand and verify the conclusion.</p></article>',
    '</div></section>',
    '<div class="about-bottom"><div><h3>Built around shared understanding.</h3><p>The best research tools help people think together. Sift gives teams a common place to ask questions, examine sources, and carry verified findings into the work that follows.</p></div><img src="assets/media/about-landscape.png" alt="Replaceable color landscape"></div>',
    footer, '</article>'
  ].join('');

  q('#workspace1').innerHTML = '<div id="research-wall" class="wall research-wall">' +
    mini('side-one', 'Research notes for teams who check the source.', 'Practical writing about literature reviews, shared research libraries, citation workflows, and building AI systems that show their evidence.', 'about-landscape.png') +
    mini('side-two', 'Sift® reads every paper, so you can read the right one.', 'An AI research assistant for teams who cite their sources.', 'wall-figures.png') +
    researchPage('selected') +
    mini('side-four', 'Evidence you can find, verify, and share.', 'Sift turns scattered papers, notes and web sources into answers your team can trace.', 'wall-neon.png') +
    mini('side-five', 'Privacy Policy', 'Information we collect and how it is used.', '') +
    '</div>';
  q('#workspace2').innerHTML = '<div id="about-wall" class="wall about-wall">' +
    mini('side-one', 'Sift® reads every paper, so you can read the right one.', 'An AI research assistant for teams who cite their sources.', 'wall-figures.png') +
    researchPage('research-complete') + aboutPage +
    mini('side-four', 'Evidence you can find, verify, and share.', 'Sift turns scattered papers and notes into answers.', 'wall-neon.png') +
    mini('side-five', 'Privacy Policy', 'Information we collect.', '') +
    '</div>';
  q('#slashes').innerHTML = '<div class="command-composer"><span id="command-typed">/skill</span></div><div id="command-chip" class="command-chip">/skills</div>';
  q('#logo').innerHTML = '<svg class="framer-svg" viewBox="0 0 46 65" aria-label="Framer mark"><path d="M0 0H46V21H23L46 43H23V65L0 43V21H23Z"/></svg>';
  q('#prompt1').insertAdjacentHTML('afterbegin', '<div class="opening-context"><span class="opening-brand">Sift®</span><span class="opening-about">About</span></div><div class="opening-tools">▷　＋</div>');

  const sceneIds = ['prompt1', 'workspace1', 'prompt2', 'workspace2', 'slashes', 'logo'];
  const scenes = Object.fromEntries(sceneIds.map(id => [id, q('#' + id)]));
  const chars = (text, progress) => text.slice(0, Math.max(0, Math.min(text.length, Math.floor(text.length * clamp(progress)))));
  const setText = (selector, text) => { q(selector).textContent = text; };
  function renderAt(input) {
    const t = Math.max(0, Math.min(DURATION, input));
    const frame = Math.min(FRAMES - 1, Math.floor(t * FPS + .00001));
    show('#prompt1', frame < 120 ? 1 : 1 - between(frame, 120, 145));
    show('#workspace1', between(frame, 122, 150) * (1 - between(frame, 333, 343)));
    show('#prompt2', between(frame, 338, 345) * (frame < 532 ? 1 : 0));
    show('#workspace2', (frame >= 532 ? 1 : 0) * (1 - between(frame, 686, 694)));
    show('#slashes', frame < 828 ? between(frame, 690, 695) : 0);
    show('#logo', frame >= 828 ? 1 : 0);

    let rule;
    if (frame < 42) rule = chars('No gradients.', (frame + 3) / 18);
    else if (frame < 77) rule = chars('Use curly quotes, not straight', (frame - 42) / 20);
    else rule = chars('Use Inter Medium, never light.', (frame - 77) / 23);
    setText('#prompt1 .typed', frame >= 123 ? '' : rule + (frame < 122 ? '│' : ''));
    const ruleScale = measured(frame, [[0, 1], [30, 1.05], [60, 1.35], [90, 1.75], [120, 2.45], [125, 2.5]]);
    scenes.prompt1.querySelector('.chat-shell').style.transform = 'perspective(900px) rotateY(-12deg) rotateZ(4deg) scale(' + ruleScale + ')';

    const camera = measured(frame, [[122, .58], [150, 1], [180, 2.23], [200, 2.23], [210, 2.75], [270, 2.75], [300, 1.25], [330, .95], [350, .74]]);
    const cameraY = measured(frame, [[122, 0], [150, 0], [180, 240], [200, 222], [210, -207], [240, -233], [270, -255], [300, 0], [350, 0]]);
    q('#research-wall').style.transform = 'translateY(' + cameraY + 'px) scale(' + camera + ')';
    const research = q('#workspace1 .research-site');
    for (const [property, keys] of Object.entries({
      '--hero-top': [[150, 37], [180, 67], [200, 67], [210, 75]],
      '--build-top': [[150, 135], [180, 160], [200, 185]],
      '--principle-top': [[150, 200], [180, 225], [200, 285]],
      '--work-top': [[150, 325], [180, 360], [200, 415]]
    })) research.style.setProperty(property, measured(frame, keys) + 'px');
    research.classList.toggle('skeleton', frame < 153);
    research.querySelector('.page-hero .eyebrow').classList.toggle('element-selected', frame >= 158 && frame < 200);
    research.querySelector('.page-hero h2').classList.toggle('element-selected', frame >= 165 && frame < 204);
    research.querySelector('.page-hero p').classList.toggle('element-selected', frame >= 190 && frame < 207);
    research.querySelector('.build-row h3').classList.toggle('element-selected', frame >= 169 && frame < 198);
    research.querySelector('.build-row div').classList.toggle('body-selection', frame >= 170 && frame < 191);
    for (const copy of research.querySelectorAll('.build-row p')) copy.classList.toggle('element-selected', frame >= 190 && frame < 214);
    research.querySelector('.principle-section').classList.toggle('skeleton-block', frame >= 165 && frame < 207);
    research.querySelector('.principle-section h3').classList.toggle('element-selected', frame >= 175 && frame < 195);
    research.querySelector('.work-row p').classList.toggle('element-selected', frame >= 201 && frame < 221);
    setOpacity(research.querySelector('.page-hero h2'), between(frame, 171, 180));
    setOpacity(research.querySelector('.page-hero p'), between(frame, 183, 199));
    setOpacity(research.querySelector('.build-row'), between(frame, 158, 192));
    for (const copy of research.querySelectorAll('.build-row p')) setOpacity(copy, between(frame, 184, 200));
    setOpacity(research.querySelector('.work-row'), between(frame, 188, 207));
    setOpacity(research.querySelector('.principle-grid'), between(frame, 196, 210));
    for (const [index, card] of [...research.querySelectorAll('.principle-card')].entries()) {
      const titleIn = [218, 232, 242][index];
      const copyIn = [221, 235, 244][index];
      const title = card.querySelector('b');
      const copy = card.querySelector('p');
      setOpacity(card, between(frame, [203, 206, 214][index], [208, 210, 220][index]));
      setOpacity(title, between(frame, titleIn, [228, 239, 249][index]));
      setOpacity(copy, between(frame, copyIn, [237, 240, 251][index]));
      card.classList.toggle('preselect', frame >= [205, 207, 214][index] && frame < [218, 228, 244][index]);
      card.classList.toggle('box-selected', frame >= [218, 228, 244][index] && frame < [246, 256, 261][index]);
      title.classList.toggle('element-selected', frame >= titleIn && frame < [259, 290, 290][index]);
      copy.classList.toggle('element-selected', frame >= [224, 232, 257][index] && frame < 282);
    }

    const aboutMessage = 'Create a new About page for the site';
    const initialMessage = chars(aboutMessage, (frame - 350) / 67);
    setText('[data-hf-id="hf-followupCopy"]', frame <= 350 ? 'Add follow-up...' : initialMessage + (frame < 420 ? '│' : frame < 465 ? '\n│' : '\nuse '));
    const command = chars('/design-system', (frame - 467) / 33);
    setText('#prompt2 .skill-highlight', command + (frame >= 469 && frame < 500 ? '│' : ''));
    setOpacity(q('#prompt2 .skill-highlight'), frame >= 469 ? 1 : 0);
    q('#prompt2 .skill-highlight').style.background = frame >= 500 ? '#113b52' : 'transparent';
    q('#prompt2 .skill-highlight').style.boxShadow = frame >= 500 ? '0 0 0 1px #14537b' : 'none';
    q('#prompt2 .skill-highlight').style.color = frame >= 500 ? '#1aa9f1' : '#f2f2f2';
    q('#prompt2 .typed').style.fontSize = measured(frame, [[345, 36], [423, 36], [450, 48], [520, 48]]) + 'px';
    q('#prompt2 .typed').style.whiteSpace = frame >= 445 ? 'pre' : 'pre-line';
    scenes.prompt2.querySelector('.chat-shell').style.height = measured(frame, [[345, 345], [423, 345], [450, 390], [520, 390]]) + 'px';
    scenes.prompt2.querySelector('.chat-shell').style.transform = 'translateX(' +
      measured(frame, [[350, 0], [423, 0], [450, 190], [480, 110], [520, 110]]) + 'px) translateY(' +
      measured(frame, [[345, -70], [423, -70], [450, 120], [480, 70], [520, 70]]) + 'px) scale(' +
      measured(frame, [[350, 1], [423, 1], [450, 1.65], [520, 1.65]]) + ')';

    q('#about-wall').style.transform = 'translate(' + measured(frame, [[530, 200], [545, 200], [570, 0]]) + 'px,' +
      measured(frame, [[520, 20], [570, 0], [640, 0], [650, -20], [660, -35], [670, -45], [680, -80], [690, -130]]) + 'px)';
    const about = q('#workspace2 .about-page');
    about.style.transform = 'translateX(' + measured(frame, [[545, -400], [550, -396], [555, -334], [560, -114], [565, -26], [570, 0]]) + 'px)';
    const completedResearch = q('#workspace2 .research-site');
    completedResearch.style.borderColor = frame < 555 ? '#168fc4' : '#18252b';
    completedResearch.style.boxShadow = frame < 555 ? '0 0 4px #0ac9ff,0 0 19px #037dbf77' : 'none';
    setOpacity(about, between(frame, 548, 558));
    const aboutScroll = measured(frame, [[520, 0], [620, 0], [630, -62], [640, -290], [650, -452], [680, -460], [690, -530]]);
    for (const element of about.querySelectorAll('.about-hero,.about-figure,.about-lower,.about-build,.about-bottom')) {
      element.style.transform = 'translateY(' + aboutScroll + 'px)';
    }
    about.classList.toggle('editing', frame >= 550 && frame < 576);
    setOpacity(about.querySelector('.about-hero'), between(frame, 553, 560));
    setOpacity(about.querySelector('.about-figure'), between(frame, 568, 580));
    setOpacity(about.querySelector('.about-lower'), between(frame, 590, 603));
    setOpacity(about.querySelector('.about-build'), between(frame, 620, 638));
    setOpacity(about.querySelector('.about-bottom'), between(frame, 635, 650));

    const composer = q('.command-composer');
    const chip = q('#command-chip');
    composer.style.display = frame >= 758 && frame < 790 ? 'block' : 'none';
    chip.style.display = frame >= 758 && frame < 790 ? 'none' : 'block';
    setText('#command-typed', (frame < 763 ? '' : frame < 768 ? '/s' : frame < 775 ? '/sk' : frame < 781 ? '/skill' : '/skills') + '│');
    setText('#command-chip', frame < 706 ? '/cms-structure' : frame < 726 ? '/motion-system' :
      frame < 736 ? '/analytics-report' : frame < 742 ? '/ppc-landing-page' :
      frame < 748 ? '/no-slop' : frame < 754 ? '/clean-up' :
      frame < 758 ? '/case-study' : '/skills');
    chip.classList.toggle('hot', frame >= 790);
    chip.style.setProperty('--sweep-angle', measured(frame, [[790, 170], [795, 220], [797, 250], [810, 490], [820, 570], [825, 690], [827, 715]]) + 'deg');
    chip.style.transform = 'translate(-50%,-50%) scale(' + measured(frame, [[700, 1], [750, 1], [790, 2], [810, 2.1], [825, 2], [827, 2]]) + ')';
    q('.framer-svg').style.opacity = frame >= 828 ? 1 : 0;
    q('.framer-svg').style.transform = 'translate(-50%,-50%) scale(' +
      measured(frame, [[828, 1.35], [830, 1.3], [835, 1.05], [840, 1]]) + ')';
    q('#film').dataset.renderFrame = String(frame);
    q('#film').dataset.time = t.toFixed(6);
  }
  const clock = { time: 0 };
  const timeline = gsap.timeline({ paused: true });
  timeline.to(clock, { time: DURATION, duration: DURATION, ease: 'none', onUpdate: () => renderAt(clock.time) });
  window.__timelines = { main: timeline };
  window.__templateScene = { render: renderAt, fps: FPS, sourceEvents: 8 };
  renderAt(0);
})();
