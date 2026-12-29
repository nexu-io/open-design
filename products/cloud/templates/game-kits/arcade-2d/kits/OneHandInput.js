/**
 * OneHandInput — zero-dependency floating thumb joystick, swipe, and tap kit
 * for 9:16 portrait mini-games, playable ads, and desktop keyboard/mouse fallback.
 */

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export class OneHandInput {
  constructor(target, options = {}) {
    this.target = target;
    this.maxRadius = Number.isFinite(options.maxRadius) && options.maxRadius > 8 ? options.maxRadius : 56;
    this.deadZone = Number.isFinite(options.deadZone) && options.deadZone >= 0 ? options.deadZone : 8;
    this.tapMaxDist = Number.isFinite(options.tapMaxDist) ? options.tapMaxDist : 14;
    this.tapMaxMs = Number.isFinite(options.tapMaxMs) ? options.tapMaxMs : 280;
    this.swipeMinDist = Number.isFinite(options.swipeMinDist) ? options.swipeMinDist : 34;
    this.swipeMaxMs = Number.isFinite(options.swipeMaxMs) ? options.swipeMaxMs : 450;
    this.keyboard = options.keyboard !== false;
    this.onTap = typeof options.onTap === 'function' ? options.onTap : null;
    this.onSwipe = typeof options.onSwipe === 'function' ? options.onSwipe : null;
    this.onFirstInput = typeof options.onFirstInput === 'function' ? options.onFirstInput : null;

    this.paused = false;
    this.disposed = false;
    this.hasInput = false;
    this.pointerId = null;
    this.downTime = 0;
    this.originX = 0;
    this.originY = 0;
    this.knobX = 0;
    this.knobY = 0;
    this.dx = 0;
    this.dy = 0;
    this.keys = new Set();

    this._onPointerDown = (ev) => this._handleDown(ev);
    this._onPointerMove = (ev) => this._handleMove(ev);
    this._onPointerUp = (ev) => this._handleUp(ev, false);
    this._onPointerCancel = (ev) => this._handleUp(ev, true);
    this._onKeyDown = (ev) => this._handleKey(ev, true);
    this._onKeyUp = (ev) => this._handleKey(ev, false);

    target?.addEventListener?.('pointerdown', this._onPointerDown, { passive: true });
    globalThis.addEventListener?.('pointermove', this._onPointerMove, { passive: true });
    globalThis.addEventListener?.('pointerup', this._onPointerUp, { passive: true });
    globalThis.addEventListener?.('pointercancel', this._onPointerCancel, { passive: true });
    if (this.keyboard) {
      globalThis.addEventListener?.('keydown', this._onKeyDown);
      globalThis.addEventListener?.('keyup', this._onKeyUp);
    }
  }

  _markFirstInput(source) {
    if (this.hasInput) return;
    this.hasInput = true;
    this.onFirstInput?.(source);
  }

  _coords(ev) {
    const rect = this.target?.getBoundingClientRect?.();
    if (!rect) return { x: ev.clientX ?? 0, y: ev.clientY ?? 0 };
    return { x: (ev.clientX ?? 0) - rect.left, y: (ev.clientY ?? 0) - rect.top };
  }

  _handleDown(ev) {
    if (this.paused || this.disposed) return;
    if (this.pointerId !== null) return;
    if (ev.button !== undefined && ev.button !== 0) return;
    const { x, y } = this._coords(ev);
    this.pointerId = ev.pointerId ?? 1;
    this.downTime = globalThis.performance?.now?.() ?? Date.now();
    this.originX = x;
    this.originY = y;
    this.knobX = x;
    this.knobY = y;
    this.dx = 0;
    this.dy = 0;
    this._markFirstInput('pointer');
  }

  _handleMove(ev) {
    if (this.paused || this.disposed || this.pointerId === null) return;
    if ((ev.pointerId ?? 1) !== this.pointerId) return;
    const { x, y } = this._coords(ev);
    const rawX = x - this.originX;
    const rawY = y - this.originY;
    const dist = Math.hypot(rawX, rawY);
    const clamped = Math.min(dist, this.maxRadius);
    const scale = dist > 0 ? clamped / dist : 0;
    this.dx = rawX;
    this.dy = rawY;
    this.knobX = this.originX + rawX * scale;
    this.knobY = this.originY + rawY * scale;
  }

  _handleUp(ev, canceled) {
    if (this.pointerId === null) return;
    if (ev && (ev.pointerId ?? 1) !== this.pointerId) return;
    const elapsed = (globalThis.performance?.now?.() ?? Date.now()) - this.downTime;
    const dist = Math.hypot(this.dx, this.dy);
    const tapX = this.originX;
    const tapY = this.originY;
    const dx = this.dx;
    const dy = this.dy;

    this.pointerId = null;
    this.dx = 0;
    this.dy = 0;
    this.knobX = this.originX;
    this.knobY = this.originY;

    if (canceled || this.paused || this.disposed) return;
    if (dist <= this.tapMaxDist && elapsed <= this.tapMaxMs) {
      this.onTap?.({ x: tapX, y: tapY, elapsed });
      return;
    }
    if (dist >= this.swipeMinDist && elapsed <= this.swipeMaxMs) {
      const dir = Math.abs(dx) >= Math.abs(dy)
        ? (dx >= 0 ? 'right' : 'left')
        : (dy >= 0 ? 'down' : 'up');
      this.onSwipe?.({ dir, dx, dy, dist, elapsed });
    }
  }

  _handleKey(ev, down) {
    if (this.disposed) return;
    const key = String(ev.key || '').toLowerCase();
    if (!['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) return;
    if (down) {
      if (this.paused) return;
      this.keys.add(key);
      this._markFirstInput('keyboard');
      if (key === ' ') this.onTap?.({ x: this.originX, y: this.originY, elapsed: 0, keyboard: true });
    } else {
      this.keys.delete(key);
    }
  }

  /** Normalized movement vector combining active floating thumb stick and keyboard fallback. */
  getVector() {
    if (this.paused || this.disposed) {
      return { x: 0, y: 0, magnitude: 0, angle: 0, active: false };
    }
    let vx = 0;
    let vy = 0;
    let active = false;
    if (this.pointerId !== null) {
      const dist = Math.hypot(this.dx, this.dy);
      if (dist > this.deadZone) {
        const norm = clamp((dist - this.deadZone) / Math.max(1, this.maxRadius - this.deadZone), 0, 1);
        vx = (this.dx / dist) * norm;
        vy = (this.dy / dist) * norm;
        active = true;
      }
    }
    if (!active && this.keyboard && this.keys.size > 0) {
      const kx = (this.keys.has('d') || this.keys.has('arrowright') ? 1 : 0)
        - (this.keys.has('a') || this.keys.has('arrowleft') ? 1 : 0);
      const ky = (this.keys.has('s') || this.keys.has('arrowdown') ? 1 : 0)
        - (this.keys.has('w') || this.keys.has('arrowup') ? 1 : 0);
      if (kx !== 0 || ky !== 0) {
        const len = Math.hypot(kx, ky);
        vx = kx / len;
        vy = ky / len;
        active = true;
      }
    }
    const magnitude = clamp(Math.hypot(vx, vy), 0, 1);
    return { x: vx, y: vy, magnitude, angle: active ? Math.atan2(vy, vx) : 0, active };
  }

  /** Optional subtle canvas overlay for the active floating thumb joystick. */
  draw(ctx, style = {}) {
    if (!ctx || this.pointerId === null || this.paused) return;
    ctx.save();
    ctx.beginPath();
    ctx.arc(this.originX, this.originY, this.maxRadius, 0, Math.PI * 2);
    ctx.fillStyle = style.baseFill ?? 'rgba(255,255,255,0.12)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = style.baseStroke ?? 'rgba(255,255,255,0.38)';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(this.knobX, this.knobY, style.knobRadius ?? Math.round(this.maxRadius * 0.42), 0, Math.PI * 2);
    ctx.fillStyle = style.knobFill ?? 'rgba(255,255,255,0.72)';
    ctx.fill();
    ctx.restore();
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) {
      this.pointerId = null;
      this.dx = 0;
      this.dy = 0;
      this.keys.clear();
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.setPaused(true);
    this.target?.removeEventListener?.('pointerdown', this._onPointerDown);
    globalThis.removeEventListener?.('pointermove', this._onPointerMove);
    globalThis.removeEventListener?.('pointerup', this._onPointerUp);
    globalThis.removeEventListener?.('pointercancel', this._onPointerCancel);
    if (this.keyboard) {
      globalThis.removeEventListener?.('keydown', this._onKeyDown);
      globalThis.removeEventListener?.('keyup', this._onKeyUp);
    }
  }
}
