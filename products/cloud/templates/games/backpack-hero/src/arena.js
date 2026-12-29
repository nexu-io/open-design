import { CLASSES, ENEMIES, PALETTE, RULES, UI, WAVES } from './config.js';
import { enemyMaxHp } from './game.js';
import { clamp, TAU } from './paint.js';

const { arena } = UI;
const { cream, gold, dim, green, red } = PALETTE;
const { floor, heroX } = arena;
const enemyX = age => arena.enemyX + 26 * (1 - clamp(age * 1.9)) ** 2;
const newest = (effects, kind) => effects.findLast(effect => effect.kind === kind);
const progress = effect => effect ? clamp(effect.age / effect.life) : 1;
const pulse = effect => Math.sin(progress(effect) * Math.PI);
const recoil = effect => effect && effect.age < .24 ? Math.sin(clamp(effect.age / .24) * Math.PI) : 0;
const torches = [[.061, .41], [.198, .42], [.375, .418]];
const projectileColors = { fire: '#ff6527', frost: '#70dcff', arrow: '#ffdf9c' };

export function createArena(paint, art) {
  const { ctx, box, path, oval, gradient, glow, text, star } = paint;

  function backdrop(clock) {
    const { x, y, width, height } = arena;
    const sceneHeight = 216;
    const image = art.background;
    box(x, y, width, height, 0, gradient(y, height, '#29392b', '#342318'));
    if (image.naturalWidth) ctx.drawImage(image, x, y, width, sceneHeight);
    for (const [u, v] of torches) {
      const flicker = .25 + .09 * Math.sin(clock * 10 + u * 19) + .05 * Math.sin(clock * 23);
      glow(x + u * width, y + v * sceneHeight, 27, '#ffab40', flicker);
    }
    box(x, y, width, sceneHeight, 0, gradient(y, sceneHeight, '#160f0b65', '#291c1330'));
    for (let i = 0; i < 27; i++) {
      const px = x + (i * 59 + clock * (2 + i % 4)) % width;
      const py = y + 25 + ((i * 42 - clock * (i % 3 + 3)) % 166 + 166) % 166;
      const opacity = .18 + .28 * (1 + Math.sin(clock * 2 + i)) / 2;
      ctx.globalAlpha = opacity;
      oval(px, py, i % 4 ? .8 : 1.5, i % 4 ? .8 : 1.5, '#ffe69f');
    }
    ctx.globalAlpha = 1;
    box(x, 258, width, 57, 0, gradient(258, 57, '#251b12d0', '#211810'));
  }

  function actor(key, x, height, clock, { movement = 0, hit, attack, alpha = 1, tint = '', offset = 0 } = {}) {
    const breath = Math.sin(clock * 3.5 + offset);
    ctx.save();
    ctx.globalAlpha = alpha;
    oval(x, floor + 3, Math.min(height * .45, 65), 8, '#13130db0');
    ctx.translate(x + movement, floor + breath * 1.45);
    ctx.rotate(attack * .08 || 0);
    ctx.scale(1 + breath * .012, 1 - breath * .017);
    if (hit && hit.age < .11) ctx.filter = `brightness(1.65) saturate(.75) ${tint}`.trim();
    else if (tint) ctx.filter = tint;
    art.sprite(ctx, key, 0, 0, height, 1, true);
    ctx.restore();
  }

  function barrier(clock, guard, effects) {
    const shield = newest(effects, 'guard');
    if (!guard && !shield) return;
    const shimmer = Math.sin(clock * 3.5);
    const strength = guard ? .55 + shimmer * .12 : (1 - progress(shield)) * .6;
    ctx.save();
    ctx.globalAlpha = strength;
    const cx = heroX + 10;
    const cy = floor - 42;
    const bubble = ctx.createRadialGradient(cx, cy, 26, cx, cy, 60);
    bubble.addColorStop(0, '#7adfff00');
    bubble.addColorStop(.76, '#7adfff16');
    bubble.addColorStop(1, '#83edff86');
    oval(cx, cy, 46, 56, bubble);
    ctx.beginPath();
    ctx.ellipse(cx, cy, 46, 56, 0, -1.4, 1.65);
    ctx.strokeStyle = '#a8ebff'; ctx.lineWidth = 1.7; ctx.stroke();
    star(cx + Math.cos(clock * 2.1) * 42, cy + Math.sin(clock * 2.1) * 52, 5, '#d9faff');
    ctx.restore();
  }

  function flight(shot, targetX) {
    const t = clamp(1 - shot.remaining / shot.duration);
    const start = shot.fromEnemy ? targetX - 23 : heroX + 28;
    const end = shot.fromEnemy ? heroX + 10 : targetX - 12;
    const direction = Math.sign(end - start);
    const x = start + (end - start) * t;
    const y = floor - 43 - Math.sin(t * Math.PI) * 29;
    const color = projectileColors[shot.action];
    const tail = ctx.createLinearGradient(x - direction * 46, y, x, y);
    tail.addColorStop(0, 'transparent'); tail.addColorStop(1, color);
    path([[x - direction * 46, y + 4], [x - direction * 15, y + 1], [x, y]], tail, shot.action === 'arrow' ? 2 : 6);
    if (shot.action === 'arrow') {
      path([[x - direction * 18, y], [x, y]], '#ab6f40', 2);
      path([[x + direction * 7, y], [x - direction * 2, y - 3.5], [x - direction * 2, y + 3.5]], null, 0, cream);
      return;
    }
    glow(x, y, 19, color, .75);
    oval(x, y, 5, 5, '#fff3c9');
    for (let i = 1; i <= 6; i++) star(x - direction * i * 6, y + Math.sin(t * 29 + i) * i, 3 - i * .33, color);
  }

  function combatEffect(effect) {
    const { kind, age, amount, blocked, crit, boss, enemyAge, action } = effect;
    if (!['enemyHit', 'heroHit', 'healed', 'enemyDown'].includes(kind)) return;
    const atEnemy = kind === 'enemyHit' || kind === 'enemyDown';
    const x = atEnemy ? enemyX(enemyAge) : heroX;
    const t = progress(effect);
    const color = kind === 'healed' ? green : kind === 'heroHit' ? red : projectileColors[action] ?? gold;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (1 - t) * 1.6);
    if (kind !== 'healed') {
      const count = boss ? 24 : kind === 'enemyDown' ? 14 : crit ? 11 : 5;
      if (boss || crit) glow(x, floor - 48, 52 * t + 12, gold, .45 * (1 - t));
      for (let i = 0; i < count; i++) {
        const angle = i * 2.4;
        const radius = age * (32 + i % 7 * 13);
        star(x + Math.cos(angle) * radius, floor - 41 + Math.sin(angle) * radius + age ** 2 * 29,
          (boss ? 5 : 3) * (1 - t), i % 2 ? color : cream, angle);
      }
    }
    if (amount || blocked) {
      const label = crit ? `CRIT ${amount}!` : !amount ? 'BLOCK' : kind === 'healed' ? `+${amount}` : `−${amount}`;
      const drift = ((effect.sequence % 5) - 2) * 6;
      text(label, x + drift, floor - 69 - age * 49 + (effect.sequence % 3) * 13,
        crit ? 22 : 16, crit ? '#ffe08b' : color, 900, 'center', false, true);
    }
    ctx.restore();
  }

  function meter(label, value, max, x, width, shade, extra = '') {
    const stat = `${value}/${max}${extra}`;
    text(stat, x + width, 276, 9, cream, 800, 'right');
    const statWidth = ctx.measureText(stat).width;
    ctx.font = '850 9px system-ui, sans-serif';
    const labelSize = Math.min(9, 9 * (width - statWidth - 6) / ctx.measureText(label).width);
    text(label, x, 276, labelSize, dim, 850);
    box(x, 285, width, 7, 3, '#120f0e', '#836041');
    if (value) box(x + 1, 286, (width - 2) * value / max, 5, 2, shade);
  }

  return function drawArena(game, effects, clock) {
    const { x, y, width, height } = arena;
    ctx.save();
    box(x, y, width, height, 12);
    ctx.clip();
    backdrop(clock);
    const enemies = WAVES[game.wave - 1];
    const enemy = game.enemy;
    const scouting = game.phase === 'pack';
    const type = enemy?.type ?? enemies[0];
    const spec = ENEMIES[type];
    const attack = newest(effects, 'slash');
    const heroAttack = effects.findLast(effect => ['slash', 'arrow', 'frost'].includes(effect.kind));
    const heroHit = newest(effects, 'heroHit');
    const enemyHit = newest(effects, 'enemyHit');
    const enemyAttack = newest(effects, 'enemyAttack');
    const fallen = newest(effects, 'enemyDown');
    const targetX = enemy ? enemyX(enemy.age) : arena.enemyX;
    actor(game.classId, heroX, 111, clock, {
      movement: (heroAttack?.kind === 'slash' ? 37 : 7) * pulse(heroAttack) - 11 * recoil(heroHit),
      attack: pulse(heroAttack), hit: heroHit,
    });
    if (enemy || scouting) {
      actor(spec.art ?? type, targetX, spec.height, clock, {
        movement: -(enemyAttack?.action === 'melee' ? 45 : 8) * pulse(enemyAttack) + 13 * recoil(enemyHit),
        attack: -pulse(enemyAttack), hit: enemyHit, offset: 2.5,
        tint: enemy?.chill ? `${spec.tint ?? ''} drop-shadow(0 0 4px #78e3ff)`.trim() : spec.tint,
      });
    } else if (fallen) {
      const defeated = ENEMIES[fallen.type];
      actor(defeated.art ?? fallen.type, enemyX(fallen.enemyAge) + progress(fallen) * 18, defeated.height, clock,
        { alpha: (1 - progress(fallen)) ** 2, tint: defeated.tint, offset: 2.5 });
    }
    barrier(clock, game.guard, effects);
    if (attack && (enemy || fallen)) {
      ctx.save();
      ctx.translate(targetX - 23, floor - 45);
      ctx.rotate(-.44);
      ctx.globalAlpha = 1 - progress(attack);
      ctx.beginPath();
      ctx.ellipse(0, 0, 18 + attack.tier * 4, 41, 0, -1.56, 1.48);
      ctx.strokeStyle = '#f9ab4b'; ctx.lineWidth = 5; ctx.stroke();
      ctx.strokeStyle = cream; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.restore();
    }
    for (const shot of game.shots) flight(shot, targetX);
    for (const effect of effects) combatEffect(effect);

    box(x + 10, y + 10, 99, 22, 5, '#261a12df', '#91704a');
    text(`WAVE ${String(game.wave).padStart(2, '0')} / ${WAVES.length}`, x + 59.5, y + 21, 10, cream, 900, 'center');
    if (game.wave % 5 === 0) {
      box(x + width - 92, y + 10, 82, 22, 5, '#5e2c23', '#d1814d');
      text('DRAGON RAID', x + width - 51, y + 21, 8, gold, 900, 'center');
    }
    meter(CLASSES[game.classId].name.toUpperCase(), game.hp, RULES.maxHp, 25, 139,
      gradient(286, 5, '#b8e699', '#58834f'), game.guard ? ` +${game.guard}` : '');
    if (enemy || scouting) {
      const max = enemy?.maxHp ?? enemyMaxHp(type, game.wave, game.difficulty);
      meter(spec.name.toUpperCase(), enemy?.hp ?? max, max, 222, 143, gradient(286, 5, '#ffad80', '#b14d39'));
    }
    enemies.forEach((_, i) => {
      const cx = 195 + (i - (enemies.length - 1) / 2) * 12;
      const color = i === game.enemyIndex ? gold : i < game.enemyIndex ? green : '#765438';
      path([[cx, 298], [cx + 3, 301], [cx, 304], [cx - 3, 301]], null, 0, color);
    });
    ctx.restore();
    box(x, y, width, height, 12, null, '#a2784f', 1.4);
  };
}
