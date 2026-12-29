import { FILM_WIDTH, FILM_HEIGHT, REELS } from './config.js';
import { paintFilm } from './film.js';

const ASPECT = FILM_WIDTH / FILM_HEIGHT;
const center = rect => ({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
export const contains = (rect, x, y) => x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.film = document.createElement('canvas');
    this.film.width = FILM_WIDTH;
    this.film.height = FILM_HEIGHT;
    this.filmContext = this.film.getContext('2d');
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.loop = true;
    this.video.playsInline = true;
    this.video.preload = 'auto';
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.effects = [];
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.wide = w >= 645 && h < 560;
    const content = this.wide ? Math.min(700, w - 46) : Math.min(w - 40, 396, h * .51);
    const titleTop = h > 760 ? Math.max(85, (h - 610) / 2) : h > 590 ? 59 : 50;
    const film = this.wide ? Math.min(h - 90, content * .34) : Math.max(58, Math.min(content / ASPECT, h - titleTop - 266));
    return { content, titleTop, film, hudTop: h >= 580 ? 62 : 49 };
  }

  measure(preview, hud, level, trayCount) {
    const { w, h, wide } = this;
    this.preview = { x: preview.x, y: preview.y, w: preview.width, h: preview.height };
    const playTop = hud.bottom + 24;
    const area = Math.max(25, h - playTop - 40);
    const available = wide ? (hud.width - 28) / 2 : hud.width;
    const trayCols = Math.max(2, Math.min(5, level.cols === 2 ? Math.min(4, trayCount) : level.cols));
    const trayRows = Math.max(1, Math.ceil(trayCount / trayCols));
    const gap = 5;
    const maxBoard = Math.min(available, area * ASPECT * (wide ? .97 : .56));
    const boardX = wide ? hud.x : (w - maxBoard) / 2;
    this.board = { x: boardX, y: playTop, w: maxBoard, h: maxBoard / ASPECT };
    const trayTop = wide ? playTop : playTop + this.board.h + 35;
    const maxTile = Math.min(92, (available - gap * (trayCols - 1)) / trayCols);
    const tileW = Math.max(8, Math.min(maxTile, Math.max(8, (h - trayTop - 39 - gap * (trayRows - 1)) / trayRows) * ASPECT));
    const tileH = tileW / ASPECT;
    const trayW = tileW * trayCols + gap * (trayCols - 1);
    this.tray = { x: wide ? hud.right - available + (available - trayW) / 2 : (w - trayW) / 2, y: trayTop, w: trayW, h: tileH * trayRows + gap * (trayRows - 1) };
    this.tiles = Array.from({ length: trayCount }, (_, index) => ({
      x: this.tray.x + index % trayCols * (tileW + gap),
      y: trayTop + Math.floor(index / trayCols) * (tileH + gap), w: tileW, h: tileH,
    }));
    this.slots = Array.from({ length: level.cols * level.rows }, (_, index) => ({
      x: boardX + index % level.cols * maxBoard / level.cols,
      y: playTop + Math.floor(index / level.cols) * this.board.h / level.rows,
      w: maxBoard / level.cols, h: this.board.h / level.rows,
    }));
  }

  setPlayback(reel, paused) {
    const changedReel = reel !== this.reel;
    if (changedReel) {
      this.reel = reel;
      const clip = REELS[reel].clip;
      if (clip) this.video.src = clip;
      else {
        this.video.removeAttribute('src');
        this.video.load();
      }
      this.filmClock = 0;
    }
    if (!changedReel && paused === this.paused) return;
    this.paused = paused;
    if (paused) this.video.pause();
    else if (REELS[reel].clip) this.video.play().catch(() => {});
  }

  path(rect, radius) {
    this.ctx.beginPath();
    this.ctx.roundRect(rect.x, rect.y, rect.w, rect.h, radius);
  }

  fill(rect, color, radius = 0) {
    this.path(rect, radius);
    this.ctx.fillStyle = color;
    this.ctx.fill();
  }

  outline(rect, color, radius = 0, width = 1) {
    this.path(rect, radius);
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = width;
    this.ctx.stroke();
  }

  background(reel) {
    const { ctx, w, h, bg } = this;
    ctx.fillStyle = '#07131a';
    ctx.fillRect(0, 0, w, h);
    if (bg.naturalWidth) {
      const scale = Math.max(w / bg.naturalWidth, h / bg.naturalHeight);
      const iw = bg.naturalWidth * scale;
      const ih = bg.naturalHeight * scale;
      ctx.globalAlpha = .22;
      ctx.drawImage(bg, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }
    const light = ctx.createRadialGradient(w * .5, h * .4, 0, w * .5, h * .44, Math.max(w * .51, h * .65));
    light.addColorStop(0, reel.mid + 'b8');
    light.addColorStop(.55, '#091d28c2');
    light.addColorStop(1, '#040e17');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#9cebe810';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const x of [Math.max(12, (w - 470) / 2), Math.min(w - 12, (w + 470) / 2)]) {
      ctx.moveTo(x, 52);
      ctx.lineTo(x, h - 24);
    }
    ctx.stroke();
  }

  frame(rect, color) {
    const { ctx } = this;
    const outer = { x: rect.x - 5, y: rect.y - 5, w: rect.w + 10, h: rect.h + 10 };
    ctx.save();
    ctx.shadowColor = '#000b';
    ctx.shadowBlur = 23;
    ctx.shadowOffsetY = 7;
    this.fill(outer, '#081720', 13);
    ctx.restore();
    this.outline(outer, color + '55', 13);
    this.outline({ x: rect.x - 2, y: rect.y - 2, w: rect.w + 4, h: rect.h + 4 }, '#e1ffff35', 10);
  }

  filmTile(source, id, rect, level, alpha = 1) {
    const { ctx } = this;
    const film = this.filmBounds;
    const w = film.w / level.cols;
    const h = film.h / level.rows;
    ctx.globalAlpha = alpha;
    ctx.drawImage(source, film.x + id % level.cols * w, film.y + Math.floor(id / level.cols) * h,
      w, h, rect.x, rect.y, rect.w, rect.h);
    ctx.globalAlpha = 1;
  }

  piece(source, id, rect, level, selected) {
    const { ctx } = this;
    const radius = Math.min(8, rect.h * .2);
    ctx.save();
    ctx.shadowBlur = selected ? 14 : 6;
    ctx.shadowOffsetY = selected ? 3 : 2;
    ctx.shadowColor = selected ? '#6ef8cf90' : '#000a';
    this.fill(rect, '#143440', radius);
    ctx.restore();
    ctx.save();
    this.path(rect, radius);
    ctx.clip();
    this.filmTile(source, id, rect, level);
    const gloss = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
    gloss.addColorStop(0, '#e3ffff59');
    gloss.addColorStop(.24, '#e3ffff00');
    gloss.addColorStop(.72, '#05172500');
    gloss.addColorStop(1, '#060c168a');
    this.fill(rect, gloss);
    ctx.restore();
    this.outline(rect, selected ? '#a7ffe9' : '#afdee47a', radius, selected ? 2 : 1);
  }

  label(text, x, y, color = '#a3c7c8', align = 'left', size = 10) {
    const { ctx } = this;
    ctx.font = '750 ' + size + 'px system-ui';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  drawPreview(source, reel) {
    const { ctx, preview } = this;
    if (preview.w < 1 || preview.h < 1) return;
    this.frame(preview, reel.light);
    ctx.save();
    this.path(preview, 9);
    ctx.clip();
    const filmWidth = Math.max(preview.w, preview.h * ASPECT);
    const filmHeight = filmWidth / ASPECT;
    this.drawFullFilm(source, { x: preview.x + (preview.w - filmWidth) / 2,
      y: preview.y + (preview.h - filmHeight) / 2, w: filmWidth, h: filmHeight });
    const vignette = ctx.createLinearGradient(0, preview.y, 0, preview.y + preview.h);
    vignette.addColorStop(0, '#030c1bbb');
    vignette.addColorStop(.21, '#030c1b00');
    vignette.addColorStop(.65, '#030c1b00');
    vignette.addColorStop(1, '#030c1be0');
    this.fill(preview, vignette);
    ctx.restore();
  }

  drawFullFilm(source, rect) {
    const film = this.filmBounds;
    this.ctx.drawImage(source, film.x, film.y, film.w, film.h, rect.x, rect.y, rect.w, rect.h);
  }

  drawBoard(source, game, reel, input) {
    const { ctx, board, tray, slots } = this;
    const complete = game.phase === 'victory';
    this.label('FILM FRAME', board.x, board.y - 13);
    this.label(complete ? 'COMPLETE' : 'LIVE', board.x + board.w, board.y - 13, reel.light, 'right');
    this.frame(board, reel.light);
    ctx.save();
    this.path(board, 9);
    ctx.clip();
    this.fill(board, '#07151e');
    if (complete) {
      this.drawFullFilm(source, board);
    } else {
      const activeSlot = input.drag ? slots.findIndex(rect => contains(rect, input.drag.x, input.drag.y)) : -1;
      const guide = game.mode === 'guided' ? game.level.guide : game.mode === 'timed' ? game.level.guide * .75 : 0;
      slots.forEach((rect, id) => {
        const locked = game.placed.has(id);
        const inset = { x: rect.x + 1, y: rect.y + 1, w: rect.w - 2, h: rect.h - 2 };
        if (locked || guide) this.filmTile(source, id, rect, game.level, locked ? 1 : guide);
        if (!locked) {
          this.outline(inset, '#a8f5ee37', 4);
          this.label('·', rect.x + rect.w / 2, rect.y + rect.h / 2, '#b6e6e38c', 'center', 17);
        }
        if (id === activeSlot || (input.focus?.area === 'board' && input.focus.index === id)) {
          this.fill(inset, '#9ffbe226', 4);
          this.outline(inset, '#a8ffe1', 4, 1.6);
        }
      });
    }
    ctx.restore();

    if (complete) return;
    this.label('TILE TRAY', tray.x, tray.y - 13);
    this.label(String(game.total - game.placed.size) + ' LEFT', tray.x + tray.w, tray.y - 13, '#a3c7c8', 'right');
    game.tray.forEach((id, index) => {
      const rect = this.tiles[index];
      if (game.placed.has(id) || input.drag?.id === id) {
        this.fill(rect, '#091c25aa', 7);
        this.outline(rect, '#5b879644', 7);
      } else {
        const focused = input.focus?.area === 'tray' && input.focus.index === index;
        this.piece(source, id, rect, game.level, focused || input.selected === id);
      }
    });
    if (input.drag && slots[0]) {
      const { x, y, id } = input.drag;
      const w = slots[0].w;
      const h = slots[0].h;
      this.piece(source, id, { x: x - w / 2, y: y - h / 2, w, h }, game.level, true);
    }
    this.label('DRAG A TILE INTO ITS MATCHING SLOT', this.w / 2, Math.min(this.h - 13, tray.y + tray.h + 22), '#a8c4c8', 'center', 9);
  }

  emit(event) {
    const rect = this.slots[event.slot] ?? this.board;
    if (!rect) return;
    const { x, y } = center(rect);
    const life = event.type === 'win' ? 1.7 : .82;
    const colors = event.type === 'miss' ? ['#ff957e'] : ['#a0ffe1', '#f0fff5', '#efc482', '#74dfed'];
    const count = this.reduceMotion ? 0 : event.type === 'win' ? 72 : event.type === 'match' ? 16 : 7;
    const particles = Array.from({ length: count }, (_, index) => {
      const angle = Math.random() * Math.PI * 2;
      const speed = 28 + Math.random() * (event.type === 'win' ? 185 : 115);
      return { vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 23, color: colors[index % colors.length] };
    });
    this.effects.push({ x, y, life, age: 0, particles, ...event });
  }

  drawEffects(dt) {
    const { ctx } = this;
    for (const e of this.effects) {
      e.age += dt;
      const alpha = Math.max(0, 1 - e.age / e.life);
      ctx.globalAlpha = alpha;
      for (const p of e.particles) {
        ctx.fillStyle = p.color;
        ctx.fillRect(e.x + p.vx * e.age, e.y + p.vy * e.age + 65 * e.age * e.age, 3, 3);
      }
      if (e.type === 'match' || e.type === 'miss') {
        const message = e.type === 'miss' ? 'TRY ANOTHER SLOT' : '+' + e.points + (e.combo > 1 ? '  /  ' + e.combo + '× COMBO' : '');
        const rise = this.reduceMotion ? 0 : e.age * 39;
        ctx.shadowColor = '#000';
        ctx.shadowBlur = 8;
        this.label(message, e.x, e.y - rise - 10, e.type === 'miss' ? '#ffab95' : '#c5ffeb', 'center', 12);
        ctx.shadowBlur = 0;
      }
      ctx.globalAlpha = 1;
    }
    this.effects = this.effects.filter(e => e.age < e.life);
  }

  draw(game, input, dt) {
    const { ctx, reel } = this;
    const palette = REELS[reel];
    if (!this.paused) this.filmClock += dt;
    let source = this.video;
    if (source.readyState < 2 || source.error || (source.paused && !this.paused)) {
      paintFilm(this.filmContext, this.filmClock, palette, reel);
      source = this.film;
    }
    const sw = source === this.video ? source.videoWidth : FILM_WIDTH;
    const sh = source === this.video ? source.videoHeight : FILM_HEIGHT;
    const w = Math.min(sw, sh * ASPECT);
    const h = w / ASPECT;
    this.filmBounds = { x: (sw - w) / 2, y: (sh - h) / 2, w, h };
    this.background(palette);
    if (game.phase === 'title') {
      this.drawPreview(source, palette);
      return;
    }
    const hit = this.effects.find(e => (e.type === 'miss' || e.type === 'win') && e.age < .26);
    ctx.save();
    if (hit && !this.reduceMotion) ctx.translate(Math.sin(hit.age * 100) * (1 - hit.age / .26) * 4, 0);
    this.drawBoard(source, game, palette, input);
    ctx.restore();
    this.drawEffects(dt);
  }
}
