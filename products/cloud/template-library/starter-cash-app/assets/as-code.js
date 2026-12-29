(() => {
  const duration = 12;
  const settings = {
    bankHeadline: 'Bank on\nCash App.',
    savingsHeadline: 'Earn up\nto 4.5%\ninterest on\nyour savings',
    depositHeadline: 'Get paid\nfaster with\ndirect deposit.',
    closingHeadline: 'Bank better\nwith Cash App',
    goal: 500,
    interest: '4.5% interest',
    ...(window.__hyperframes?.getVariables?.() || {})
  };
  settings.goal=Math.max(1,Number(settings.goal)||500);
  const byId = id => document.getElementById(id);
  const clamp = value => Math.max(0, Math.min(1, value));
  const phase = (time, start, end) => clamp((time - start) / (end - start));
  const mix = (a, b, value) => a + (b - a) * value;
  const smooth = value => value * value * (3 - 2 * value);
  const cuts = {bank:44/30, savings:115/30, deposit:173/30, fees:250/30, closing:299/30, logo:337/30};
  const cutFrames=Object.fromEntries(Object.entries(cuts).map(([name,time])=>[name,Math.round(time*30)]));
  const green = '#00d131';
  const dark = '#121212';
  const gray = '#d7d7d7';
  let renderer, scene, camera, bankGroup, savingsPhone, bankPhone;
  let screenTexture, screenContext, bankScreenTexture;
  let coins = [];
  let ready = false;

  function prepareLines(id, content) {
    const element = byId(id);
    element.replaceChildren(...String(content).split('\n').map(text => {
      const span = document.createElement('span');
      span.textContent = text;
      return span;
    }));
  }
  prepareLines('bank-headline', settings.bankHeadline);
  prepareLines('savings-headline', settings.savingsHeadline);
  prepareLines('deposit-headline', settings.depositHeadline);
  prepareLines('closing-headline', settings.closingHeadline);

  function roundedShape(width, height, radius) {
    const shape = new THREE.Shape();
    const x = -width / 2, y = -height / 2;
    shape.moveTo(x + radius, y);
    shape.lineTo(x + width - radius, y);
    shape.quadraticCurveTo(x + width, y, x + width, y + radius);
    shape.lineTo(x + width, y + height - radius);
    shape.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    shape.lineTo(x + radius, y + height);
    shape.quadraticCurveTo(x, y + height, x, y + height - radius);
    shape.lineTo(x, y + radius);
    shape.quadraticCurveTo(x, y, x + radius, y);
    return shape;
  }
  function body(width, height, radius, depth, material) {
    const geometry = new THREE.ExtrudeGeometry(roundedShape(width, height, radius), {
      depth, bevelEnabled:true, bevelSegments:4, steps:1, bevelSize:3, bevelThickness:3, curveSegments:20
    });
    geometry.translate(0,0,-depth/2);
    return new THREE.Mesh(geometry, material);
  }
  function face(width, height, radius, material) {
    const geometry = new THREE.ShapeGeometry(roundedShape(width,height,radius),32);
    const positions = geometry.attributes.position;
    const uv = geometry.attributes.uv;
    for(let index=0;index<positions.count;index++) {
      uv.setXY(index,positions.getX(index)/width+.5,positions.getY(index)/height+.5);
    }
    return new THREE.Mesh(geometry,material);
  }
  function textureCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width=width;
    canvas.height=height;
    const texture=new THREE.CanvasTexture(canvas);
    texture.encoding=THREE.sRGBEncoding;
    texture.anisotropy=4;
    return {canvas,context:canvas.getContext('2d'),texture};
  }
  function roundedRect(context,x,y,width,height,radius,color) {
    context.beginPath();
    context.roundRect(x,y,width,height,radius);
    context.fillStyle=color;
    context.fill();
  }
  function drawTemple(context) {
    context.save();
    context.translate(300,165);
    context.fillStyle='#73db6b';
    context.beginPath();
    context.moveTo(-210,-40);context.lineTo(160,-60);context.lineTo(210,-10);
    context.lineTo(120,10);context.lineTo(210,48);context.lineTo(-180,65);
    context.lineTo(-130,22);context.lineTo(-220,5);context.closePath();context.fill();
    context.strokeStyle='#222';context.fillStyle='white';context.lineWidth=5;
    context.beginPath();context.moveTo(-118,-20);context.lineTo(0,-75);context.lineTo(118,-20);context.closePath();context.fill();context.stroke();
    context.strokeRect(-118,-20,236,18);
    for(let x=-90;x<=90;x+=60) {
      context.fillRect(x-10,5,20,100);context.strokeRect(x-10,5,20,100);
    }
    context.fillRect(-125,105,250,20);context.strokeRect(-125,105,250,20);
    context.beginPath();context.arc(0,-35,13,0,Math.PI*2);context.stroke();
    context.restore();
  }
  function drawBankScreen() {
    const view=textureCanvas(600,1240);
    const c=view.context;
    c.fillStyle='#fff';c.fillRect(0,0,600,1240);
    drawTemple(c);
    c.textAlign='center';c.fillStyle='#111';c.font='700 56px InterLocal';
    c.fillText('Start',300,355);c.fillText('Banking Now',300,416);
    c.fillStyle='#777';c.font='22px InterLocal';
    ['To access Cash App banking features,','you need to get your free Cash Card.'].forEach((line,index)=>c.fillText(line,300,475+index*31));
    const rows=[['Direct Deposit','Get your paycheck earlier','and access it on the same day.'],['Cash Card','Spend with confidence anywhere','and enjoy offers with your card.'],['FDIC insured','Your cash balance is insured for','eligible customers.']];
    c.textAlign='left';
    rows.forEach((row,index)=>{
      const y=580+index*155;
      c.strokeStyle='#111';c.lineWidth=3;c.strokeRect(65,y-26,25,25);
      c.fillStyle='#111';c.font='700 28px InterLocal';c.fillText(row[0],112,y);
      c.fillStyle='#777';c.font='21px InterLocal';
      c.fillText(row[1],112,y+38);c.fillText(row[2],112,y+68);
    });
    roundedRect(c,56,1090,488,63,32,green);
    c.textAlign='center';c.fillStyle='#fff';c.font='700 25px InterLocal';c.fillText('Get Free Cash Card',300,1130);
    view.texture.needsUpdate=true;
    return view.texture;
  }
  function createPhone(width,height,texture) {
    const group=new THREE.Group();
    const shell=new THREE.MeshPhysicalMaterial({color:0xa9ff16,metalness:.1,roughness:.17,clearcoat:1,clearcoatRoughness:.09,transparent:true,opacity:.96});
    group.add(body(width,height,width*.16,17,shell));
    const outer=face(width-9,height-9,width*.145,new THREE.MeshBasicMaterial({color:0x8fff00,toneMapped:false}));
    outer.position.z=12;group.add(outer);
    const bezel=face(width-20,height-20,width*.13,new THREE.MeshBasicMaterial({toneMapped:false,color:0x080808}));
    bezel.position.z=13;group.add(bezel);
    const screen=face(width-29,height-29,width*.115,new THREE.MeshBasicMaterial({toneMapped:false,map:texture}));
    screen.position.z=14;group.add(screen);
    const button=new THREE.Mesh(new THREE.BoxGeometry(3,44,8),shell);
    button.position.set(-width/2-2,height*.16,0);group.add(button);
    return group;
  }
  function drawCardTexture(back=false) {
    const view=textureCanvas(600,950),c=view.context;
    c.fillStyle=back?'#d4fc00':'#c7ed00';c.fillRect(0,0,600,950);
    c.strokeStyle='#252918';c.lineWidth=7;c.lineCap='round';c.lineJoin='round';
    if(!back) {
      const lines=[[[190,120],[245,95],[335,125],[367,170]],[[180,155],[240,130],[310,155],[344,190]],[[195,188],[248,166],[281,190],[288,270]],[[246,195],[226,270],[250,327],[283,345]],[[300,210],[331,270],[324,331],[352,380]],[[180,345],[211,380],[227,445],[265,490]],[[359,420],[340,475],[370,500],[387,470]],[[275,550],[290,585],[276,621]],[[365,550],[396,594],[380,630]]];
      lines.forEach(points=>{c.beginPath();points.forEach(([x,y],index)=>index?c.lineTo(x,y):c.moveTo(x,y));c.stroke();});
      c.fillStyle='#8ea53c';c.fillRect(245,665,85,110);c.strokeRect(245,665,85,110);
      for(let x=257;x<330;x+=15){c.beginPath();c.moveTo(x,665);c.lineTo(x,775);c.stroke();}
      c.save();c.translate(80,890);c.rotate(-Math.PI/2);c.fillStyle='#101510';c.font='700 54px InterLocal';c.fillText('VISA',0,0);c.font='15px InterLocal';c.fillText('DEBIT',165,0);c.restore();
    }
    view.texture.needsUpdate=true;
    return view.texture;
  }
  function createCard(back=false) {
    const group=new THREE.Group();
    const shell=new THREE.MeshPhysicalMaterial({color:back?0xd3f800:0xc8e800,metalness:.15,roughness:.25,clearcoat:.8});
    group.add(body(138,back?230:260,5,2,shell));
    const front=face(138,back?230:260,5,new THREE.MeshBasicMaterial({toneMapped:false,map:drawCardTexture(back)}));front.position.z=5;group.add(front);
    return group;
  }
  function createCoin() {
    const group=new THREE.Group();
    const material=new THREE.MeshPhysicalMaterial({color:0x50d74b,metalness:.72,roughness:.24,clearcoat:1});
    const edge=new THREE.Mesh(new THREE.CylinderGeometry(43,43,7,64),material);
    edge.rotation.x=Math.PI/2;group.add(edge);
    const view=textureCanvas(256,256),c=view.context;
    c.fillStyle='#58c957';c.fillRect(0,0,256,256);c.strokeStyle='#29722e';c.lineWidth=4;
    c.beginPath();c.arc(128,128,112,0,Math.PI*2);c.stroke();
    c.fillStyle='#389d39';c.font='700 155px InterLocal';c.textAlign='center';c.fillText('$',128,183);
    const front=new THREE.Mesh(new THREE.CircleGeometry(40,64),new THREE.MeshStandardMaterial({map:view.texture,metalness:.4,roughness:.28}));front.position.z=4;group.add(front);
    return group;
  }
  function createPillar() {
    const group=new THREE.Group();
    const white=new THREE.MeshPhysicalMaterial({color:0xe3e4e8,metalness:.18,roughness:.32,clearcoat:.5});
    const shaftGeometry=new THREE.CylinderGeometry(146,147,360,192,1);
    const positions=shaftGeometry.attributes.position;
    for(let index=0;index<positions.count;index++) {
      const x=positions.getX(index),z=positions.getZ(index),radius=Math.hypot(x,z);
      if(radius>1){const factor=(radius+5*Math.cos(Math.atan2(z,x)*24))/radius;positions.setX(index,x*factor);positions.setZ(index,z*factor);}
    }
    shaftGeometry.computeVertexNormals();
    group.add(new THREE.Mesh(shaftGeometry,white));
    [180,206,233].forEach((y,index)=>{
      const ring=new THREE.Mesh(new THREE.TorusGeometry([151,169,170][index],[10,21,10][index],12,80),white);
      ring.rotation.x=Math.PI/2;ring.position.y=y;group.add(ring);
    });
    const top=new THREE.Mesh(new THREE.CylinderGeometry(184,184,28,80),white);top.position.y=222;group.add(top);
    const tape=textureCanvas(100,800),c=tape.context;c.fillStyle='rgba(42,239,48,.8)';c.fillRect(0,0,100,800);c.fillStyle='#203425';c.font='700 45px InterLocal';c.textAlign='center';
    c.save();c.translate(50,40);c.rotate(Math.PI/2);c.fillText('CASH APP  CASH APP  CASH APP',310,10);c.restore();
    const geometry=new THREE.PlaneGeometry(30,340,1,32),vertices=geometry.attributes.position;
    for(let index=0;index<vertices.count;index++) {const y=vertices.getY(index);vertices.setZ(index,12*Math.sin(y*.025));vertices.setX(index,vertices.getX(index)+8*Math.sin(y*.018));}
    geometry.computeVertexNormals();
    const ribbon=new THREE.Mesh(geometry,new THREE.MeshPhysicalMaterial({map:tape.texture,transparent:true,opacity:.75,roughness:.16,metalness:.08,side:THREE.DoubleSide}));
    ribbon.position.set(-97,135,174);group.add(ribbon);
    group.rotation.x=.25;group.position.set(-2,-445,-100);
    return group;
  }
  function drawPlane(context,x,y) {
    context.save();context.translate(x,y);context.rotate(-.25);context.fillStyle='#35a4df';
    context.beginPath();context.moveTo(0,-30);context.lineTo(9,-2);context.lineTo(32,18);context.lineTo(28,24);context.lineTo(7,12);context.lineTo(7,30);context.lineTo(16,38);context.lineTo(0,32);context.lineTo(-16,38);context.lineTo(-7,30);context.lineTo(-7,12);context.lineTo(-28,24);context.lineTo(-32,18);context.lineTo(-9,-2);context.closePath();context.fill();context.restore();
  }
  function balanceAt(time) {
    const first=smooth(phase(time,5,5.5));
    const second=smooth(phase(time,6.3,6.87));
    return mix(0,Number(settings.goal)*.434,first)+Number(settings.goal)*.566*second;
  }
  function drawSavings(time) {
    const c=screenContext;
    const goal=Number(settings.goal);
    const balance=balanceAt(time);
    const progress=.434*smooth(phase(time,4.8,5.2))+.566*smooth(phase(time,6.1,6.7));
    c.fillStyle='#fdfdfd';c.fillRect(0,0,600,1240);
    c.textAlign='center';c.fillStyle='#151515';c.font='700 27px InterLocal';c.fillText('Savings',300,78);
    c.font='45px InterLocal';c.fillText('‹',38,180);
    c.lineWidth=17;c.strokeStyle='#f0f0f0';c.beginPath();c.arc(300,410,246,0,Math.PI*2);c.stroke();
    if(progress>0) {c.strokeStyle=green;c.lineCap='round';c.beginPath();c.arc(300,410,246,-Math.PI/2,-Math.PI/2+Math.PI*2*progress);c.stroke();}
    drawPlane(c,300,245);
    const value='$'+balance.toFixed(2);
    c.fillStyle=balance>=goal-.005&&time<7.3?'#00ba30':'#171717';c.font='700 78px InterLocal';
    const rolling=(time>5&&time<5.5)||(time>6.3&&time<6.87);
    const amountWidth=c.measureText(value).width;
    let x=(600-amountWidth)/2;
    c.textAlign='left';
    c.save();c.beginPath();c.rect(40,327,520,108);c.clip();
    [...value].forEach((letter,index)=>{
      const offset=rolling?Math.sin(time*27+index*.8)*20:0;
      c.fillText(letter,x,412+offset);x+=c.measureText(letter).width;
    });
    c.restore();
    c.textAlign='center';c.fillStyle='#333';c.font='22px InterLocal';c.fillText(settings.interest+' ⓘ',300,454);
    c.fillStyle='#171717';c.font='700 41px InterLocal';c.fillText('$'+Math.max(0,goal-balance).toFixed(2),300,578);
    c.font='25px InterLocal';c.fillText('to goal',300,616);
    roundedRect(c,26,708,266,75,40,green);roundedRect(c,308,708,266,75,40,green);
    c.fillStyle='white';c.font='700 25px InterLocal';c.fillText('Transfer in',159,755);c.fillText('Transfer out',441,755);
    roundedRect(c,25,825,550,180,20,'#f4f4f4');c.fillStyle='#333';c.textAlign='left';c.font='700 28px InterLocal';c.fillText('Savings activity',52,876);c.font='24px InterLocal';c.fillStyle='#777';c.fillText('Build your savings',52,938);
    screenTexture.needsUpdate=true;
  }
  function initialize3D() {
    renderer=new THREE.WebGLRenderer({canvas:byId('product-scene'),alpha:true,antialias:true,preserveDrawingBuffer:true});
    renderer.setPixelRatio(2);renderer.setSize(480,854,false);renderer.outputEncoding=THREE.sRGBEncoding;
    renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.2;
    scene=new THREE.Scene();
    camera=new THREE.OrthographicCamera(-240,240,427,-427,.1,3000);camera.position.z=1600;
    scene.add(new THREE.HemisphereLight(0xffffff,0x4b5b39,1.1));
    const key=new THREE.DirectionalLight(0xffffff,2.5);key.position.set(-450,700,1000);scene.add(key);
    const fill=new THREE.DirectionalLight(0xe3e6ff,1.4);fill.position.set(600,50,600);scene.add(fill);
    const rim=new THREE.DirectionalLight(0xffffff,1.8);rim.position.set(-300,-200,-600);scene.add(rim);
    const room=new THREE.Scene();room.background=new THREE.Color(0x8d8d8d);
    [[-250,200,0,80,500,400],[240,0,-200,80,600,500],[0,400,0,600,50,600]].forEach(([x,y,z,w,h,d])=>{
      const strip=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshBasicMaterial({toneMapped:false,color:0xffffff}));strip.position.set(x,y,z);room.add(strip);
    });
    const pmrem=new THREE.PMREMGenerator(renderer);scene.environment=pmrem.fromScene(room,.04).texture;pmrem.dispose();
    bankGroup=new THREE.Group();scene.add(bankGroup);
    bankScreenTexture=drawBankScreen();bankPhone=createPhone(178,340,bankScreenTexture);bankPhone.position.set(60,0,70);bankPhone.rotation.y=-.12;bankPhone.rotation.z=-.035;bankGroup.add(bankPhone);
    const rearCard=createCard(true);rearCard.position.set(-109,-75,0);rearCard.rotation.z=.17;rearCard.rotation.y=-.08;bankGroup.add(rearCard);
    const frontCard=createCard();frontCard.position.set(-62,-44,33);frontCard.rotation.z=-.015;frontCard.rotation.y=-.09;bankGroup.add(frontCard);
    bankGroup.add(createPillar());
    coins=[createCoin(),createCoin()];coins.forEach(coin=>bankGroup.add(coin));
    const screen=textureCanvas(600,1240);screenContext=screen.context;screenTexture=screen.texture;
    savingsPhone=createPhone(352,730,screenTexture);savingsPhone.position.set(28,-310,100);savingsPhone.rotation.set(.015,-.04,.30);scene.add(savingsPhone);
    ready=true;
  }
  function animateLines(id,time,start,stagger,fade,exit=Infinity) {
    const lines=[...byId(id).children];
    lines.forEach((line,index)=>{
      const exitAmount=Number.isFinite(exit)?1-phase(time,exit,exit+.12):1;
      const amount=phase(time,start+index*stagger,start+index*stagger+fade)*exitAmount;
      line.style.opacity=String(amount);line.style.transform=`translateY(${(1-amount)*3}px)`;
    });
  }
  function renderFees(time) {
    const local=time-cuts.fees;
    const lineIds=['fee-zero','fee-monthly','fee-word'];
    const starts=[0,.04,.28];
    let row=0,blend=0;
    if(local>=.70&&local<1.02){blend=smooth(phase(local,.70,.76));row=0;}
    else if(local>=1.02){row=1;blend=smooth(phase(local,1.02,1.08));}
    const positions=[232,336,441],widths=[240,428,355];
    byId('fee-pill').style.top=mix(positions[row],positions[row+1],blend)+'px';
    byId('fee-pill').style.width=mix(widths[row],widths[row+1],blend)+'px';
    byId('fee-pill').style.left=(480-mix(widths[row],widths[row+1],blend))/2+'px';
    lineIds.forEach((id,index)=>{
      const element=byId(id);
      const reveal=index===0?1:phase(local,starts[index],starts[index]+.05);
      element.style.opacity=String(reveal);
      const widthScale=[1.4,1.23,1.3][index];
      element.style.transform=`translateY(${(1-reveal)*12}px) scaleX(${widthScale})`;
      const selected=index===row?1-blend:index===row+1?blend:0;
      const color=Math.round(mix(17,255,selected));element.style.color=`rgb(${color},${color},${color})`;
    });
  }
  function render(time) {
    const frame=Math.floor(time*30+.0001);
    const bank=frame>=cutFrames.bank&&frame<cutFrames.savings;
    const saving=frame>=cutFrames.savings&&frame<cutFrames.fees;
    const fee=frame>=cutFrames.fees&&frame<cutFrames.closing;
    const closing=frame>=cutFrames.closing&&frame<cutFrames.logo;
    byId('stage').style.background=(frame<cutFrames.bank||fee)?green:(bank||frame>=cutFrames.deposit&&frame<cutFrames.fees)?gray:dark;
    byId('opening-logo').style.opacity=frame<cutFrames.bank?String(phase(time,.015,.055)):0;
    byId('opening-logo').style.transform=`translateY(${-30*smooth(phase(time,1.2,cuts.bank))}px) rotate(${Math.sin(time*4)*1.5}deg)`;
    byId('closing-logo').style.opacity=frame>=cutFrames.logo?'1':'0';
    byId('bank-headline').style.opacity=bank?'1':'0';
    byId('savings-headline').style.opacity=saving&&frame<cutFrames.deposit?'1':'0';
    byId('deposit-headline').style.opacity=saving&&frame>=cutFrames.deposit?'1':'0';
    byId('fees').style.opacity=fee?'1':'0';
    byId('closing-headline').style.opacity=closing?'1':'0';
    animateLines('bank-headline',time,cuts.bank,.12,.12,3.68);
    animateLines('savings-headline',time,3.87,.10,.1);
    [...byId('savings-headline').children].forEach((line,index)=>{
      const reveal=phase(time,3.87+index*.1,3.97+index*.1);
      const exit=5.4+(3-index)*.05;
      line.style.opacity=String(reveal*(1-phase(time,exit,exit+.12)));
    });
    animateLines('deposit-headline',time,cuts.deposit-.1,.055,.1);
    [...byId('deposit-headline').children].forEach((line,index)=>{
      const reveal=phase(time,cuts.deposit-.1+index*.055,cuts.deposit+index*.055);
      const exit=8.08+(line.parentElement.children.length-1-index)*.05;
      line.style.opacity=String(reveal*(1-phase(time,exit,exit+.09)));
    });
    animateLines('closing-headline',time,cuts.closing-.05,.07,.08);
    [...byId('closing-headline').children].forEach((line,index)=>{
      const reveal=phase(time,cuts.closing-.05+index*.07,cuts.closing+.03+index*.07);
      line.style.opacity=String(reveal*(1-phase(time,index===0?11.08:10.98,index===0?11.16:11.08)));
    });
    if(fee)renderFees(time);
    if(ready) {
      bankGroup.visible=bank;savingsPhone.visible=saving;
      if(bank) {
        const progress=phase(time,cuts.bank,cuts.savings);
        bankPhone.position.y=mix(18,-12,progress);
        bankPhone.rotation.z=mix(-.035,-.07,progress);
        coins[0].position.set(-175,-174+8*Math.sin(progress*5),60);
        coins[0].rotation.set(.65,progress*6-1.3,-.35);
        coins[1].position.set(185,64+10*Math.sin(progress*5+1),0);
        coins[1].rotation.set(.15,progress*5+1.7,-.25);
      }
      if(saving) {
        drawSavings(time);
        savingsPhone.position.y=-310+3*Math.sin((time-cuts.savings)*1.7);
        savingsPhone.rotation.z=.30+.004*Math.sin(time);
      }
      renderer.render(scene,camera);
    }
    byId('root').dataset.time=String(time);
  }
  const clock={time:0};
  const timeline=gsap.timeline({paused:true});
  timeline.to(clock,{time:duration,duration,ease:'none',onUpdate:()=>render(clock.time)},0);
  window.__timelines=window.__timelines||{};
  window.__timelines.main=timeline;
  window.__timelines['cash-app-253']=timeline;
  window.__cashAppProject={settings,cuts,balanceAt,render};
  document.fonts.ready.then(()=>{
    initialize3D();render(0);byId('root').dataset.ready='true';
  });
})();
