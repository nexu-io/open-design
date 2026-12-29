(() => {
  'use strict';

  const DURATION = 308 / 30;
  const FPS = 30;
  const LAST_SOURCE_TIME = 307 / 30;
  const EPSILON = 0.000001;
  const EYE_START = 176 / 30;
  const GLOBE_START = 241 / 30;

  const scenes = [
    { id: 'lightning', start: 0, end: 1.7 },
    { id: 'funnel', start: 1.7, end: 3.8 },
    { id: 'speech', start: 3.8, end: EYE_START },
    { id: 'eye', start: EYE_START, end: GLOBE_START },
    { id: 'globe', start: GLOBE_START, end: DURATION }
  ];

  // Eight semantic anchors retain a common winding through every outline pose.
  // Intermediate poses describe the stepped and filled silhouettes between icons.
  const poses = {
    lightning: {
      points: [[-125, -115], [35, -320], [35, -35], [240, -35], [125, 115], [-35, 320], [-35, 35], [-240, 35]],
      radii: [12, 76, 32, 64, 12, 76, 32, 64]
    },
    steps: {
      points: [[-270, -250], [65, -250], [65, -25], [270, -25], [270, 250], [-65, 250], [-65, 25], [-270, 25]],
      radii: [32, 32, 32, 32, 32, 32, 32, 32]
    },
    block: {
      points: [[-270, -230], [65, -230], [270, -230], [270, -25], [270, 230], [-65, 230], [-270, 230], [-270, 25]],
      radii: [32, 0, 32, 0, 32, 0, 32, 0]
    },
    funnel: {
      points: [[-260, -220], [65, -220], [260, -220], [260, -125], [100, -5], [100, 230], [20, 230], [-260, -150]],
      radii: [32, 0, 32, 27, 24, 32, 32, 20]
    },
    filled: {
      points: [[-270, -220], [65, -220], [270, -220], [270, -25], [270, 230], [100, 230], [20, 230], [-270, -150]],
      radii: [32, 0, 32, 0, 32, 0, 32, 20]
    },
    speech: {
      points: [[-270, -220], [65, -220], [270, -220], [270, -25], [270, 140], [-20, 140], [-90, 55], [-270, 235]],
      radii: [100, 0, 100, 0, 100, 27, 32, 38]
    },
    capsule: {
      points: [[-230, -40], [0, -40], [230, -40], [270, 0], [230, 40], [0, 40], [-230, 40], [-270, 0]],
      radii: [36, 0, 36, 44, 36, 0, 36, 44]
    },
    eye: {
      points: [[-135, -120], [0, -240], [135, -120], [270, 0], [135, 120], [0, 240], [-135, 120], [-270, 0]],
      radii: [0, 120, 0, 26, 0, 120, 0, 26]
    }
  };

  const outlineStops = [
    [0, 'lightning'],
    [1.7, 'lightning'],
    [1.93, 'steps'],
    [2.1, 'steps'],
    [2.22, 'block'],
    [2.43, 'funnel'],
    [3.75, 'funnel'],
    [3.96, 'filled'],
    [4.1, 'filled'],
    [4.43, 'speech'],
    [5.76, 'speech'],
    [EYE_START, 'capsule'],
    [6.0, 'eye']
  ];

  const blinkStops = [
    [EYE_START, 1], [6.0, 0],
    [6.433333333, 0], [6.466666667, 1],
    [6.566666667, 1], [6.633333333, 0],
    [6.733333333, 0.15], [6.766666667, 1],
    [6.866666667, 1], [6.933333333, 0],
    [7.866666667, 0], [7.9, 0.15],
    [7.966666667, 0.5], [8.0, 1], [GLOBE_START, 1]
  ];

  const ghostStops = [
    [EYE_START, 0], [6.4, 0], [6.466666667, 0.55],
    [6.5, 0], [6.566666667, 0], [6.6, 0.5],
    [6.633333333, 0], [6.7, 0], [6.733333333, 0.38],
    [6.766666667, 0], [6.866666667, 0], [6.9, 0.3],
    [6.933333333, 0], [7.933333333, 0], [8.0, 0.55],
    [GLOBE_START, 0]
  ];

  const nodes = {
    film: document.getElementById('film'),
    stage: document.getElementById('icon-stage'),
    position: document.getElementById('icon-position'),
    outline: document.getElementById('shape-path'),
    pupil: document.getElementById('pupil'),
    ghost: document.getElementById('eye-ghost'),
    ghostOutline: document.getElementById('eye-ghost-outline'),
    ghostPupil: document.getElementById('eye-ghost-pupil'),
    globePanels: document.getElementById('globe-panels'),
    scenes: scenes.map(scene => document.getElementById(scene.id)),
    panels: Array.from({ length: 18 }, (_, index) => document.getElementById(`globe-panel-${String(index).padStart(2, '0')}`)),
    settings: {
      background: document.getElementById('setting-background'),
      foreground: document.getElementById('setting-foreground'),
      iconScale: document.getElementById('setting-icon-scale'),
      centerX: document.getElementById('setting-center-x'),
      centerY: document.getElementById('setting-center-y')
    }
  };

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const mix = (from, to, progress) => from + (to - from) * progress;
  const smooth = value => value * value * (3 - 2 * value);
  const rounded = value => Number(value.toFixed(4));

  function numericSetting(node, fallback, minimum, maximum) {
    const value = Number.parseFloat(node.textContent);
    return Number.isFinite(value) ? clamp(value, minimum, maximum) : fallback;
  }

  function colorSetting(node, fallback) {
    const value = node.textContent.trim();
    return /^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback;
  }

  function readSettings() {
    return {
      background: colorSetting(nodes.settings.background, '#000000'),
      foreground: colorSetting(nodes.settings.foreground, '#ffffff'),
      iconScale: numericSetting(nodes.settings.iconScale, 1, 0.25, 1.6),
      centerX: numericSetting(nodes.settings.centerX, 540, 0, 1080),
      centerY: numericSetting(nodes.settings.centerY, 673, 0, 1350)
    };
  }

  function valueAt(stops, time, eased = true) {
    if (time <= stops[0][0]) return stops[0][1];
    for (let index = 1; index < stops.length; index += 1) {
      const previous = stops[index - 1];
      const next = stops[index];
      if (time <= next[0]) {
        const progress = clamp((time - previous[0]) / (next[0] - previous[0]), 0, 1);
        return mix(previous[1], next[1], eased ? smooth(progress) : progress);
      }
    }
    return stops[stops.length - 1][1];
  }

  function blendPose(from, to, progress) {
    return {
      points: from.points.map((point, index) => [mix(point[0], to.points[index][0], progress), mix(point[1], to.points[index][1], progress)]),
      radii: from.radii.map((radius, index) => mix(radius, to.radii[index], progress))
    };
  }

  function outlineAt(time) {
    if (time <= outlineStops[0][0]) return blendPose(poses.lightning, poses.lightning, 0);
    for (let index = 1; index < outlineStops.length; index += 1) {
      const previous = outlineStops[index - 1];
      const next = outlineStops[index];
      if (time <= next[0]) {
        const progress = smooth(clamp((time - previous[0]) / (next[0] - previous[0]), 0, 1));
        return blendPose(poses[previous[1]], poses[next[1]], progress);
      }
    }
    return blendPose(poses.eye, poses.eye, 0);
  }

  // Round each semantic corner by trimming adjacent edges and joining them
  // with a quadratic curve. This also rounds the projected globe tiles.
  function polygonPath(points, radii) {
    const corners = points.map((point, index) => {
      const before = points[(index + points.length - 1) % points.length];
      const after = points[(index + 1) % points.length];
      const beforeLength = Math.hypot(before[0] - point[0], before[1] - point[1]);
      const afterLength = Math.hypot(after[0] - point[0], after[1] - point[1]);
      const requested = Array.isArray(radii) ? radii[index] : radii;
      const distance = Math.min(requested, beforeLength * 0.46, afterLength * 0.46);
      return {
        point,
        entry: beforeLength > 0.000001 ? [mix(point[0], before[0], distance / beforeLength), mix(point[1], before[1], distance / beforeLength)] : point,
        exit: afterLength > 0.000001 ? [mix(point[0], after[0], distance / afterLength), mix(point[1], after[1], distance / afterLength)] : point
      };
    });
    const coordinates = point => `${rounded(point[0])} ${rounded(point[1])}`;
    let path = `M ${coordinates(corners[0].entry)}`;
    corners.forEach((corner, index) => {
      path += ` Q ${coordinates(corner.point)} ${coordinates(corner.exit)}`;
      path += ` L ${coordinates(corners[(index + 1) % corners.length].entry)}`;
    });
    return `${path} Z`;
  }

  function globePatch(longitudeIndex, latitudeIndex, yaw) {
    const radius = 265;
    const longitudeGap = 0.065;
    const latitudeBands = [[-1.49, -0.46], [-0.34, 0.34], [0.46, 1.49]];
    const center = longitudeIndex * Math.PI / 3 + yaw;
    const wrapped = Math.atan2(Math.sin(center), Math.cos(center));
    const left = Math.max(-Math.PI / 2, wrapped - Math.PI / 6 + longitudeGap);
    const right = Math.min(Math.PI / 2, wrapped + Math.PI / 6 - longitudeGap);
    if (right - left <= 0.012) return { d: 'M 0 0 Z', opacity: 0, longitude: wrapped, width: 0 };

    const [top, bottom] = latitudeBands[latitudeIndex];
    const project = (longitude, latitude) => {
      const horizontal = (longitude - (left + right) / 2) / ((right - left) / 2);
      const edgeBow = Math.abs(latitude) < 0.8 ? 0.1 * (1 - horizontal * horizontal) : 0;
      return [radius * Math.cos(latitude) * Math.sin(longitude), radius * 0.92 * Math.sin(latitude) * (1 - edgeBow)];
    };
    const points = [];
    const segments = 4;
    for (let index = 0; index <= segments; index += 1) points.push(project(mix(left, right, index / segments), top));
    for (let index = 1; index <= segments; index += 1) points.push(project(right, mix(top, bottom, index / segments)));
    for (let index = 1; index <= segments; index += 1) points.push(project(mix(right, left, index / segments), bottom));
    for (let index = 1; index < segments; index += 1) points.push(project(left, mix(bottom, top, index / segments)));
    const centroid = points.reduce((sum, point) => [sum[0] + point[0] / points.length, sum[1] + point[1] / points.length], [0, 0]);
    const separatedPoints = points.map(point => [mix(centroid[0], point[0], 0.89), mix(centroid[1], point[1], 0.89)]);
    return { d: polygonPath(separatedPoints, 26), opacity: 1, longitude: wrapped, width: right - left };
  }

  function stateAt(requestedTime) {
    const time = clamp(Number.isFinite(Number(requestedTime)) ? Number(requestedTime) : 0, 0, LAST_SOURCE_TIME);
    const settings = readSettings();
    const scene = scenes.find(candidate => time + EPSILON >= candidate.start && time + EPSILON < candidate.end) || scenes[scenes.length - 1];
    const blink = valueAt(blinkStops, time);
    let outline = outlineAt(time);
    if (time >= EYE_START - EPSILON) outline = blendPose(poses.eye, poses.capsule, blink);

    const scaleX = valueAt([[0, 0.783], [0.2, 0.945], [1.5, 1], [1.7, 1.16], [1.93, 1], [DURATION, 1]], time);
    const scaleY = valueAt([[0, 0.316], [0.2, 0.925], [1.5, 0.99], [1.7, 1.11], [1.93, 1], [DURATION, 1]], time);
    const offsetY = valueAt([[0, 0], [1.93, 0], [2.43, 15], [5.76, 15], [EYE_START, 0], [DURATION, 0]], time);
    const globeScale = valueAt([[GLOBE_START, 0.75], [8.1, 0.95], [8.17, 1.045], [8.4, 1], [10.13, 1], [LAST_SOURCE_TIME, 0.72]], time);
    const yaw = -0.08 + (time - GLOBE_START) * 5.8;
    const panels = Array.from({ length: 18 }, (_, index) => globePatch(Math.floor(index / 3), index % 3, yaw));
    return {
      time,
      sceneID: scene.id,
      settings,
      outline: { points: outline.points, radii: outline.radii, d: polygonPath(outline.points, outline.radii), scaleX, scaleY, offsetY },
      eye: { blink, pupilOpacity: 1 - blink, ghostOpacity: valueAt(ghostStops, time), ghostScaleY: mix(0.24, 0.55, 1 - blink) },
      globe: { yaw, scale: globeScale, panels }
    };
  }

  const pupilPath = polygonPath([[0, -72], [72, 0], [0, 72], [-72, 0]], 28);
  const ghostPath = polygonPath(poses.eye.points, poses.eye.radii);
  let currentState;

  function render(time) {
    currentState = stateAt(time);
    const { settings, outline, eye, globe } = currentState;
    nodes.film.style.backgroundColor = settings.background;
    nodes.film.style.setProperty('--background', settings.background);
    nodes.film.style.setProperty('--foreground', settings.foreground);
    nodes.stage.style.fill = settings.foreground;
    nodes.position.setAttribute('transform', `translate(${settings.centerX} ${settings.centerY}) scale(${settings.iconScale})`);
    nodes.outline.setAttribute('d', outline.d);
    nodes.outline.setAttribute('transform', `translate(0 ${rounded(outline.offsetY)}) scale(${rounded(outline.scaleX)} ${rounded(outline.scaleY)})`);
    nodes.scenes.forEach((node, index) => {
      node.style.opacity = scenes[index].id === currentState.sceneID ? '1' : '0';
    });
    nodes.pupil.setAttribute('d', pupilPath);
    nodes.pupil.style.fill = settings.background;
    nodes.pupil.style.opacity = String(eye.pupilOpacity);
    nodes.pupil.setAttribute('transform', `scale(1 ${rounded(1 - eye.blink * 0.85)})`);
    nodes.ghost.style.opacity = String(eye.ghostOpacity);
    nodes.ghost.setAttribute('transform', `scale(1 ${rounded(eye.ghostScaleY)})`);
    nodes.ghostOutline.setAttribute('d', ghostPath);
    nodes.ghostPupil.setAttribute('d', pupilPath);
    nodes.ghostPupil.style.fill = settings.background;
    nodes.globePanels.setAttribute('transform', `scale(${rounded(globe.scale)})`);
    nodes.panels.forEach((node, index) => {
      node.setAttribute('d', globe.panels[index].d);
      node.style.opacity = String(globe.panels[index].opacity);
    });
    return currentState;
  }

  const clock = { time: 0 };
  const timeline = gsap.timeline({ paused: true });
  timeline.to(clock, {
    time: DURATION,
    duration: DURATION,
    ease: 'none',
    onUpdate: () => render(clock.time)
  }, 0);

  window.__timelines = window.__timelines || {};
  window.__timelines.main = timeline;
  window.__templateScene = {
    render,
    stateAt,
    getState: () => JSON.parse(JSON.stringify(currentState)),
    scenes,
    duration: DURATION,
    fps: FPS
  };

  window.addEventListener('hf-seek', event => {
    const detail = event.detail;
    const time = typeof detail === 'number' ? detail : detail && (detail.time ?? detail.currentTime);
    if (Number.isFinite(Number(time))) render(Number(time));
  });
  render(0);
})();
