(function () {
  if (window.HarveyMotion) return;
  const clamp = value => Math.max(0, Math.min(1, value));
  const mix = (a, b, amount) => a + (b - a) * amount;
  const smooth = value => { const p = clamp(value); return p * p * (3 - 2 * p); };
  const phase = (frame, start, end, curve = smooth) => curve((frame - start) / (end - start));
  const variable = (id, fallback) => window.__hyperframes?.getVariables?.()[id] ?? fallback;

  function track(frame, keys) {
    if (frame <= keys[0][0]) return keys[0][1];
    if (frame >= keys.at(-1)[0]) return keys.at(-1)[1];
    const index = keys.findIndex((key, i) => i < keys.length - 1 && frame < keys[i + 1][0]);
    const start = keys[index];
    const end = keys[index + 1];
    const previous = keys[Math.max(0, index - 1)];
    const next = keys[Math.min(keys.length - 1, index + 2)];
    const duration = end[0] - start[0];
    const p = (frame - start[0]) / duration;
    const startSlope = (end[1] - previous[1]) / (end[0] - previous[0]);
    const endSlope = (next[1] - start[1]) / (next[0] - start[0]);
    const p2 = p * p;
    const p3 = p2 * p;
    return (2 * p3 - 3 * p2 + 1) * start[1] + (p3 - 2 * p2 + p) * duration * startSlope
      + (-2 * p3 + 3 * p2) * end[1] + (p3 - p2) * duration * endSlope;
  }

  class HarveyScene {
    constructor(root) {
      this.root = root;
      this.canvas = root.querySelector('#harvey-canvas');
      this.frame = 0;
      this.ready = false;
      this.symbolKey = '';
      this.renderer = new THREE.WebGLRenderer({canvas: this.canvas, antialias: true, alpha: false, preserveDrawingBuffer: true});
      this.renderer.setSize(1280, 720, false);
      this.renderer.setPixelRatio(1);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color('#888888');
      this.camera = new THREE.OrthographicCamera(-6, 6, 3.375, -3.375, .1, 100);
      this.shell = new THREE.Group();
      this.shell.name = 'six-panel-shell';
      this.shell.position.y = 1.05;
      this.scene.add(this.shell);
      this.ambient = new THREE.AmbientLight('#ffffff', .6);
      this.scene.add(this.ambient);
      this.keyLight = new THREE.DirectionalLight('#ffffff', 1.1);
      this.keyLight.position.set(-4, 8, 5);
      this.keyLight.castShadow = false;
      this.keyLight.shadow.mapSize.set(1024, 1024);
      this.keyLight.shadow.camera.left = -9;
      this.keyLight.shadow.camera.right = 9;
      this.keyLight.shadow.camera.top = 9;
      this.keyLight.shadow.camera.bottom = -9;
      this.keyLight.shadow.camera.near = .1;
      this.keyLight.shadow.camera.far = 30;
      this.keyLight.shadow.bias = -.0005;
      this.keyLight.shadow.radius = 5;
      this.scene.add(this.keyLight);
      this.innerLight = new THREE.PointLight('#ffffff', 0, 0, 0);
      this.innerLight.position.set(0, 1.05, 0);
      this.innerLight.castShadow = true;
      this.innerLight.shadow.mapSize.set(1024, 1024);
      this.innerLight.shadow.camera.near = .04;
      this.innerLight.shadow.camera.far = 80;
      this.innerLight.shadow.bias = -.001;
      this.innerLight.shadow.radius = 1.5;
      this.scene.add(this.innerLight);
    }

    async initialize() {
      await document.fonts.load('700 420px Inter');
      await document.fonts.ready;
      const loader = new THREE.TextureLoader();
      const load = file => new Promise((resolve, reject) => {
        const url = window.__hyperframes?.assetUrl?.(file) ?? file;
        loader.load(url, resolve, undefined, reject);
      });
      const [plaster, groundTexture] = await Promise.all([load('assets/plaster.png'), load('assets/ground.png')]);
      plaster.wrapS = plaster.wrapT = THREE.RepeatWrapping;
      plaster.colorSpace = THREE.NoColorSpace;
      groundTexture.wrapS = groundTexture.wrapT = THREE.RepeatWrapping;
      groundTexture.repeat.set(45, 45);
      groundTexture.colorSpace = THREE.SRGBColorSpace;
      const albedoCanvas = document.createElement('canvas');
      albedoCanvas.width = plaster.image.width;
      albedoCanvas.height = plaster.image.height;
      const albedoContext = albedoCanvas.getContext('2d');
      albedoContext.drawImage(plaster.image, 0, 0);
      const pixels = albedoContext.getImageData(0, 0, albedoCanvas.width, albedoCanvas.height);
      for (let index = 0; index < pixels.data.length; index += 4) {
        const value = Math.min(255, 130 + pixels.data[index] * .9);
        pixels.data[index] = pixels.data[index + 1] = pixels.data[index + 2] = value;
      }
      albedoContext.putImageData(pixels, 0, 0);
      const albedo = new THREE.CanvasTexture(albedoCanvas);
      albedo.colorSpace = THREE.SRGBColorSpace;
      this.outerMaterial = new THREE.MeshStandardMaterial({map: albedo, color: '#7c7c7c' , roughness: 1, metalness: 0, bumpMap: plaster, bumpScale: .045});
      this.innerMaterial = new THREE.MeshStandardMaterial({map: albedo, color: '#e4e4e1', roughness: 1, metalness: 0, bumpMap: plaster, bumpScale: .025});
      this.edgeMaterial = new THREE.MeshStandardMaterial({color: '#777775', roughness: 1});
      const panels = [
        ['right', [1,0,0]], ['left', [-1,0,0]], ['top', [0,1,0]],
        ['bottom', [0,-1,0]], ['front', [0,0,1]], ['back', [0,0,-1]],
      ];
      this.panels = panels.map(([name, normal]) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, .025), [this.edgeMaterial,this.edgeMaterial,this.edgeMaterial,this.edgeMaterial,this.outerMaterial,this.innerMaterial]);
        mesh.name = `shell-${name}`;
        const direction = new THREE.Vector3(...normal);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1), direction);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.shell.add(mesh);
        return {mesh, direction};
      });
      this.groundMaterial = new THREE.MeshStandardMaterial({color: '#8e8e8e', map: groundTexture, roughness: 1, bumpMap: groundTexture, bumpScale: .015});
      this.ground = new THREE.Mesh(new THREE.PlaneGeometry(160,160), this.groundMaterial);
      this.ground.name = 'plaster-ground';
      this.ground.rotation.x = -Math.PI / 2;
      this.ground.position.y = -.03;
      this.ground.receiveShadow = true;
      this.scene.add(this.ground);
      this.symbolCanvas = document.createElement('canvas');
      this.symbolCanvas.width = this.symbolCanvas.height = 512;
      this.symbolTexture = new THREE.CanvasTexture(this.symbolCanvas);
      this.symbolTexture.colorSpace = THREE.SRGBColorSpace;
      this.symbolMaterial = new THREE.MeshBasicMaterial({map: this.symbolTexture, transparent: true, alphaTest: .02, side: THREE.DoubleSide});
      this.symbol = new THREE.Mesh(new THREE.PlaneGeometry(1.4,1.4), this.symbolMaterial);
      this.symbol.name = 'central-symbol';
      this.symbol.position.set(0, 1.05, 0);
      this.symbol.castShadow = false;
      this.scene.add(this.symbol);
      const shadowCanvas = document.createElement('canvas');
      shadowCanvas.width = shadowCanvas.height = 256;
      const shadowContext = shadowCanvas.getContext('2d');
      const shadowClouds = [[105,120,78,.17],[151,135,69,.12],[128,111,46,.09]];
      shadowClouds.forEach(([x,y,radius,opacity]) => {
        const gradient = shadowContext.createRadialGradient(x,y,0,x,y,radius);
        gradient.addColorStop(0, `rgba(0,0,0,${opacity})`);
        gradient.addColorStop(.45, `rgba(0,0,0,${opacity * .45})`);
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        shadowContext.fillStyle = gradient;
        shadowContext.fillRect(0,0,256,256);
      });
      this.contactShadow = new THREE.Mesh(new THREE.PlaneGeometry(3.2,1.5), new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(shadowCanvas),transparent:true,depthWrite:false,toneMapped:false}));
      this.contactShadow.name = 'symbol-soft-shadow';
      this.contactShadow.rotation.set(-Math.PI/2,0,-Math.PI/4);
      this.contactShadow.position.set(-.3,-.015,-.35);
      this.scene.add(this.contactShadow);
      this.ready = true;
      this.render(this.frame);
    }

    updateSymbol() {
      const text = String(variable('symbol', 'H'));
      const color = String(variable('symbolColor', '#242424'));
      const key = text + '|' + color;
      if (key === this.symbolKey) return;
      this.symbolKey = key;
      const context = this.symbolCanvas.getContext('2d');
      context.clearRect(0,0,512,512);
      context.font = '700 420px Inter';
      const width = context.measureText(text).width;
      const size = 420 * Math.min(1, 440 / Math.max(1, width));
      context.font = `700 ${size}px Inter`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = color;
      context.fillText(text,256,271);
      this.symbolTexture.needsUpdate = true;
    }

    render(frame) {
      this.frame = frame;
      this.root.dataset.renderFrame = String(Math.floor(frame + 1e-6));
      if (!this.ready) return;
      const height = track(frame, [[0,.32],[4,.46],[8,1.65],[12,2.75],[16,3.2],[24,4.15],[36,5.6],[48,6.4],[111,6.4]]);
      const elevation = track(frame, [[0,0],[6,.12],[12,.21],[24,.35],[36,.40],[60,.62],[84,.65],[111,.65]]);
      const cameraRadius = 16;
      this.camera.left = -height * 1280 / 720 / 2;
      this.camera.right = -this.camera.left;
      this.camera.top = height / 2;
      this.camera.bottom = -height / 2;
      this.camera.position.set(Math.sin(Math.PI/4)*Math.cos(elevation)*cameraRadius, 1.05+Math.sin(elevation)*cameraRadius, Math.cos(Math.PI/4)*Math.cos(elevation)*cameraRadius);
      this.camera.lookAt(0,1.05,0);
      this.camera.updateProjectionMatrix();
      this.shell.rotation.y = track(frame, [[0,0],[4,0],[12,25],[16,45],[24,105],[32,135],[36,145],[48,180],[60,180],[82,180],[111,180]]) * Math.PI / 180;
      const opening = phase(frame, 35, 82, value => Math.pow(clamp(value), 2.4));
      const gap = .0005 * phase(frame,34,36) + Number(variable('explodeDistance',6.4)) * opening + 3 * phase(frame,80,84);
      const panelScale = 1 - .93 * phase(frame,58,84);
      const thickness = Number(variable('panelThickness',.025));
      this.panels.forEach(({mesh,direction}) => {
        mesh.position.copy(direction).multiplyScalar(1.013 + gap);
        mesh.scale.set(panelScale, panelScale, thickness / .025);
      });
      this.outerMaterial.color.set(variable('shellColor','#7c7c7c'));
      this.innerMaterial.color.set(variable('innerColor','#e4e4e1'));
      this.outerMaterial.bumpScale = Number(variable('relief',.045));
      this.innerMaterial.bumpScale = Number(variable('relief',.045)) * .6;
      const illumination = phase(frame,34,42);
      this.innerLight.intensity = Number(variable('lightStrength',16)) * illumination;
      const brighten = phase(frame,58,82);
      this.ambient.intensity = mix(.6,.8,brighten);
      this.groundMaterial.color.setRGB(mix(.35,1,brighten),mix(.35,1,brighten),mix(.35,1,brighten));
      this.symbol.quaternion.copy(this.camera.quaternion);
      this.symbolMaterial.opacity = phase(frame,39,46);
      this.contactShadow.material.opacity = .8 * phase(frame,42,64);
      this.root.querySelector('#soft-vignette').style.opacity = String(1 - phase(frame,52,82));
      this.updateSymbol();
      this.renderer.render(this.scene,this.camera);
    }
  }

  function mount(root) {
    const scene = new HarveyScene(root);
    const clock = {frame: 0};
    const timeline = gsap.timeline({paused: true});
    timeline.to(clock, {frame:111,duration:4.625,ease:'none',onUpdate:()=>scene.render(Math.min(110.999,clock.frame))});
    window.__timelines = window.__timelines || {};
    window.__timelines['cube-reveal'] = timeline;
    window.__hf = window.__hf || {};
    window.__hf.buildReady = window.__hf.buildReady || {};
    const ready = scene.initialize();
    window.__hf.buildReady['harvey-three-scene'] = ready;
    window.__motion196Readiness = {state:'loading'};
    ready.then(()=>{window.__motion196Readiness={state:'ready',webgl:scene.renderer.capabilities.isWebGL2?'webgl2':'webgl1'};}).catch(error=>{window.__motion196Readiness={state:'failed',error:String(error)};console.error(error);});
    scene.render(0);
  }
  window.HarveyMotion = {mount};
})();
