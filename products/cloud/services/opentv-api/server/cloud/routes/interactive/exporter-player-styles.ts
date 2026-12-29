/**
 * Standalone exported & cloud-shared player stylesheet.
 * Supports three responsive layouts:
 *   - cinema: desktop & landscape immersive framed theater
 *   - mobile-dock: 16:9 story on portrait phones (full-width unobstructed stage + thumb-zone deck below)
 *   - mobile-portrait: 9:16 story on portrait phones (edge-to-edge vertical drama with touch overlay)
 */
export const EXPORTER_PLAYER_STYLES = `
:root{
  --od-bg:#09090b;--od-chrome:#121215;--od-panel:#1a1a1f;--od-card:#232329;--od-hover:#2d2d35;
  --od-border:rgba(255,255,255,.11);--od-border-strong:rgba(255,255,255,.28);
  --od-strong:#ffffff;--od-text:#ededf0;--od-muted:#a3a3ad;--od-dim:#787882;
  --od-action:#ffffff;--od-on-action:#111114;--od-success:#75ff77;--od-danger:#ff5c5c;
  --od-radius-sm:8px;--od-radius-md:10px;--od-radius-lg:14px;--od-radius-pill:9999px;
  --od-font:"Albert Sans","PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif;
  --od-mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Consolas,monospace;
  --safe-t:env(safe-area-inset-top,0px);--safe-b:env(safe-area-inset-bottom,0px);
  --safe-l:env(safe-area-inset-left,0px);--safe-r:env(safe-area-inset-right,0px)
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;overscroll-behavior:none;background:var(--od-bg);color:var(--od-text);font:13.5px/1.45 var(--od-font);-webkit-font-smoothing:antialiased;user-select:none;-webkit-user-select:none}
body{display:flex;align-items:center;justify-content:center}
main{width:100%;height:100vh;height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:8px;padding:calc(6px + var(--safe-t)) calc(14px + var(--safe-r)) calc(8px + var(--safe-b)) calc(14px + var(--safe-l));overflow:hidden}
header{display:flex;align-items:center;gap:8px;width:100%;max-width:1280px;flex-shrink:0;padding:4px 0 6px;border-bottom:1px solid rgba(255,255,255,.07);font-size:13px}
.head-bar{display:flex;align-items:center;gap:8px;flex:1;min-width:0}
header strong{margin-right:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--od-strong);font-weight:600;letter-spacing:-.01em}
header .scene-sep{color:var(--od-dim);font-weight:400;margin:0 6px}
header .scene-name{color:var(--od-muted);font-weight:400;font-size:12.5px}
#hud{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
#hud:empty{display:none}
.hud-pill{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 10px;border-radius:var(--od-radius-pill);background:rgba(255,255,255,.06);border:1px solid var(--od-border);color:var(--od-text);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;flex-shrink:0}
.hud-pill[data-on="true"] .hud-dot{width:6px;height:6px;border-radius:50%;background:var(--od-success);flex-shrink:0}
.hud-pill[data-on="false"]{color:var(--od-dim);background:transparent;border-color:rgba(255,255,255,.07)}
button{font:inherit;color:var(--od-text);background:rgba(255,255,255,.06);border:1px solid var(--od-border);border-radius:var(--od-radius-md);padding:0 12px;cursor:pointer;min-height:32px;display:inline-flex;align-items:center;justify-content:center;gap:6px;touch-action:manipulation;transition:background .15s ease,border-color .15s ease,color .15s ease,transform .1s ease}
button:active:not(:disabled){transform:scale(.975)}
button:focus-visible{background:rgba(255,255,255,.12);border-color:var(--od-border-strong);color:var(--od-strong);outline:none}
button:disabled{opacity:.36;cursor:not-allowed}
button.btn-primary{background:var(--od-action);color:var(--od-on-action);border-color:var(--od-action);font-weight:600}
button.btn-primary:focus-visible{background:#e6e6e6;border-color:#e6e6e6;color:var(--od-on-action)}
header button{font-size:12px;min-height:30px;padding:0 10px;border-radius:var(--od-radius-pill);color:var(--od-text);white-space:nowrap;flex-shrink:0}
header button[data-muted="true"]{color:var(--od-strong);border-color:var(--od-border-strong);background:rgba(255,255,255,.13)}
footer{display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap;width:100%;max-width:1280px;flex-shrink:0;min-height:34px;font-size:12px}
footer button{background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.08);color:var(--od-muted);min-height:32px;padding:0 12px;border-radius:var(--od-radius-pill);font-size:12px}
#time{font-variant-numeric:tabular-nums;color:var(--od-muted);font-size:12px;margin-left:2px}
#time:empty{display:none}
@media (hover:hover){
  button:hover:not(:disabled){background:rgba(255,255,255,.12);border-color:var(--od-border-strong);color:var(--od-strong)}
  button.btn-primary:hover:not(:disabled){background:#e8e8ec;border-color:#e8e8ec;color:var(--od-on-action)}
  footer button:hover:not(:disabled){background:rgba(255,255,255,.10);color:var(--od-strong)}
  #prompt > button:hover:not(:disabled){background:rgba(40,40,48,.94);border-color:rgba(255,255,255,.45)}
  .pin:hover:not(:disabled),.prop:hover:not(:disabled){background:rgba(255,255,255,.94);color:var(--od-on-action);border-color:#fff}
  .pin:hover:not(:disabled):before{background:var(--od-on-action)}
}
#stage{position:relative;isolation:isolate;container-type:size;container-name:stage;background:#0e0e11;overflow:hidden;flex-shrink:0;border-radius:var(--od-radius-lg);box-shadow:0 20px 60px rgba(0,0,0,.72),0 0 0 1px rgba(255,255,255,.08)}
#stage img,#stage video{width:100%;height:100%;object-fit:contain;position:absolute;inset:0;z-index:-1}
#stage video{transition:opacity .18s ease}
#stage video[data-ready="false"]{opacity:0}
#loading{position:absolute;top:12px;right:12px;z-index:4;display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:var(--od-radius-pill);background:rgba(14,14,18,.78);border:1px solid var(--od-border);color:var(--od-muted);font-size:11.5px;backdrop-filter:blur(10px);pointer-events:none}
#loading:before{content:"";width:11px;height:11px;border-radius:50%;border:2px solid rgba(255,255,255,.22);border-top-color:#fff;animation:od-spin .75s linear infinite}
@keyframes od-spin{to{transform:rotate(360deg)}}
#unmuteFab{position:absolute;top:12px;left:12px;z-index:4;min-height:34px;padding:0 12px;border-radius:var(--od-radius-pill);background:rgba(14,14,18,.82);border:1px solid rgba(255,255,255,.28);color:#fff;font-size:12px;font-weight:500;backdrop-filter:blur(12px);box-shadow:0 6px 20px rgba(0,0,0,.45)}
#subtitle,#feedback{position:absolute;text-align:center;left:5%;width:90%;pointer-events:none;white-space:pre-line}
#subtitle{bottom:16px;font-size:clamp(13.5px,1.7vw,17px);line-height:1.5;color:var(--od-strong);text-shadow:0 1px 10px rgba(0,0,0,.95),0 0 2px rgba(0,0,0,.9);padding:4px 10px}
#subtitle:empty,#feedback:empty{display:none}
#feedback{top:10px;left:50%;width:auto;max-width:88%;transform:translateX(-50%);padding:5px 12px;border-radius:var(--od-radius-pill);background:rgba(18,18,22,.84);border:1px solid rgba(117,255,119,.35);color:#d7ffd8;font-size:12px;font-weight:500;backdrop-filter:blur(12px);z-index:4;transition:opacity .25s ease}
#feedback[data-faded="true"]{opacity:0}
#countdown{display:flex;align-items:center;gap:8px;width:min(100%,420px);flex-shrink:0}
#countdown .cd-track{flex:1;height:4px;border-radius:var(--od-radius-pill);background:rgba(255,255,255,.16);overflow:hidden}
#cdFill{height:100%;width:100%;background:var(--od-strong);border-radius:var(--od-radius-pill);transition:background .2s ease}
#cdText{font:600 11.5px/1 var(--od-mono);color:var(--od-muted);font-variant-numeric:tabular-nums;min-width:34px;text-align:right}
#countdown[data-urgent="true"] #cdFill{background:var(--od-danger)}
#countdown[data-urgent="true"] #cdText{color:var(--od-danger)}
#prompt{position:absolute;inset:auto 0 0 0;min-height:0;max-height:60%;background:linear-gradient(to top,rgba(9,9,11,.95) 0%,rgba(9,9,11,.74) 62%,rgba(9,9,11,0) 100%);display:flex;flex-direction:column;gap:8px;align-items:center;justify-content:safe flex-end;padding:34px 14px 14px;overflow-y:auto;-webkit-overflow-scrolling:touch}
#prompt:empty,#tree[hidden],[hidden]{display:none!important}
#prompt .ending-meta{display:flex;flex-direction:column;align-items:center;gap:5px;text-align:center;max-width:min(100%,440px);margin-bottom:4px}
#prompt .ending-tag{display:inline-flex;align-items:center;height:21px;padding:0 10px;border-radius:var(--od-radius-pill);background:rgba(255,255,255,.13);border:1px solid rgba(255,255,255,.22);color:var(--od-strong);font-size:11px;font-weight:600;letter-spacing:.03em}
#prompt .ending-title{font-size:17px;font-weight:700;color:var(--od-strong);letter-spacing:-.01em}
#prompt .ending-summary{font-size:13px;line-height:1.5;color:var(--od-muted)}
#prompt .ending-progress{font-size:11.5px;color:var(--od-muted);font-variant-numeric:tabular-nums}
#prompt .prompt-actions{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;width:min(100%,380px)}
#prompt .prompt-actions button{flex:1 1 130px;min-height:42px;font-size:13.5px}
#prompt[data-kind="title"]{gap:16px;padding:38px 18px 22px}
#prompt .title-meta{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;max-width:min(100%,440px)}
#prompt .title-heading{font-size:21px;font-weight:700;color:var(--od-strong);letter-spacing:-.015em;line-height:1.3}
#prompt .title-desc{font-size:13.5px;line-height:1.58;color:var(--od-muted);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
#prompt > button#startBtn{width:min(100%,280px);min-height:50px;padding:0 24px;justify-content:center;text-align:center;border-radius:var(--od-radius-pill);background:var(--od-action);color:var(--od-on-action);border-color:var(--od-action);font-size:15.5px;font-weight:700;box-shadow:0 10px 30px rgba(0,0,0,.5)}
main[data-status="title"] header,main[data-status="title"] footer,main[data-status="title"] progress{display:none!important}
main[data-status="title"][data-layout="cinema"]{justify-content:center}
main[data-status="title"][data-layout="mobile-dock"]{padding-top:var(--safe-t)}
main[data-status="title"][data-layout="mobile-dock"] #deck{justify-content:center;padding:24px 20px calc(60px + var(--safe-b))}
main[data-status="title"][data-layout="mobile-dock"] #deck #prompt{align-items:center;gap:18px}
main[data-status="title"][data-layout="mobile-dock"] #deck #prompt > button#startBtn{width:100%;max-width:340px;background:var(--od-action);color:var(--od-on-action);border-color:var(--od-action)}
#prompt > button{width:min(100%,420px);min-height:44px;padding:9px 14px;justify-content:flex-start;text-align:left;background:rgba(20,20,25,.84);border:1px solid rgba(255,255,255,.18);border-radius:12px;backdrop-filter:blur(14px);font-size:13.5px;line-height:1.4;flex-shrink:0}
#prompt > button#qte{position:relative;overflow:hidden;width:min(100%,360px);min-height:56px;padding:12px 18px;justify-content:center;text-align:center;background:var(--od-action);color:var(--od-on-action);border-color:var(--od-action);font-size:15px;font-weight:700;border-radius:var(--od-radius-lg);box-shadow:0 0 0 4px rgba(255,255,255,.18)}
#prompt > button#qte:before{content:"";position:absolute;inset:0 auto 0 0;width:var(--qte-pct,0%);background:rgba(117,255,119,.35);pointer-events:none;transition:width .08s ease}
#prompt > button#qte:active{transform:scale(.95)}
#prompt .choice-key{display:inline-grid;place-items:center;width:20px;height:20px;border-radius:6px;background:rgba(255,255,255,.10);border:1px solid rgba(255,255,255,.15);font:600 10.5px/1 var(--od-mono);color:var(--od-muted);flex-shrink:0}
#prompt .choice-lock{margin-left:auto;padding-left:8px;font-size:11px;color:var(--od-dim);flex-shrink:0}
@container stage (min-width:580px){
  main[data-layout="cinema"] #prompt[data-kind="choices"]{flex-direction:row;flex-wrap:wrap;justify-content:center;align-items:stretch;padding:30px 20px 16px;gap:8px}
  main[data-layout="cinema"] #prompt[data-kind="choices"] > #countdown{flex:1 0 100%;max-width:560px;margin:0 auto 2px}
  main[data-layout="cinema"] #prompt[data-kind="choices"] > button{width:auto;min-width:170px;max-width:300px;flex:0 1 auto}
}
#quick:empty,#quick:has(#prompt:empty){display:none}
#quick{width:100%;display:flex;justify-content:center}
#quick #prompt{position:static;min-height:0;max-height:none;flex-direction:row;flex-wrap:wrap;justify-content:center;padding:0;background:none;gap:6px}
#quick #prompt > button{width:auto;min-height:32px;padding:4px 11px;font-size:12px;background:rgba(255,255,255,.05);border-color:rgba(255,255,255,.10);color:var(--od-muted);border-radius:var(--od-radius-pill)}
#spots[data-mode]{position:absolute;inset:0;user-select:none;background:linear-gradient(to bottom,rgba(9,9,11,.42) 0%,transparent 22%,transparent 76%,rgba(9,9,11,.42) 100%)}
#spots[data-mode=character_walk]{cursor:crosshair}
.instruction{position:absolute;top:10px;left:50%;transform:translateX(-50%);width:max-content;max-width:92%;padding:5px 12px;border-radius:var(--od-radius-pill);background:rgba(16,16,20,.82);border:1px solid var(--od-border);color:var(--od-strong);pointer-events:none;font-size:12px;text-align:center;backdrop-filter:blur(12px)}
.anchor{position:absolute;transform:translate(calc(var(--ax,50) * -1%),-50%);text-align:center}
.pin{font-size:12.5px;width:max-content;max-width:min(82%,240px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:6px 12px;border:1px solid rgba(255,255,255,.28);border-radius:var(--od-radius-pill);background:rgba(16,16,20,.82);color:var(--od-strong);box-shadow:0 6px 20px rgba(0,0,0,.5);backdrop-filter:blur(12px);min-height:36px}
.pin:before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--od-strong);box-shadow:0 0 0 4px rgba(255,255,255,.22);margin-right:3px;flex-shrink:0;animation:od-pulse 1.8s ease-out infinite}
@keyframes od-pulse{0%{box-shadow:0 0 0 0 rgba(255,255,255,.45)}70%{box-shadow:0 0 0 7px rgba(255,255,255,0)}100%{box-shadow:0 0 0 0 rgba(255,255,255,0)}}
.prop-tray{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;width:100%;max-width:760px}
#spots .prop-tray{position:absolute;inset:auto 12px 12px 12px;margin:0 auto}
.prop{position:relative;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:3px;width:100%;min-height:54px;padding:8px 11px;text-align:left;cursor:grab;touch-action:none;white-space:normal;border:1px solid rgba(255,255,255,.22);border-radius:var(--od-radius-md);background:rgba(20,20,26,.88);color:var(--od-strong);box-shadow:0 6px 20px rgba(0,0,0,.45);backdrop-filter:blur(12px);font-size:12.5px;line-height:1.35}
.prop strong{font-weight:600;color:var(--od-strong);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.prop small{display:block;color:var(--od-muted);font-size:11px;line-height:1.3}
.prop.dragging{position:fixed;z-index:40;width:min(220px,68vw);cursor:grabbing;border-color:#fff;background:rgba(32,32,40,.96);box-shadow:0 16px 40px rgba(0,0,0,.68);transform:translate(-50%,-82%) scale(1.04);transition:none}
.drop{border:2px dashed rgba(255,255,255,.68);background:rgba(16,16,22,.62);border-radius:50%;display:grid;place-items:center;width:clamp(80px,18%,124px);aspect-ratio:1;padding:8px;font-size:12px;font-weight:600;color:var(--od-strong);pointer-events:none;backdrop-filter:blur(8px);box-shadow:0 0 0 6px rgba(255,255,255,.08);transition:transform .15s ease,background .15s ease,border-color .15s ease}
.drop.over,.pin.near{border-color:#fff;background:rgba(255,255,255,.28);color:#fff;transform:translate(calc(var(--ax,50) * -1%),-50%) scale(1.1)}
.actor{pointer-events:none;color:#fff;text-shadow:0 1px 4px rgba(0,0,0,.9);font-size:12px;white-space:nowrap}
.actor:before{content:attr(data-avatar);display:block;color:var(--accent,#fff);font-size:28px;line-height:1.1}
.actor meter:not([hidden]){display:block;width:48px;margin:auto;accent-color:#fff}
#stage:has(#spots[data-mode]) :is(#subtitle,#feedback),#stage:has(#prompt:not(:empty)) #subtitle{display:none}
#deck{display:none;width:100%;flex:1;min-height:0;flex-direction:column;align-items:center;gap:10px;padding:12px 14px 8px;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
.deck-card{width:100%;max-width:520px;display:flex;flex-direction:column;gap:6px;padding:12px 14px;border-radius:var(--od-radius-lg);background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08)}
.deck-scene{font-size:11.5px;color:var(--od-muted);font-weight:500;letter-spacing:.01em}
.deck-sub{font-size:15px;line-height:1.6;color:var(--od-strong);white-space:pre-line}
.deck-hint{width:100%;max-width:520px;font-size:12.5px;color:var(--od-muted);text-align:center;line-height:1.45}
#tree{position:fixed;inset:0;z-index:30;background:rgba(9,9,11,.95);backdrop-filter:blur(18px);display:flex;flex-direction:column;gap:8px;align-items:center;justify-content:safe flex-start;padding:calc(16px + var(--safe-t)) calc(14px + var(--safe-r)) calc(20px + var(--safe-b)) calc(14px + var(--safe-l));overflow-y:auto;-webkit-overflow-scrolling:touch}
#tree .tree-head{display:flex;align-items:center;justify-content:space-between;gap:10px;width:min(100%,440px);padding-bottom:10px;border-bottom:1px solid var(--od-border);font-size:13px;color:var(--od-muted)}
#tree button{width:min(100%,440px);min-height:44px;padding:8px 14px;justify-content:flex-start;text-align:left;background:var(--od-panel);border-color:var(--od-border);font-size:13.5px;flex-shrink:0}
#tree button.btn-primary{justify-content:center;background:var(--od-action);color:var(--od-on-action);border-color:var(--od-action);font-weight:600}
#tree button[aria-current=true]{border-color:var(--od-strong);background:var(--od-card);color:var(--od-strong);font-weight:600}
#play{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:4;min-height:48px;padding:0 24px;border-radius:var(--od-radius-pill);background:rgba(255,255,255,.94);border:1px solid #fff;color:var(--od-on-action);font-size:15px;font-weight:700;box-shadow:0 12px 34px rgba(0,0,0,.62);white-space:nowrap}
.spot{position:absolute;min-width:46px;min-height:46px;background:rgba(16,16,22,.78);border:1.5px solid rgba(255,255,255,.6);border-radius:var(--od-radius-md);padding:6px 10px;backdrop-filter:blur(8px);font-size:13px;font-weight:500}
progress{width:100%;height:2.5px;position:absolute;bottom:0;left:0;border:none;background:rgba(255,255,255,.14);appearance:none}
progress::-webkit-progress-bar{background:rgba(255,255,255,.14)}
progress::-webkit-progress-value{background:rgba(255,255,255,.9)}
progress::-moz-progress-bar{background:rgba(255,255,255,.9)}

main[data-layout="mobile-dock"]{padding:calc(6px + var(--safe-t)) 0 calc(8px + var(--safe-b));gap:0}
main[data-layout="mobile-dock"] header{flex-direction:column;align-items:stretch;gap:6px;padding:4px calc(12px + var(--safe-r)) 8px calc(12px + var(--safe-l));border-bottom:1px solid rgba(255,255,255,.07)}
main[data-layout="mobile-dock"] header .scene-sep,main[data-layout="mobile-dock"] header .scene-name{display:none}
main[data-layout="mobile-dock"] #hud{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;padding-bottom:1px}
main[data-layout="mobile-dock"] #hud::-webkit-scrollbar{display:none}
main[data-layout="mobile-dock"] #stage{border-radius:0;box-shadow:0 8px 28px rgba(0,0,0,.55)}
main[data-layout="mobile-dock"] #subtitle{display:none}
main[data-layout="mobile-dock"] #deck{display:flex}
main[data-layout="mobile-dock"] #deck #prompt{position:static;inset:auto;width:100%;max-width:520px;max-height:none;padding:0;background:none;overflow:visible;justify-content:flex-start;gap:9px}
main[data-layout="mobile-dock"] #deck #prompt > button{width:100%;max-width:none;min-height:48px;padding:11px 14px;font-size:14.5px;background:var(--od-panel);border-color:rgba(255,255,255,.14);backdrop-filter:none}
main[data-layout="mobile-dock"] #deck #prompt > button#qte{min-height:60px;font-size:16px}
main[data-layout="mobile-dock"] #deck .prop-tray{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;max-width:520px}
main[data-layout="mobile-dock"] #deck .prop{min-height:74px;padding:10px 12px;background:var(--od-panel);border-color:rgba(255,255,255,.16);backdrop-filter:none;font-size:13.5px}
main[data-layout="mobile-dock"] footer{padding:8px calc(12px + var(--safe-r)) 2px calc(12px + var(--safe-l));border-top:1px solid rgba(255,255,255,.07);gap:8px}
main[data-layout="mobile-dock"] footer button{flex:1 1 0;min-height:38px;font-size:12.5px}
main[data-shared="true"][data-layout="mobile-dock"] footer,main[data-shared="true"][data-layout="mobile-portrait"] footer{padding-bottom:calc(52px + var(--safe-b))}
main[data-layout="mobile-dock"] #prompt .choice-key,main[data-layout="mobile-portrait"] #prompt .choice-key{display:none}

main[data-layout="mobile-portrait"]{padding:calc(6px + var(--safe-t)) calc(8px + var(--safe-r)) calc(8px + var(--safe-b)) calc(8px + var(--safe-l));gap:6px}
main[data-layout="mobile-portrait"] header{flex-direction:column;align-items:stretch;gap:5px;padding:2px 4px 6px}
main[data-layout="mobile-portrait"] header .scene-sep,main[data-layout="mobile-portrait"] header .scene-name{display:none}
main[data-layout="mobile-portrait"] #hud{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}
main[data-layout="mobile-portrait"] #hud::-webkit-scrollbar{display:none}
main[data-layout="mobile-portrait"] #prompt{max-height:64%;padding:32px 12px 14px;gap:8px}
main[data-layout="mobile-portrait"] #prompt > button{min-height:48px;font-size:14px}
main[data-layout="mobile-portrait"] #spots .prop-tray{grid-template-columns:repeat(2,minmax(0,1fr));inset:auto 10px 12px 10px}
main[data-layout="mobile-portrait"] footer{gap:6px}
main[data-layout="mobile-portrait"] footer button{min-height:36px}

@media (max-width:640px){
  header button{min-height:34px;padding:0 11px;font-size:12px}
  .pin{min-height:42px;font-size:12.5px;padding:6px 12px}
}
@media (pointer:coarse){
  #prompt .choice-key{display:none}
}
@media (max-height:500px) and (orientation:landscape){
  main{gap:4px;padding:4px calc(10px + var(--safe-r)) 4px calc(10px + var(--safe-l))}
  header{padding:2px 0;min-height:32px}
  footer{min-height:30px;gap:4px}
  footer button{min-height:28px;padding:0 10px}
}
@media (prefers-reduced-motion:reduce){
  *{animation:none!important;transition:none!important}
}
`.trim();
