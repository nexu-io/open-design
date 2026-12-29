/**
 * Inline spatial interaction helpers (hotspot placement, cross-container drag-or-tap props,
 * and character walk controller) spliced into the standalone exported & shared player runtime.
 */
export const EXPORTER_PLAYER_SPATIAL_SCRIPT = `
  function place(element, point) {
    const x = Math.min(92, Math.max(8, point.xPct));
    const y = Math.min(90, Math.max(12, point.yPct));
    element.style.left = x + '%';
    element.style.top = y + '%';
    element.style.setProperty('--ax', String(x));
  }
  function marker(name, label, point) {
    const element = document.createElement('div');
    element.className = 'anchor ' + name;
    element.textContent = label;
    place(element, point);
    spots.append(element);
    return element;
  }
  function draggable(card, target, commit) {
    let pointer, startX = 0, startY = 0, moved = false, spacer = null;
    function hit(event) {
      const box = target.getBoundingClientRect();
      const radius = Math.max(box.width * 0.68, 56);
      return Math.hypot(event.clientX - (box.left + box.width / 2), event.clientY - (box.top + box.height / 2)) <= radius;
    }
    function clear() {
      pointer = undefined;
      moved = false;
      card.classList.remove('dragging');
      card.style.left = '';
      card.style.top = '';
      if (spacer) { spacer.remove(); spacer = null; }
      target.classList.remove('over');
    }
    card.onpointerdown = event => {
      if (frozen() || (event.pointerType === 'mouse' && event.button !== 0) || pointer !== undefined) return;
      pointer = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      moved = false;
      try { card.setPointerCapture(pointer); } catch {}
    };
    card.onpointermove = event => {
      if (pointer !== event.pointerId || frozen()) return;
      if (!moved && Math.hypot(event.clientX - startX, event.clientY - startY) < 8) return;
      if (!moved) {
        moved = true;
        const rect = card.getBoundingClientRect();
        spacer = document.createElement('div');
        spacer.style.width = rect.width + 'px';
        spacer.style.height = rect.height + 'px';
        spacer.style.visibility = 'hidden';
        card.parentNode?.insertBefore(spacer, card);
        card.classList.add('dragging');
      }
      card.style.left = event.clientX + 'px';
      card.style.top = event.clientY + 'px';
      target.classList.toggle('over', hit(event));
    };
    card.onpointerup = event => {
      if (pointer !== event.pointerId) return;
      const shouldCommit = !moved || hit(event);
      clear();
      if (shouldCommit) commit();
    };
    card.onlostpointercapture = card.onpointercancel = clear;
  }
  function walker(config, zones) {
    const actor = config.actor;
    const point = { xPct: actor.startX, yPct: actor.startY };
    const sprite = marker('actor', actor.name, point);
    sprite.dataset.avatar = ({ umbrella_traveler: '☂', palace_empress: '♛', cyber_agent: '◈' })[actor.avatarStyle] || '●';
    if (actor.accentColor) sprite.style.setProperty('--accent', actor.accentColor);
    const meter = document.createElement('meter');
    meter.max = config.confirmDwellMs;
    meter.hidden = true;
    sprite.append(meter);
    let target, near;
    spots.onclick = event => {
      if (frozen() || event.target !== spots) return;
      const box = spots.getBoundingClientRect();
      target = { xPct: (event.clientX - box.left) * 100 / box.width, yPct: (event.clientY - box.top) * 100 / box.height };
    };
    const distance = zone => Math.hypot(zone.xPct - point.xPct, zone.yPct - point.yPct);
    const bound = value => Math.min(100, Math.max(0, value));
    return {
      moveTo(zone) { target = zone; },
      advance(delta) {
        let dx = 0, dy = 0;
        if (keys.size) target = null;
        for (const key of keys) {
          dx += directions[key][0];
          dy += directions[key][1];
        }
        const dt = Math.min(80, delta);
        let stride = actor.speedPctPerSec * dt / 1000;
        if (target) {
          dx = target.xPct - point.xPct;
          dy = target.yPct - point.yPct;
          if (distance(target) <= stride) { stride = distance(target); target = null; }
        }
        const length = Math.hypot(dx, dy) || 1;
        point.xPct = bound(point.xPct + dx * stride / length);
        point.yPct = bound(point.yPct + dy * stride / length);
        place(sprite, point);
        let closest;
        for (const zone of zones) {
          if (zone.enabled && distance(zone) <= zone.radiusPct && (!closest || distance(zone) < distance(closest))) closest = zone;
        }
        if (near !== closest) {
          near?.element.classList.remove('near');
          near = closest;
          near?.element.classList.add('near');
          meter.value = 0;
          meter.hidden = !near;
        }
        if (near) {
          meter.value += dt;
          if (meter.value >= meter.max) near.commit();
        }
      }
    };
  }
`.trim();
