'use strict';

function createRenderer(canvas, config = CONFIG) {
  const ctx = canvas.getContext('2d');
  const image = new Image();
  image.src = './assets/bg.jpg';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let frame, particles = [], popup = null, shake = 0, time = 0;

  function ramp(x0, y0, x1, y1, ...colors) {
    const fill = ctx.createLinearGradient(x0, y0, x1, y1);
    colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
    return fill;
  }

  function round(x, y, w, h, radius, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function polygon(points, fill, stroke) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function label(value, x, y, size, color = '#faf3dc', weight = 750, align = 'center', tracking = 0) {
    ctx.fillStyle = color;
    ctx.font = weight + ' ' + size + 'px system-ui';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.letterSpacing = tracking + 'px';
    ctx.fillText(value, x, y);
    ctx.letterSpacing = '0px';
  }

  function sparkle(x, y, radius, color) {
    polygon([[x, y-radius], [x+radius*.22, y-radius*.22], [x+radius, y], [x+radius*.22, y+radius*.22],
      [x, y+radius], [x-radius*.22, y+radius*.22], [x-radius, y], [x-radius*.22, y-radius*.22]], color);
  }

  const silhouettes = {
    kite: [[0,-77], [62,-31], [48,30], [0,73], [-48,30], [-62,-31]],
    cushion: [[-38,-67], [38,-67], [66,-34], [66,34], [38,67], [-38,67], [-66,34], [-66,-34]],
    hex: [[-37,-64], [37,-64], [73,0], [37,64], [-37,64], [-73,0]]
  };

  function gem(x, y, scale, jewel) {
    const [light, shine, main, shade] = config.palettes[jewel.color];
    const outline = silhouettes[jewel.cut];
    const inset = outline.map(([a, b]) => [a * .63, b * .63]);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.shadowColor = '#071d2bba';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    polygon(outline, shade);
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    outline.forEach((point, index) => {
      const next = (index + 1) % outline.length;
      polygon([point, outline[next], inset[next], inset[index]], [light, shine, main, shade, main, shine, light, main][index]);
    });
    polygon(inset, ramp(-50,-52,48,61, shine, main, shade), '#fff7ec55');
    polygon(outline, null, light);
    ctx.globalAlpha = .32;
    polygon([[-35,-21], [14,-43], [37,-22], [-25,19]], light);
    ctx.globalAlpha = 1;
    sparkle(-37, -37, 11, '#ffffffd9');
    sparkle(39, 12, 5, '#ffffffaa');
    ctx.restore();
  }

  function medallion(x, y, stamp) {
    round(x - 15, y - 15, 30, 30, 15, ramp(x,y-15,x,y+15,'#fff3bb','#c28a4f'), '#fff5ca');
    round(x - 11, y - 11, 22, 22, 11, '#723f4360', '#69453375');
    if (stamp === 'star') sparkle(x, y, 8, '#ffefba');
    if (stamp === 'ring') round(x - 5, y - 5, 10, 10, 5, null, '#fff5cb');
    if (stamp === 'bar') round(x - 7, y - 2, 14, 4, 2, '#fff5cb');
  }

  function ticket(x, y, scale, angle, jewel, title, number, accent = '#b7f5da') {
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.scale(scale,scale);
    ctx.shadowColor = '#031d2dac';
    ctx.shadowBlur = 25;
    ctx.shadowOffsetY = 15;
    round(-114,-143,228,296,26,'#0e303a');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    round(-114,-149,228,296,25,ramp(-100,-149,85,148,'#46747a','#224e58','#0a2a36'),'#bbf3e5bd');
    round(-104,-139,208,276,19,null,'#bdfcef40');
    round(-90,-83,180,167,21,ramp(0,-83,0,84,'#0b303cd9','#366b7099'),'#d0fff03b');
    label(title, -84,-112,12,accent,850,'left',1.6);
    label(number, 83,-112,12,'#d8efe0',750,'right',.9);
    gem(0,0,.89,jewel);
    ctx.strokeStyle = '#b4f3e15c';
    ctx.beginPath(); ctx.moveTo(-83,98); ctx.lineTo(83,98); ctx.stroke();
    for (let i = 0; i < jewel.rivets; i += 1) {
      const cx = -75 + i * 16;
      round(cx-5,115,10,10,5,ramp(cx,115,cx,125,'#fff9d6','#b4825f'),'#fff3ba77');
    }
    medallion(65,116,jewel.stamp);
    ctx.restore();
  }

  function background(w, h, stage) {
    ctx.fillStyle = ramp(0,0,w,h,'#245b67','#4a9296','#113749');
    ctx.fillRect(0,0,w,h);
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
      ctx.drawImage(image, (w-width)/2, (h-height)*.88, width, height);
    }
    const night = stage >= 7;
    ctx.fillStyle = ramp(0,0,w,h,night ? '#101b46bd' : '#194b54b8','#175a64a0',night ? '#191d41e8' : '#072c37e8');
    ctx.fillRect(0,0,w,h);
    const glow = ctx.createRadialGradient(w*.71,h*.49,0,w*.71,h*.49,w*.7);
    glow.addColorStop(0, night ? '#c08bfb56' : '#b7f4bd72');
    glow.addColorStop(1, '#001c2d69');
    ctx.fillStyle = glow;
    ctx.fillRect(0,0,w,h);
    for (let i = 0; i < 23; i += 1) {
      const x = w * ((i*43 % 101)/101);
      const y = h * ((i*67 % 103)/103) + Math.sin(time*.75+i)*9;
      ctx.globalAlpha = .16 + (1 + Math.sin(time*.9+i)) * .15;
      sparkle(x,y,2+i%5,'#e8ffe0');
    }
    ctx.globalAlpha = 1;
  }

  function dial(x, y, radius) {
    ctx.save();
    ctx.translate(x,y);
    ctx.strokeStyle = '#ddfff141';
    [radius*.81,radius,radius+12].forEach(r => {
      ctx.beginPath(); ctx.arc(0,0,r,0,Math.PI*2); ctx.stroke();
    });
    ctx.rotate(time * .09);
    ctx.strokeStyle = '#f1ffdb58';
    for (let i = 0; i < 48; i += 1) {
      ctx.rotate(Math.PI/24);
      ctx.beginPath(); ctx.moveTo(0,-radius+1); ctx.lineTo(0,-radius+(i%4 ? 6 : 15)); ctx.stroke();
    }
    ctx.restore();
  }

  function titleArt(w, h, small) {
    const x = w * (small ? .52 : .744), y = h * (small ? .695 : .49);
    const scale = small ? Math.min(.8, h / 1020) : 1;
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(scale,scale);
    dial(4,8,219);
    const bob = Math.sin(time*1.6)*7;
    ticket(-101,11-bob,1.01,-.22,{color:'coral',cut:'cushion',stamp:'bar',rivets:3},'SUSPECT','02','#ffbdab');
    ticket(77,bob,1.13,.14,{color:'lagoon',cut:'kite',stamp:'star',rivets:2},'VERIFIED','01');
    sparkle(161,-171,22,'#fff1b1');
    sparkle(-186,94,12,'#cffde4');
    sparkle(180,144,13,'#fff1b1');
    label('THE LAGOON COLLECTION', 0,224,12,'#e8f9e7',800,'center',3.2);
    ctx.restore();
  }

  function playLayout(w,h,small) {
    if (small) return { x: w*.60, y: h*.51, sampleX: w*.23, sampleY: h*.505,
      headingY: h*.185, traitsY: h*.248, timerX: w*.11, timerY: h*.752,
      timerW: w*.78, noticeY: h*.69, scale: Math.min(.84, h/890), sampleScale: Math.min(.46,h/1700) };
    return { x: w*.51, y: h*.49, sampleX: w*.225, sampleY: h*.48,
      headingY: h*.139, traitsY: h*.195, timerX: w*.695, timerY: h*.405,
      timerW: w*.20, noticeY: h*.749, scale: .98, sampleScale: .72 };
  }

  function gameplay(game, w, h, small) {
    const { x,y,sampleX,sampleY,headingY,traitsY,timerX,timerY,timerW,noticeY,scale,sampleScale } = frame;
    const stage = game.stage(), state = game.view;
    label(stage.name.toUpperCase(), w/2,headingY,small ? 23 : 29,'#fff3d0',900,'center',2);
    const width = small ? 72 : 99;
    stage.watched.forEach((field,index) => {
      const cx = w/2 + (index-(stage.watched.length-1)/2)*(width+7);
      round(cx-width/2,traitsY-12,width,24,7,'#103643c9','#c2f4dd55');
      label(config.traits[field][0],cx,traitsY,10,'#d9fff1',850,'center',1.2);
    });
    dial(x,y,small ? 122 : 173);
    label('MATCH THE REFERENCE',sampleX,sampleY-171*sampleScale,small ? 8 : 11,'#e1f7e9',850,'center',small ? .6 : 1.5);
    if (stage.watched.includes('color')) {
      label(stage.reference.color.toUpperCase(),sampleX,sampleY+167*sampleScale,10,'#f2ffe8',850,'center',1.3);
    }
    ticket(sampleX,sampleY,sampleScale,0,stage.reference,'REFERENCE','A');
    const bob = Math.sin(time*2.4)*3;
    ctx.save();
    if (shake > 0) ctx.translate(Math.sin(shake*140)*shake*22, 0);
    const number = String(state.caseIndex+1).padStart(2,'0');
    ticket(x,y+bob,scale,0,game.current().jewel,'INSPECT',number,'#ffdf9c');
    if (stage.watched.includes('color')) {
      label(game.current().jewel.color.toUpperCase(),x,y+164*scale,11,'#f2ffe8',850,'center',1.5);
    }
    ctx.restore();
    const ratio = state.time / stage.seconds;
    const clockColor = ratio < .27 ? '#ffac95' : '#b5f8dd';
    if (!small) round(timerX-20,timerY-40,timerW+40,148,19,'#123b45b8','#c3ffe046');
    label('TIME LEFT',timerX,timerY-17,10,'#d7f7ee',850,'left',1.4);
    label(state.time.toFixed(1) + 's',timerX+timerW,timerY-17,14,clockColor,850,'right');
    round(timerX,timerY,timerW,7,4,'#082e3bca');
    if (ratio > 0) round(timerX,timerY,timerW*ratio,7,4,clockColor);
    const rowGap = small ? Math.min(35,h*.035) : 35;
    label('CHECKS',timerX,timerY+rowGap,10,'#daf5e9',850,'left',1.4);
    label((state.caseIndex+1)+' / '+stage.cases.length,timerX+timerW,timerY+rowGap,13,'#fcf3d8',850,'right');
    label('LIVES',timerX,timerY+rowGap*2,10,'#daf5e9',850,'left',1.4);
    for (let i = 0; i < stage.lives; i += 1) {
      sparkle(timerX+timerW-(stage.lives-1-i)*18-6,timerY+rowGap*2,7,i<state.lives ? '#ffda88' : '#8aa8ab8c');
    }
    if (state.feedback) {
      const feedback = state.feedback;
      const verdict = feedback.timedOut ? 'TIME’S UP' : feedback.correct ? 'GOOD EYE' : 'MISREAD';
      const color = feedback.correct ? '#baffda' : '#ffc0ac';
      if (!feedback.correct || !popup) {
        round(x-78,noticeY-17,156,29,9,'#0a303ce8','#ffffff37');
        label(verdict,x,noticeY-2,13,color,900,'center',1.1);
      }
      label(feedback.reason,x,noticeY+24,12,'#fff5d9',760);
    }
  }

  function burst(feedback, combo) {
    if (!frame) return;
    const color = feedback.correct ? '#b8ffd3' : '#ffa991';
    shake = !feedback.correct && !motion.matches ? .34 : 0;
    if (!motion.matches) for (let i=0; i<26; i+=1) {
      const angle = Math.random()*Math.PI*2, speed = 55+Math.random()*235;
      particles.push({x:frame.x,y:frame.y,vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,
        life:.34+Math.random()*.47,color:i%3 ? color : '#ffe3a3',size:2+Math.random()*5});
    }
    popup = feedback.correct ? {x:frame.x,y:frame.noticeY,life:.65,color,
      text:'+'+feedback.points+(combo > 1 ? '  ·  '+combo+' STREAK' : '')} : null;
  }

  function effects(dt) {
    particles = particles.filter(particle => particle.life > 0);
    for (const p of particles) {
      p.life -= dt; p.x += p.vx*dt; p.y += p.vy*dt; p.vy += dt*260;
      ctx.globalAlpha = Math.max(0,Math.min(1,p.life*3));
      sparkle(p.x,p.y,p.size,p.color);
    }
    if (popup) {
      popup.life -= dt;
      if (!motion.matches) popup.y -= 24*dt;
      ctx.globalAlpha = Math.max(0,Math.min(1,popup.life*5));
      round(popup.x-79,popup.y-14,158,28,9,'#0e423fe8','#ccffe777');
      label(popup.text,popup.x,popup.y,13,popup.color,900,'center',.6);
      if (popup.life <= 0) popup = null;
    }
    ctx.globalAlpha = 1;
  }

  function draw(game, dt) {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth = Math.round(width*pixelRatio), pixelHeight = Math.round(height*pixelRatio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth; canvas.height = pixelHeight;
    }
    const small = height > width;
    const w = small ? 420 : 1280, h = height/width*w;
    ctx.setTransform(pixelWidth/w,0,0,pixelHeight/h,0,0);
    time += motion.matches ? 0 : dt;
    shake = Math.max(0,shake-dt);
    background(w,h,game.view.level);
    if (game.view.phase === 'title') titleArt(w,h,small);
    else {
      frame = playLayout(w,h,small);
      gameplay(game,w,h,small);
      effects(game.view.phase === 'playing' ? dt : 0);
    }
  }

  return { draw, burst, clear() { particles = []; popup = null; shake = 0; } };
}
