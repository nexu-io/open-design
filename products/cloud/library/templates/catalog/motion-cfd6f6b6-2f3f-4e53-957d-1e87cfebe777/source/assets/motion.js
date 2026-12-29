/* Time is in source-frame coordinates after the original 77 ms video offset.
   Words are live SVG text; glyph grouping supports replacement strings. */
(() => {
 const FPS=24000/1001,DURATION=364/FPS,NS='http://www.w3.org/2000/svg';
 const $=id=>document.getElementById(id), clamp=x=>Math.max(0,Math.min(1,x)), mix=(a,b,t)=>a+(b-a)*t;
 const ramp=(f,a,b)=>clamp((f-a)/(b-a)), smooth=x=>x*x*(3-2*x);
 const key=(f,ks)=>{if(f<=ks[0][0])return ks[0][1];for(let i=1;i<ks.length;i++)if(f<=ks[i][0])return mix(ks[i-1][1],ks[i][1],(f-ks[i-1][0])/(ks[i][0]-ks[i-1][0]));return ks.at(-1)[1]};
 const words={}, colors={dark:'var(--dark)',lime:'var(--lime)',magenta:'var(--magenta)'};
 function initializeWords(){
  const vars=window.__hyperframes?.getVariables?.()||{};
  for(const el of document.querySelectorAll('.word')){
   const original=el.querySelector('.copy'),fit=el.querySelector('.fit');
   if(el.dataset.variable&&vars[el.dataset.variable]!==undefined)original.textContent=String(vars[el.dataset.variable]);
   const txt=original.textContent,w=+el.dataset.w,h=+el.dataset.h,chars=[];
   const ctx=document.createElement('canvas').getContext('2d');ctx.font=(el.dataset.family==='Body'?'700':'400')+' 100px '+el.dataset.family;const metric=ctx.measureText(txt);
   const bb={x:-metric.actualBoundingBoxLeft,y:100-metric.actualBoundingBoxAscent,width:metric.actualBoundingBoxLeft+metric.actualBoundingBoxRight,height:metric.actualBoundingBoxAscent+metric.actualBoundingBoxDescent};
   const positions=[...txt].map((c,i)=>original.getSubStringLength(0,i));
   for(let i=0;i<txt.length;i++){
    const g=document.createElementNS(NS,'g'),text=document.createElementNS(NS,'text');
    text.setAttribute('font-family',el.dataset.family);text.setAttribute('font-size','100');text.setAttribute('x',positions[i]);text.setAttribute('y','100');text.textContent=txt[i];
    text.setAttribute('data-layout-allow-overlap','true');g.appendChild(text);fit.appendChild(g);
    const b=text.getBBox();chars.push({g,cx:b.x+b.width/2,cy:b.y+b.height/2,index:i});
   }
   original.remove();fit.setAttribute('transform',`scale(${w/bb.width} ${h/bb.height}) translate(${-bb.x} ${-bb.y})`);
   words[el.id]={el,w,h,chars,color:el.dataset.color,x:+el.dataset.x,y:+el.dataset.y};
  }
 }
 function show(id,dx=0,dy=0,sx=1,sy=sx,opacity=1){const q=words[id];q.el.style.opacity=opacity;q.el.style.transform=`translate(${dx}px,${dy}px) scale(${sx},${sy})`;return q;}
 function centerScale(id,s,dy=0){const q=words[id];return show(id,q.w*(1-s)/2,q.h*(1-s)/2+dy,s,s)}
 function color(id,c){words[id].el.style.fill=colors[c]||c;}
 function glyph(id,i,sx=1,dy=0,dx=0,sy=1){const q=words[id].chars[i];q.g.setAttribute('transform',`translate(${q.cx+dx} ${q.cy+dy}) scale(${sx} ${sy}) translate(${-q.cx} ${-q.cy})`);q.g.style.opacity=sx<.003?'0':'1'}
 function reveal(id,f,a,b,reverse=false,travel=0){const q=words[id];q.chars.forEach((c,i)=>{let k=reverse?q.chars.length-1-i:i;let v=ramp(f,a+k*(b-a)*.65/Math.max(1,q.chars.length-1),a+k*(b-a)*.65/Math.max(1,q.chars.length-1)+(b-a)*.35);glyph(id,i,smooth(v),travel*(1-v))})}
 function disappear(id,f,a,b,reverse=false,travel=0){const q=words[id];q.chars.forEach((c,i)=>{let k=reverse?q.chars.length-1-i:i;let v=ramp(f,a+k*(b-a)*.65/Math.max(1,q.chars.length-1),a+k*(b-a)*.65/Math.max(1,q.chars.length-1)+(b-a)*.35);glyph(id,i,1-smooth(v),travel*v)})}
 // Four-corner projective mapping preserves editable glyphs while moving their plane.
 function project(id,quad){
  const q=words[id],src=[[0,0],[q.w,0],[q.w,q.h],[0,q.h]],A=[],B=[];
  src.forEach(([x,y],i)=>{const [u,v]=quad[i];A.push([x,y,1,0,0,0,-u*x,-u*y]);B.push(u);A.push([0,0,0,x,y,1,-v*x,-v*y]);B.push(v)});
  for(let i=0;i<8;i++){let r=i;for(let j=i+1;j<8;j++)if(Math.abs(A[j][i])>Math.abs(A[r][i]))r=j;[A[i],A[r]]=[A[r],A[i]];[B[i],B[r]]=[B[r],B[i]];let d=A[i][i];for(let j=i;j<8;j++)A[i][j]/=d;B[i]/=d;for(let j=0;j<8;j++)if(j!==i){let m=A[j][i];for(let k=i;k<8;k++)A[j][k]-=m*A[i][k];B[j]-=m*B[i]}}
  const [a,b,c,d,e,f,g,h]=B;q.el.style.transform=`matrix3d(${a},${d},0,${g},${b},${e},0,${h},0,0,1,0,${c},${f},0,1)`;
 }
 function diamond(id,r){$(id).style.transform=`rotate(45deg) scale(${r/678.82250994})`;}
 function diamondClip(id,r){$(id).style.clipPath=`polygon(480px ${270-r}px,${480+r}px 270px,480px ${270+r}px,${480-r}px 270px)`;}
 function initializeTiles(){
  const group=$('tiles');
  function rect(x,y,size,fill){const r=document.createElementNS(NS,'rect');for(const [k,v] of Object.entries({x,y,width:size,height:size,fill}))r.setAttribute(k,v);group.appendChild(r)}
  // Large alternating quadrants and two separate dark tiles remain visible during rotation.
  [[-3000,-3000,'var(--teal)'],[0,0,'var(--teal)'],[0,-3000,'#0e7268'],[-3000,0,'#0e7268']].forEach(v=>rect(v[0],v[1],3000,v[2]));
  rect(0,-320,320,'var(--dark)');rect(-320,0,320,'var(--dark)');
  for(let level=0;level<4;level++){let size=45/Math.pow(3,level);rect(-size,-size,size*2,level%2?'#0e7268':'var(--teal)');}
 }

 function renderAt(t){
  const f=(t-.077)*FPS;
  $('background').style.background=f<4?'var(--dark)':f<108?'var(--teal)':f<110?'var(--dark)':f<334?'var(--purple)':'var(--dark)';
  for(const q of Object.values(words)){q.el.style.opacity='0';q.el.style.fill=colors[q.color];q.el.style.transform='none';q.chars.forEach(c=>{c.g.setAttribute('transform','');c.g.style.opacity='1'})}
  // Identity tile and recursive checkerboard share one centered rotation.
  $('logo-tile').style.opacity=f<8?'1':'0';
  let ls=key(f,[[0,1],[3,1],[4,.94],[5,.72],[6,.48],[7,.23],[8,.035]]),rot=key(f,[[0,0],[5,0],[6,-5],[7,-13],[8,-42]]);
  $('logo-tile').style.transform=`rotate(${rot}deg) scale(${ls})`;let logoScale=key(f,[[0,1],[4,1],[5,.98],[6,.9],[7,.55],[8,.08]]);$('logo').style.transform=`scale(${logoScale/ls})`;
  $('intro-geometry').style.opacity=f>=4&&f<21?'1':'0';
  const gr=key(f,[[4,0],[7,-15],[9,-35],[10,-3],[13,-8],[15,-18],[18,-43],[20,-45],[21,-45]]),gs=key(f,[[4,1],[8,.45],[10,.36],[14,.36],[18,1.2],[20,2.7],[21,5]]);
  $('tiles').setAttribute('transform',`translate(480 270) rotate(${gr}) scale(${gs})`);
  // Greeting reel: entering lines replace outgoing lines by vertical travel.
  if(f>=19&&f<59){
   let a=smooth(ramp(f,25,31));show('to-all',mix(0,74,a),mix(0,-142,a),mix(1,204/353,a),mix(1,54/93,a));
   if(f<21)reveal('to-all',f,19,21);
   if(f>=56){let q=words['to-all'];q.el.style.opacity=1-ramp(f,56,58);q.el.style.transform+=` translateY(${-180*ramp(f,56,59)}px)`;}
  }
  if(f>=26&&f<43){let s=key(f,[[26,2.5],[30,1.47],[31,1.1],[33,.96],[35,1],[40,1],[42,.7]]),y=key(f,[[26,550],[30,248],[31,139],[33,137],[35,146],[40,146],[43,-180]]);show('ogs',371*(1-s)/2,y-146,s,s);if(f>=41)color('ogs','dark')}
  if(f>=41&&f<60){let dy=key(f,[[41,290],[42,60],[43,-6],[45,0],[56,0],[57,-20],[58,-150],[59,-350],[60,-500]]);show('newbies',0,dy);if(f>=57)color('newbies','dark')}
  $('plus').style.opacity=f>=57&&f<73?'1':'0';let tx=960*smooth(ramp(f,67,72)),ty=key(f,[[57,300],[59,65],[61,0]]);$('plus').style.transform=`translate(${tx}px,${ty}px) rotate(${mix(-25,0,ramp(f,59,64))}deg)`;
  if(f>=57&&f<73)show('those',tx,ty);
  if(f>=68&&f<95){show('who',mix(-550,0,smooth(ramp(f,68,73))));for(let i=0;i<words.who.chars.length;i++)words.who.chars[i].g.style.fill=f>=73+i*.55?'var(--lime)':'var(--dark)';if(f>=93){show('who',0,120*ramp(f,93,95),1,1,1-ramp(f,93,95))}}
  if(f>=93&&f<111){show('yet');reveal('yet',f,93,99,false,-160)}
  diamond('dark-diamond',key(f,[[102,0],[103,17],[104,60],[105,125],[106,232],[107,480],[108,1000],[111,1000]]));
  // Purple plane appears through a growing diamond while emphasis travels across the line.
  diamondClip('here-paper',key(f,[[106,0],[107,40],[108,140],[109,250],[110,520],[111,1100]]));
  if(f>=106&&f<139){let s=key(f,[[106,.58],[110,.65],[114,.72],[117,1],[133,1]]);for(const id of ['here-tidal','here-is','here-here']){let q=words[id];let dx=(480-q.x)*(1-s),dy=(270-q.y)*(1-s);if(f>=134)dx+=(id==='here-tidal'?-1:1)*500*smooth(ramp(f,134,139));show(id,dx,dy,s,s)}
   color('here-tidal',f<111?'lime':'magenta');color('here-is',f>=111&&f<115?'lime':'magenta');color('here-here',f>=115?'lime':'magenta');}
  if(f>=139&&f<168){show('promise-prefix');show('promise-not');show('promise-suffix');if(f<143){let q=words['promise-not'];q.chars.forEach((c,i)=>glyph('promise-not',i,ramp(f,139+i*.6,140+i*.6),0,(i-1)*12*(1-ramp(f,140,144))))}}
  diamond('pink-diamond',key(f,[[159,4],[160,35],[161,85],[162,150],[163,250],[164,430],[165,750],[168,1000]]));
  diamondClip('because-paper',key(f,[[162,0],[163,10],[164,75],[165,130],[166,245],[167,430],[168,1100]]));
  if(f>=162&&f<176){centerScale('because-word',f<174?1:mix(1,.3,ramp(f,174,176)))}
  // Two editable planes form the folded MUSIC statement.
  if(f>=176&&f<206.5){
   show('believe');show('music');let tilt=key(f,[[176,-.9],[184,-.45],[192,0],[199,.7],[205,.95]]);
   project('believe',[[0,-12-30*tilt],[400,10+26*tilt],[400,170+20*tilt],[0,179-20*tilt]]);
   project('music',[[0,-8+18*tilt],[400,-14-18*tilt],[400,197-8*tilt],[0,194+8*tilt]]);
   for(const id of ['believe','music']){let q=words[id];q.chars.forEach((c,i)=>{let order=(i*3+2)%q.chars.length,v=ramp(f,176+order*.5,180.4+order*.5);let exit=ramp(f,200+(q.chars.length-1-i)*.35,203.5+(q.chars.length-1-i)*.35);glyph(id,i,smooth(v)*(1-smooth(exit)),(id==='believe'?-80:80)*((1-v)+exit))})}
  }
  if(f>=205&&f<217){centerScale('and-artists',key(f,[[205,.42],[207,1],[214,1],[216,.01]]));}
  if(f>=217&&f<242){show('artists');project('artists',[[0,-34],[557,22],[557,238],[0,294]]);reveal('artists',f,217,222,true,0);if(f>=235)disappear('artists',f,235,242,true,0)}
  if(f>=240&&f<269){let s=key(f,[[240,.32],[244,.32],[245,.42],[248,.96],[249,1.02],[251,1]]);centerScale('create',s);color('create',f<244?'magenta':'lime');show('create-who',155*(1-s));show('create-it',-155*(1-s));if(f>=267){show('create',0,-180*ramp(f,267,269));words['create-who'].el.style.opacity=1-ramp(f,267,268);words['create-it'].el.style.opacity=1-ramp(f,267,268)}}
  if(f>=269&&f<284){show('and-fans');reveal('and-fans',f,269,272,false,30);if(f>=282)words['and-fans'].el.style.opacity=1-ramp(f,282,284)}
  if(f>=283&&f<310){show('fans');project('fans',[[0,-28],[360,25],[360,240],[0,291]]);reveal('fans',f,283,288,false,70);if(f>=304)disappear('fans',f,304,310,true,0)}
  if(f>=311&&f<335){show('crave');show('crave-it');if(f>=317)show('crave-who');let q=words.crave;q.chars.forEach((c,i)=>{let v=ramp(f,311+(q.chars.length-1-i)*1.1,313+(q.chars.length-1-i)*1.1);glyph('crave',i,smooth(v),0,-(q.chars.length-1-i)*80*(1-v))})}
  let dr=key(f,[[330,20],[331,90],[332,200],[333,400],[334,700],[335,1000]]);for(const id of ['side-left','side-right'])$(id).style.transform=`rotate(45deg) scale(${dr/678.82250994})`;
  if(f>=334){show('end-tidal');show('end-for');show('end-music');project('end-for',[[0,0],[323,0],[323,65],[0,110]]);project('end-music',[[0,33],[323,-17],[323,132],[0,132]]);
   reveal('end-tidal',f,333,342,false,65);reveal('end-for',f,334,345,true,-40);reveal('end-music',f,333,344,true,90);
  }
 }
 document.fonts.ready.then(()=>{
  initializeWords();initializeTiles();
  const clock={t:0},tl=gsap.timeline({paused:true});tl.to(clock,{t:DURATION,duration:DURATION,ease:'none',onUpdate:()=>renderAt(clock.t)},0);
  window.addEventListener('hf-seek',e=>renderAt(e.detail.time));renderAt(0);window.__timelines=window.__timelines||{};window.__timelines["main"]=tl;
 });
})();
