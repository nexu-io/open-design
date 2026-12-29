/**
 * ES5-safe SUD OpenPaaS Runtime 3 2D-to-WebGL on-screen presenter snippet embedded inside
 * `openpaas-ads-bridge.js`.
 *
 * Official SUD OpenPaaS `Canvas.getContext` keeps `2d` contexts strictly off-screen in
 * memory; only `webgl`/`webgl2` displays on screen and fires `FIRST_FRAME_VISIBLE`
 * (otherwise HelloPinK stays stuck at 80% loading). When a game's first `sud.createCanvas()`
 * requests `'2d'`, this shim transparently backs it with an off-screen 2D canvas and blits
 * each `requestAnimationFrame` turn onto the on-screen WebGL canvas without touching
 * WebGL/3D games or pure-2D Node mock environments.
 */
import { safeJson } from '../../packages/opengame-sdk/src/bridges/common.ts';
import { GAME_SDK_ALL_GLOBAL_NAMES } from './config.ts';

export function buildOpenPaaSRuntime3PresenterSnippet(): string {
  const sdkNamesJson = safeJson(GAME_SDK_ALL_GLOBAL_NAMES);
  return `
  /* ---- SUD OpenPaaS Runtime 3 transparent 2D-to-WebGL on-screen presenter ---- */
  (function installOpenPaaSRuntime3Presenter() {
    var hostApi = root.sud;
    if (!hostApi || typeof hostApi !== 'object' || typeof hostApi.createCanvas !== 'function') return;
    if (root.__omOpenPaaSPresenterInstalled) return;
    root.__omOpenPaaSPresenterInstalled = true;

    var SDK_GLOBAL_NAMES = ${sdkNamesJson};
    var origCreateCanvas = hostApi.createCanvas;
    var createdCount = 0;
    var active = false;
    var gl = null;
    var glKind = 'none';
    var rawScreenCanvas = null;
    var offCanvas = null;
    var offCtx = null;
    var texProgram = null;
    var colorProgram = null;
    var quadBuf = null;
    var cBuf = null;
    var vao = null;
    var glTex = null;
    var posLoc = -1;
    var uvLoc = -1;
    var uTexLoc = -1;
    var cPosLoc = -1;
    var cColorLoc = -1;
    var uploadMode = 'unprobed';
    var allowSubCanvas = true;
    var texW = 0;
    var texH = 0;
    var frameSeq = 0;
    var wrappedGlobalRaf = null;
    var wrappedHostRaf = null;
    var origGlobalRaf = null;
    var origHostRaf = null;
    var initialKickScheduled = false;

    function resolveSdkGlobal() {
      for (var i = 0; i < SDK_GLOBAL_NAMES.length; i++) {
        var candidate = root[SDK_GLOBAL_NAMES[i]];
        if (candidate && typeof candidate === 'object' && candidate.device && typeof candidate.device.getViewport === 'function') {
          return candidate;
        }
      }
      return null;
    }

    function recordScreenPixels(targetGl, targetCanvas) {
      var gw = Number((targetGl && targetGl.drawingBufferWidth) || (targetCanvas && targetCanvas.width) || 0);
      var gh = Number((targetGl && targetGl.drawingBufferHeight) || (targetCanvas && targetCanvas.height) || 0);
      if (gw > 0 && gh > 0) {
        root.__OM_OPENPAAS_SCREEN_PX__ = { width: gw, height: gh };
      }
    }

    function readRawWindowWidth() {
      try {
        if (typeof hostApi.getWindowInfo === 'function') {
          var wi = hostApi.getWindowInfo();
          if (wi && wi.windowWidth > 0) return Number(wi.windowWidth);
          if (wi && wi.screenWidth > 0) return Number(wi.screenWidth);
        }
      } catch (_) {}
      try {
        if (typeof hostApi.getSystemInfoSync === 'function') {
          var si = hostApi.getSystemInfoSync();
          if (si && si.windowWidth > 0) return Number(si.windowWidth);
          if (si && si.screenWidth > 0) return Number(si.screenWidth);
        }
      } catch (_) {}
      try {
        if (typeof hostApi.getContainerInfo === 'function') {
          var ci = hostApi.getContainerInfo();
          var cw = ci && (typeof ci.containerWidth === 'number' ? ci.containerWidth : ci.width);
          if (cw > 0) return Number(cw);
        }
      } catch (_) {}
      return 0;
    }

    function drainGlErrors(g) {
      if (!g || typeof g.getError !== 'function') return;
      for (var i = 0; i < 8; i++) {
        if (g.getError() === g.NO_ERROR) break;
      }
    }

    function compileShader(g, type, src) {
      var sh = g.createShader(type);
      if (!sh) return null;
      g.shaderSource(sh, src);
      g.compileShader(sh);
      if (typeof g.getShaderParameter === 'function' && !g.getShaderParameter(sh, g.COMPILE_STATUS)) {
        return null;
      }
      return sh;
    }

    function linkProgram(g, vsSrc, fsSrc) {
      var vs = compileShader(g, g.VERTEX_SHADER, vsSrc);
      var fs = compileShader(g, g.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      var prog = g.createProgram();
      if (!prog) return null;
      g.attachShader(prog, vs);
      g.attachShader(prog, fs);
      g.linkProgram(prog);
      if (typeof g.getProgramParameter === 'function' && !g.getProgramParameter(prog, g.LINK_STATUS)) {
        return null;
      }
      return prog;
    }

    function initGlPipeline(targetCanvas) {
      var attrs = { alpha: true, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: false };
      var kinds = ['webgl', 'webgl2', 'experimental-webgl'];
      for (var i = 0; i < kinds.length; i++) {
        var cand = null;
        try { cand = targetCanvas.getContext(kinds[i], attrs); } catch (_) { cand = null; }
        if (cand && typeof cand.clear === 'function' && typeof cand.createProgram === 'function') {
          gl = cand;
          glKind = kinds[i];
          break;
        }
      }
      if (!gl && root.__gl && typeof root.__gl.clear === 'function' && typeof root.__gl.createProgram === 'function') {
        gl = root.__gl;
        glKind = '__gl';
      }
      if (!gl) return false;

      recordScreenPixels(gl, targetCanvas);
      var gw = Number(gl.drawingBufferWidth || targetCanvas.width || 0);
      var gh = Number(gl.drawingBufferHeight || targetCanvas.height || 0);
      if (gw > 0 && gh > 0) gl.viewport(0, 0, gw, gh);
      gl.clearColor(0.043, 0.067, 0.125, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (typeof gl.flush === 'function') gl.flush();

      if (typeof gl.createVertexArray === 'function') {
        try {
          vao = gl.createVertexArray();
          if (vao) gl.bindVertexArray(vao);
        } catch (_) {
          vao = null;
        }
      }

      texProgram = linkProgram(
        gl,
        'attribute vec2 a_pos;\\nattribute vec2 a_uv;\\nvarying vec2 v_uv;\\nvoid main() {\\n  gl_Position = vec4(a_pos, 0.0, 1.0);\\n  v_uv = a_uv;\\n}',
        'precision mediump float;\\nuniform sampler2D u_tex;\\nvarying vec2 v_uv;\\nvoid main() {\\n  vec4 c = texture2D(u_tex, v_uv);\\n  gl_FragColor = vec4(c.rgb, 1.0);\\n}'
      );
      if (texProgram) {
        posLoc = gl.getAttribLocation(texProgram, 'a_pos');
        uvLoc = gl.getAttribLocation(texProgram, 'a_uv');
        uTexLoc = gl.getUniformLocation(texProgram, 'u_tex');
        quadBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
          -1,  1, 0, 0,
           1,  1, 1, 0,
          -1, -1, 0, 1,
          -1, -1, 0, 1,
           1,  1, 1, 0,
           1, -1, 1, 1
        ]), gl.STATIC_DRAW);
        glTex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, glTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      }

      colorProgram = linkProgram(
        gl,
        'attribute vec2 a_pos;\\nvoid main() {\\n  gl_Position = vec4(a_pos, 0.0, 1.0);\\n}',
        'precision mediump float;\\nuniform vec4 u_color;\\nvoid main() {\\n  gl_FragColor = u_color;\\n}'
      );
      if (colorProgram) {
        cPosLoc = gl.getAttribLocation(colorProgram, 'a_pos');
        cColorLoc = gl.getUniformLocation(colorProgram, 'u_color');
        cBuf = gl.createBuffer();
      }

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      return true;
    }

    function tryUpload(mode) {
      if (!gl || !glTex || !offCanvas || !offCtx) return false;
      var w = offCanvas.width | 0;
      var h = offCanvas.height | 0;
      if (w <= 0 || h <= 0) return false;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, glTex);
      var sameSize = (w === texW && h === texH);
      drainGlErrors(gl);
      try {
        if (mode === 'texCanvas') {
          if (typeof gl.texImage2D_canvas !== 'function') return false;
          if (sameSize && allowSubCanvas && typeof gl.texSubImage2D_canvas === 'function') {
            gl.texSubImage2D_canvas(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, offCtx);
            if (gl.getError() === gl.NO_ERROR) return true;
            allowSubCanvas = false;
            drainGlErrors(gl);
          }
          gl.texImage2D_canvas(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, offCtx);
          if (gl.getError() !== gl.NO_ERROR) return false;
          texW = w; texH = h;
          return true;
        }
        if (mode === 'getData') {
          if (typeof offCtx._getData !== 'function') return false;
          var raw = offCtx._getData();
          if (!raw || raw.byteLength < w * h * 4) return false;
          if (sameSize && typeof gl.texSubImage2D === 'function') {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
          } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, raw);
          }
          if (gl.getError() !== gl.NO_ERROR) return false;
          texW = w; texH = h;
          return true;
        }
        if (mode === 'texElem') {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, offCanvas);
          if (gl.getError() !== gl.NO_ERROR) return false;
          texW = w; texH = h;
          return true;
        }
        if (mode === 'imgData') {
          if (typeof offCtx.getImageData !== 'function') return false;
          var img = offCtx.getImageData(0, 0, w, h);
          if (!img || !img.data || img.data.byteLength < w * h * 4) return false;
          if (sameSize && typeof gl.texSubImage2D === 'function') {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, img.width, img.height, gl.RGBA, gl.UNSIGNED_BYTE, img.data);
          } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, img.width, img.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, img.data);
          }
          if (gl.getError() !== gl.NO_ERROR) return false;
          texW = img.width; texH = img.height;
          return true;
        }
      } catch (_) {
        drainGlErrors(gl);
        return false;
      }
      return false;
    }

    function probeUpload() {
      if (!gl || !texProgram || !offCanvas || !offCtx) {
        uploadMode = 'none';
        return;
      }
      var hasConsole = typeof console !== 'undefined' && console && typeof console.error === 'function';
      var origErr = hasConsole ? console.error : null;
      var candidates = ['texCanvas', 'getData', 'texElem', 'imgData'];
      for (var i = 0; i < candidates.length; i++) {
        var ok = false;
        if (hasConsole) { try { console.error = function () {}; } catch (_) {} }
        try {
          ok = tryUpload(candidates[i]);
        } finally {
          if (hasConsole) { try { console.error = origErr; } catch (_) {} }
        }
        if (ok) {
          uploadMode = candidates[i];
          return;
        }
      }
      uploadMode = 'none';
    }

    function drawFallbackRect(x1, y1, x2, y2, r, g, b, a) {
      if (!gl || !colorProgram || !cBuf || cPosLoc < 0) return;
      gl.useProgram(colorProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, cBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
        x1, y1, x2, y1, x1, y2,
        x1, y2, x2, y1, x2, y2
      ]), gl.STREAM_DRAW);
      gl.enableVertexAttribArray(cPosLoc);
      gl.vertexAttribPointer(cPosLoc, 2, gl.FLOAT, false, 0, 0);
      gl.uniform4f(cColorLoc, r, g, b, a);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    function present() {
      if (!active || !gl) return false;
      if (uploadMode === 'unprobed') probeUpload();
      frameSeq += 1;
      var gw = Number(gl.drawingBufferWidth || (rawScreenCanvas && rawScreenCanvas.width) || 0);
      var gh = Number(gl.drawingBufferHeight || (rawScreenCanvas && rawScreenCanvas.height) || 0);
      if (gw > 0 && gh > 0) {
        gl.viewport(0, 0, gw, gh);
        recordScreenPixels(gl, rawScreenCanvas);
      }
      if (vao && typeof gl.bindVertexArray === 'function') gl.bindVertexArray(vao);

      if (uploadMode !== 'none' && texProgram && quadBuf && tryUpload(uploadMode)) {
        gl.clearColor(0.043, 0.067, 0.125, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(texProgram);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, glTex);
        if (uTexLoc !== null && uTexLoc !== -1) gl.uniform1i(uTexLoc, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        if (posLoc >= 0) {
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
        }
        if (uvLoc >= 0) {
          gl.enableVertexAttribArray(uvLoc);
          gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      } else {
        gl.clearColor(0.05, 0.36, 0.34, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        drawFallbackRect(-0.85, 0.55, 0.85, 0.65, 0.98, 0.80, 0.08, 1.0);
        var scan = ((frameSeq % 90) / 90) * 1.4 - 0.85;
        drawFallbackRect(scan, -0.05, scan + 0.30, 0.05, 0.95, 0.98, 1.0, 1.0);
        drawFallbackRect(-0.85, -0.65, 0.85, -0.55, 0.96, 0.45, 0.71, 1.0);
      }
      if (typeof gl.flush === 'function') gl.flush();
      return true;
    }

    function ensureRafHooked() {
      var curGlobalRaf = typeof root.requestAnimationFrame === 'function' ? root.requestAnimationFrame : null;
      if (curGlobalRaf && curGlobalRaf !== wrappedGlobalRaf) {
        var baseGlobalRaf = curGlobalRaf;
        origGlobalRaf = baseGlobalRaf;
        wrappedGlobalRaf = function (cb) {
          if (typeof cb !== 'function') return baseGlobalRaf.call(root, cb);
          return baseGlobalRaf.call(root, function (ts) {
            try {
              return cb(ts);
            } finally {
              if (active) {
                try { present(); } catch (_) {}
              }
            }
          });
        };
        try {
          root.requestAnimationFrame = wrappedGlobalRaf;
        } catch (_) {
          wrappedGlobalRaf = null;
        }
      }
      var curHostRaf = hostApi !== root && typeof hostApi.requestAnimationFrame === 'function'
        ? hostApi.requestAnimationFrame
        : null;
      if (curHostRaf && curHostRaf !== wrappedGlobalRaf && curHostRaf !== wrappedHostRaf) {
        var baseHostRaf = curHostRaf;
        origHostRaf = baseHostRaf;
        wrappedHostRaf = function (cb) {
          if (typeof cb !== 'function') return baseHostRaf.call(hostApi, cb);
          return baseHostRaf.call(hostApi, function (ts) {
            try {
              return cb(ts);
            } finally {
              if (active) {
                try { present(); } catch (_) {}
              }
            }
          });
        };
        try {
          hostApi.requestAnimationFrame = wrappedHostRaf;
        } catch (_) {
          wrappedHostRaf = null;
        }
      }
    }

    function hookRaf() {
      ensureRafHooked();
      if (initialKickScheduled) return;
      initialKickScheduled = true;
      var kick = origGlobalRaf
        ? function (fn) { origGlobalRaf.call(root, fn); }
        : (origHostRaf
          ? function (fn) { origHostRaf.call(hostApi, fn); }
          : (typeof setTimeout === 'function' ? function (fn) { setTimeout(fn, 0); } : null));
      if (kick) {
        try { kick(function () { if (active && frameSeq === 0) present(); }); } catch (_) {}
      }
    }

    // Wrap rAF eagerly on bridge install so games caching sud.requestAnimationFrame before getContext('2d') still present every frame.
    ensureRafHooked();

    function isGlContextType(type) {
      return type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl' || type === 'experimental-webgl2';
    }

    function createOnScreenProxy(nativeCanvas) {
      rawScreenCanvas = nativeCanvas;
      var mode = 'pending'; // 'pending' | 'webgl' | 'proxy2d' | 'direct2d'
      var directCtx = null;
      var directGlIs2 = false;
      var pendingW = 0;
      var pendingH = 0;

      function currentTarget() {
        return mode === 'proxy2d' && offCanvas ? offCanvas : nativeCanvas;
      }

      var proxy = {
        getContext: function (type, attrs) {
          var normalized = typeof type === 'string' ? type.toLowerCase() : '';
          var isWebGl2 = normalized === 'webgl2' || normalized === 'experimental-webgl2';
          if (mode === 'proxy2d') return normalized === '2d' ? offCtx : null;
          if (mode === 'direct2d') return normalized === '2d' ? directCtx : null;
          if (mode === 'webgl') {
            return isGlContextType(normalized) && isWebGl2 === directGlIs2 ? directCtx : null;
          }

          if (isGlContextType(normalized)) {
            // Flush buffered pending dimensions into the native canvas before the GL probe so
            // width/height assigned ahead of getContext('webgl') are honored (pending -> webgl).
            var hadPendingW = pendingW > 0;
            var hadPendingH = pendingH > 0;
            var prevNativeW = nativeCanvas.width;
            var prevNativeH = nativeCanvas.height;
            if (hadPendingW) { try { nativeCanvas.width = pendingW; } catch (_) {} }
            if (hadPendingH) { try { nativeCanvas.height = pendingH; } catch (_) {} }
            var probedGl = nativeCanvas.getContext(type, attrs);
            if (probedGl) {
              pendingW = 0;
              pendingH = 0;
              mode = 'webgl';
              directCtx = probedGl;
              directGlIs2 = isWebGl2;
              if (typeof directCtx.clear === 'function') {
                recordScreenPixels(directCtx, nativeCanvas);
              }
            } else {
              // Failed probe (for example webgl2 before a webgl/2d fallback): undo the buffered
              // resize but keep pendingW/pendingH so the next probe or the 2d fallback still sees them.
              if (hadPendingW) { try { nativeCanvas.width = prevNativeW; } catch (_) {} }
              if (hadPendingH) { try { nativeCanvas.height = prevNativeH; } catch (_) {} }
            }
            return probedGl;
          }

          if (normalized === '2d') {
            var hasGl = false;
            try { hasGl = initGlPipeline(nativeCanvas); } catch (_) { hasGl = false; }
            if (hasGl) {
              offCanvas = origCreateCanvas.call(hostApi);
              var initW = pendingW > 0 ? pendingW : Math.max(1, Math.round(Number(nativeCanvas.width) || 390));
              var initH = pendingH > 0 ? pendingH : Math.max(1, Math.round(Number(nativeCanvas.height) || 844));
              try {
                offCanvas.width = initW;
                offCanvas.height = initH;
              } catch (_) {}
              offCtx = typeof offCanvas.getContext === 'function' ? offCanvas.getContext('2d') : null;
              if (!offCtx && typeof CanvasRenderingContext2D === 'function') {
                try { offCtx = new CanvasRenderingContext2D(initW, initH); } catch (_) {}
              }
              if (offCtx) {
                mode = 'proxy2d';
                active = true;
                hookRaf();
                return offCtx;
              }
            }
            mode = 'direct2d';
            if (pendingW > 0) { try { nativeCanvas.width = pendingW; } catch (_) {} }
            if (pendingH > 0) { try { nativeCanvas.height = pendingH; } catch (_) {} }
            directCtx = nativeCanvas.getContext(type, attrs);
            return directCtx;
          }

          return nativeCanvas.getContext(type, attrs);
        },
        toDataURL: function () {
          var t = currentTarget();
          return typeof t.toDataURL === 'function' ? t.toDataURL.apply(t, arguments) : '';
        },
        toTempFilePath: function () {
          var t = currentTarget();
          return typeof t.toTempFilePath === 'function' ? t.toTempFilePath.apply(t, arguments) : undefined;
        },
        toTempFilePathSync: function () {
          var t = currentTarget();
          return typeof t.toTempFilePathSync === 'function' ? t.toTempFilePathSync.apply(t, arguments) : '';
        }
      };

      Object.defineProperty(proxy, 'width', {
        enumerable: true,
        configurable: true,
        get: function () {
          if (mode === 'proxy2d' && offCanvas) return offCanvas.width;
          if (mode === 'pending' && pendingW > 0) return pendingW;
          return nativeCanvas.width;
        },
        set: function (val) {
          var n = Math.max(1, Math.round(Number(val) || 0));
          if (!(n > 0)) return;
          if (mode === 'pending') { pendingW = n; return; }
          if (mode === 'proxy2d' && offCanvas) {
            if (offCanvas.width !== n) { offCanvas.width = n; texW = 0; }
            return;
          }
          if (mode === 'direct2d') {
            try { nativeCanvas.width = n; } catch (_) {}
          }
          // Ignore writes in 'webgl' mode: SUD forbids resizing the on-screen WebGL canvas.
        }
      });

      Object.defineProperty(proxy, 'height', {
        enumerable: true,
        configurable: true,
        get: function () {
          if (mode === 'proxy2d' && offCanvas) return offCanvas.height;
          if (mode === 'pending' && pendingH > 0) return pendingH;
          return nativeCanvas.height;
        },
        set: function (val) {
          var n = Math.max(1, Math.round(Number(val) || 0));
          if (!(n > 0)) return;
          if (mode === 'pending') { pendingH = n; return; }
          if (mode === 'proxy2d' && offCanvas) {
            if (offCanvas.height !== n) { offCanvas.height = n; texH = 0; }
            return;
          }
          if (mode === 'direct2d') {
            try { nativeCanvas.height = n; } catch (_) {}
          }
        }
      });

      return proxy;
    }

    function wrappedCreateCanvas() {
      createdCount += 1;
      var nativeCanvas = origCreateCanvas.apply(hostApi, arguments);
      if (createdCount === 1 && nativeCanvas && typeof nativeCanvas.getContext === 'function') {
        return createOnScreenProxy(nativeCanvas);
      }
      return nativeCanvas;
    }

    var patchedCreateCanvas = false;
    try {
      hostApi.createCanvas = wrappedCreateCanvas;
      patchedCreateCanvas = hostApi.createCanvas === wrappedCreateCanvas;
    } catch (_) {}
    if (!patchedCreateCanvas) {
      try {
        Object.defineProperty(hostApi, 'createCanvas', {
          configurable: true,
          writable: true,
          value: wrappedCreateCanvas
        });
        patchedCreateCanvas = hostApi.createCanvas === wrappedCreateCanvas;
      } catch (_) {}
    }

    root.__OM_OPENPAAS_PRESENTER__ = {
      get active() { return active; },
      get patched() { return patchedCreateCanvas; },
      get glKind() { return glKind; },
      get uploadMode() { return uploadMode; },
      get frameCount() { return frameSeq; },
      createCanvas: wrappedCreateCanvas,
      present: present,
      getScreenPixels: function () {
        var sp = root.__OM_OPENPAAS_SCREEN_PX__;
        return sp ? { width: sp.width, height: sp.height } : null;
      },
      getTouchScale: function () {
        var sdk = resolveSdkGlobal();
        var vp = sdk ? sdk.device.getViewport() : null;
        if (!vp || !(vp.width > 0)) return 1;
        var rawW = readRawWindowWidth();
        if (rawW > 0) {
          var ratio = rawW / vp.width;
          if (ratio >= 1.25 && ratio <= 5) return ratio;
        }
        return 1;
      }
    };
  })();`;
}
