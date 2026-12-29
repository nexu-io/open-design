/** Pure injected runtime for authoritative OD bridge v2 (0f1af0906e).
 * No credentials, comment bodies or network. Guards and palette are generated.
 * Vela-only mailto intent is bounded and read-only; only the host can ask the
 * user to choose a clipboard/external-app action. OD v2 remains unchanged. */
export const SHARE_VIEWER_BRIDGE_RUNTIME_REVISION = 31;
export const SHARE_VIEWER_BRIDGE_RUNTIME_BODY = String.raw`
(function(parse) {
 "use strict";
 var nonce=null, available=false, enabled=false, layer=null, pendingMailto=null;
 var commentCursorStyle=null;
 function clearCursor(){if(commentCursorStyle)commentCursorStyle.remove();commentCursorStyle=null;}
 function updateCursor(){
   if(!enabled){clearCursor();return;}
   if(commentCursorStyle)return;
   // Same 28px silhouette and bottom-left 4px corner as canvas avatar pins,
   // but a fixed blue swatch: no initial, author color or external image.
   // Temporary stylesheet only: Browse/re-init/failure restores authored cursors.
   var svg='<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><path fill="#1677FF" d="M14 0A14 14 0 0 1 28 14A14 14 0 0 1 14 28H4A4 4 0 0 1 0 24V14A14 14 0 0 1 14 0Z"/></svg>';
   commentCursorStyle=document.createElement('style');commentCursorStyle.setAttribute('data-share-bridge-ui','comment-cursor');
   commentCursorStyle.textContent='@layer vela-comment-cursor {'+
     'html,body,body *{cursor:url("data:image/svg+xml,'+encodeURIComponent(svg)+'") 4 27, crosshair !important;}'+
     'input:not([type]),input[type="text"],input[type="search"],input[type="email"],input[type="url"],input[type="tel"],input[type="password"],input[type="number"],textarea,[role="textbox"],[role="textbox"] *,[contenteditable]:not([contenteditable="false"]),[contenteditable]:not([contenteditable="false"]) *{cursor:text !important;}'+
     '[data-share-bridge-ui],[data-share-bridge-ui] *{cursor:default !important;}[data-share-comment-pin]{cursor:pointer !important;}}';
   (document.head || document.documentElement).appendChild(commentCursorStyle);
 }
 addEventListener('pagehide',clearCursor);
 // Hover follows the pointer; the select box follows 'selected' only (rev 7).
 var hoverBox=null, hoverNode=null, selectBox=null, selectNode=null, pointer=null, anchorError=null;
 var pins=[], selected=null, scheduled=false, lastGeometry=null, trayScroll=0;
 var pendingPins=null, pinFloor=0, outputTimer=null, pendingReady=false;
 // Per-receiver serialized FIFO, including the active handler: 128 / 4 MiB.
 // This bounds UTF-8 payloads, not JS heap (UTF-16 strings + bounded records).
 var ingress=[], ingressBytes=0, inputTimer=null, handling=null, receiving=false, failed=false, failedNonce=null, busyNotice=null;
 function clearIngress(){if(inputTimer!==null)clearTimeout(inputTimer);inputTimer=null;ingress=[];ingressBytes=0;}
 function failIngress(){
   clearIngress();if(!failed)failedNonce=nonce;failed=true;nonce=null;enabled=false;pendingPins=null;pageGroups=null;pageEpoch=null;pendingReady=false;
   clearCursor();
   if(outputTimer!==null)clearTimeout(outputTimer);outputTimer=null;
   selected=null;lastGeometry=null;clearHover();clearSelect();
   if(!busyNotice && document.body){
     busyNotice=document.createElement('div');busyNotice.setAttribute('data-share-bridge-ui','busy');
     busyNotice.setAttribute('role','alert');busyNotice.setAttribute('aria-live','assertive');
     busyNotice.style.cssText='position:fixed;left:16px;right:16px;top:16px;padding:12px;background:#fff;color:#991b1b;z-index:2147483647';
     busyNotice.textContent='同步繁忙，请稍后重试。';document.body.appendChild(busyNotice);
   }
 }
 function drainIngress(){
   if(receiving)return;receiving=true;
   try{
     while(ingress.length){
       if(!budget('incoming')){
         var time=performance.now();if(!Number.isFinite(time)||time<rates.incoming.start){failIngress();break;}
         if(inputTimer===null)inputTimer=setTimeout(function(){inputTimer=null;drainIngress();},Math.max(0,rates.incoming.start+1000-time));
         break;
       }
       handling=ingress.shift();ingressBytes-=handling.bytes;
       try{processIncoming(handling.data);}catch(_){failIngress();}finally{handling=null;}
     }
     if(!ingress.length && inputTimer!==null){clearTimeout(inputTimer);inputTimer=null;}
   }finally{receiving=false;}
 }
 var buttons=new Map(), lastHiddenIds=null, currentSurface=null, pageGroups=null, pageEpoch=null;
 var rates={incoming:{start:performance.now(),count:0},outgoing:{start:performance.now(),count:0}};
 function budget(direction) {
   var now=performance.now(), rate=rates[direction];
   if (!Number.isFinite(now) || now<rate.start) return false;
   if(now-rate.start>=1000){rate.start=now;rate.count=0;}
   if(rate.count>=SHARE_BRIDGE_LIMITS.messagesPerSecond)return false;
   rate.count++;return true;
 }
 function deferOutput(){
   if(outputTimer!==null || !nonce)return;
   var identity=nonce;
   outputTimer=setTimeout(function(){outputTimer=null;if(nonce!==identity)return;if(pendingReady){pendingReady=!emit('share:ready',{});if(pendingReady)deferOutput();}reportCanvasTheme();if(available){reportHiddenPages();geometry();}}, Math.max(0,rates.outgoing.start+1000-performance.now()));
 }
 function byteFits(data){
   var bytes=0;for(var char of data){var point=char.codePointAt(0);bytes+=point<=0x7f?1:point<=0x7ff?2:point<=0xffff?3:4;}
   return bytes<=SHARE_BRIDGE_LIMITS.messageMaxBytes;
 }
 function emit(type,payload) {
   if(!nonce) return false;
   var data=JSON.stringify({version:contract.SHARE_VIEWER_BRIDGE_VERSION,type:type,nonce:nonce,payload:payload});
   if(!parse(data)||!budget('outgoing')) return false;
   parent.postMessage(data,'*'); return true;
 }
 // Sample authored CSS backgrounds beneath the floating controls. Composite
 // transparent ancestors over the browser's white canvas; never use OS theme.
 // Images/gradients retain their authored fallback background color.
 var lastCanvasTheme=null;
 function reportCanvasTheme(){
   // Layout-free DOM consumers do not implement hit testing. Theme is an
   // optional presentation capability and must never disable comments.
   if(!nonce || pendingReady || !document.body || typeof document.elementsFromPoint!=='function')return;
   var node=document.elementsFromPoint(Math.max(0,innerWidth-54),28).find(function(el){return !internal(el);}) || document.body;
   // A zero-height body can still paint the viewport via CSS background
   // propagation, while hit-testing returns html instead of body.
   if(node===document.documentElement && getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)')node=document.body;
   var colors=[];
   for(var el=node;el;el=el.parentElement){
     var color=getComputedStyle(el).backgroundColor;
     var match=color.match(/^rgba?\(([^)]+)\)$/);
     if(match){var parts=match[1].split(',').map(Number);if(parts.length===3)parts.push(1);if(parts.length===4 && parts.every(Number.isFinite))colors.push(parts);}
   }
   var rgb=[255,255,255];
   for(var i=colors.length-1;i>=0;i--){var c=colors[i];for(var j=0;j<3;j++)rgb[j]=c[j]*c[3]+rgb[j]*(1-c[3]);}
   var linear=rgb.map(function(v){v/=255;return v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4);});
   var theme=linear[0]*0.2126+linear[1]*0.7152+linear[2]*0.0722<0.179?'dark':'light';
   if(theme===lastCanvasTheme)return;
   if(!budget('outgoing')){deferOutput();return;}
   parent.postMessage(JSON.stringify({version:contract.SHARE_VIEWER_BRIDGE_VERSION,type:'vela:canvas-theme',nonce:nonce,payload:{theme:theme}}),'*');
   lastCanvasTheme=theme;
 }
 function proposeMailto(href){
   if(!nonce || !budget('outgoing'))return;
   parent.postMessage(JSON.stringify({version:contract.SHARE_VIEWER_BRIDGE_VERSION,
     type:'vela:mailto',nonce:nonce,payload:{url:href}}),'*');
 }
 function internal(node){return node instanceof Element && !!node.closest('[data-share-bridge-ui]');}
 function rectFor(node){
   // Closed details can retain non-zero descendant rects in Chromium. Only
   // their first summary subtree is rendered; stale geometry is not a target.
   for(var child=node,parent=node.parentElement;parent;child=parent,parent=parent.parentElement){
     if(parent.localName==='details' && !parent.open){
       var summary=Array.from(parent.children).find(function(el){return el.localName==='summary';});
       if(child!==summary)return null;
     }
   }
   var r=node.getBoundingClientRect();
   var rect={left:r.left,top:r.top,width:r.width,height:r.height,viewportWidth:innerWidth,viewportHeight:innerHeight};
   return contract.isShareBridgeViewportRect(rect)?rect:null;
 }
 // Comment-only identity: never reuse tool IDs or infer identity from content.
 // Count across the whole document before visibility filtering: hidden copies
 // are still ambiguous. UUIDs are kept verbatim in all three representations.
 function commentSelector(id){return '[data-od-comment-id="'+id+'"]';}
 function commentNode(id){
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return null;
   var nodes=document.querySelectorAll(commentSelector(id));
   return nodes.length===1 && !internal(nodes[0])?nodes[0]:null;
 }
 function describe(node,legacy){
   var id=node.getAttribute('data-od-id'),selector;
   if(!legacy && node.hasAttribute('data-od-comment-id')){
     var commentId=node.getAttribute('data-od-comment-id');
     if(commentNode(commentId)!==node)return null;
     id='cmt:'+commentId;selector=commentSelector(commentId);
   }
   else if(id) selector='[data-od-id="'+CSS.escape(id)+'"]';
   else if((id=node.getAttribute('data-screen-label'))) selector='[data-screen-label="'+CSS.escape(id)+'"]';
   else {
     var path=[],cursor=node;
     while(cursor && cursor!==document.body){
       if(!cursor.parentElement)return null;
       var index=1,sibling=cursor.previousElementSibling;
       while(sibling){if(sibling.localName===cursor.localName)index++;sibling=sibling.previousElementSibling;}
       path.unshift(cursor.localName+':nth-of-type('+index+')');
       cursor=cursor.parentElement;
     }
     if(cursor!==document.body)return null;
     selector='body'+(path.length?' > '+path.join(' > '):'');id='dom:'+selector;
   }
   return {elementId:id,selector:selector,htmlHint:'<'+node.localName+'>'+(node.textContent||'').slice(0,160)};
 }
 function visibleMatches(selector){
   try{
     return Array.from(document.querySelectorAll(selector)).filter(function(node){
       if(internal(node))return false;var r=rectFor(node);return !!r && r.width>0 && r.height>0;
     });
   }catch(_){return [];}
 }
 function targetFor(anchor){
   // Attribute names claim the namespace, not quoted legacy ID/label values.
   var selectorNames=anchor.selector.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,'');
   // Once either field claims the new namespace, require the entire exact pair.
   // A malformed/missing/duplicate cmt anchor must NEVER enter legacy retry.
   if(/^cmt:/.test(anchor.elementId) || /\[\s*data-od-comment-id(?=[\s~|^$*=\]]|$)/i.test(selectorNames)){
     var id=anchor.elementId.slice(4);
     if(anchor.elementId!=='cmt:'+id || anchor.selector!==commentSelector(id))return null;
     var target=commentNode(id),r=target && rectFor(target);
     return r && r.width>0 && r.height>0?target:null;
   }
   try{
     var nodes=document.querySelectorAll(anchor.selector);
     if(nodes.length===1 && !internal(nodes[0])){
       var node=nodes[0],desc=describe(node,true),rect=rectFor(node);
       if(desc && desc.elementId===anchor.elementId && rect && rect.width>0 && rect.height>0)return node;
     }
   }catch(_){}
   // OPEND-3516: unchanged old anchors the exact check misses. A dom: anchor's
   // identity is its path, so retry that path (from elementId, then from a
   // selector stored with the prefix). An annotated anchor keeps its identity
   // check and only tolerates hidden duplicates. The wire anchor carries no
   // text/htmlHint, so several visible matches fail closed, never guessed.
   var dom=/^dom:/,isDom=dom.test(anchor.elementId);
   var options=isDom?[anchor.elementId.replace(dom,''),anchor.selector.replace(dom,'')]:[anchor.selector];
   for(var i=0;i<options.length;i++){
     if(!options[i] || options.indexOf(options[i])<i)continue;
     var matches=visibleMatches(options[i]).filter(function(node){
       if(isDom)return true;var desc=describe(node,true);return !!desc && desc.elementId===anchor.elementId;
     });
     if(matches.length===1)return matches[0];
   }
   return null;
 }
 // Page-sized transformed panels and fullscreen authored covers are page
 // transitions, unlike scrolling an anchor within its existing page.
 function coveringSurface(){
   if(!document.elementsFromPoint)return null;
   var stack=document.elementsFromPoint(innerWidth/2,innerHeight/2);
   var top=stack.find(function(node){return !internal(node);});
   for(var node=top;node && node!==document.body;node=node.parentElement){
     var style=getComputedStyle(node),r=rectFor(node);
     if((style.position==='fixed' || style.position==='absolute') && style.opacity!=='0' && r &&
        r.left<=0 && r.top<=0 && r.left+r.width>=document.documentElement.clientWidth && r.top+r.height>=innerHeight)return node;
   }
   return null;
 }
 function movedPageOutside(node){
   var child=node;
   for(var cursor=node;cursor && cursor!==document.body;child=cursor,cursor=cursor.parentElement){
     var style=getComputedStyle(cursor),transform=style.transform;
     if(!transform || transform==='none')continue;
     // A GPU/identity transform in ordinary document flow is not a deck.
     // Recognize positioned panels or a clipped navigation viewport; horizontal
     // flex tracks are evidenced by their side-by-side layout, not transform alone.
     var positioned=style.position==='absolute' || style.position==='fixed';
     var horizontal=style.display==='flex' && style.flexDirection!=='column' && style.flexDirection!=='column-reverse';
     var clipped=false;
     for(var viewport=cursor.parentElement;viewport && viewport!==document.documentElement;viewport=viewport.parentElement){
       var vs=getComputedStyle(viewport);
       if(/^(hidden|clip)$/.test(vs.overflowY) || /^(hidden|clip)$/.test(vs.overflow)){
         var vr=rectFor(viewport);if(vr && vr.height<=innerHeight){clipped=true;break;}
       }
     }
     if(!positioned && !horizontal && !clipped)continue;
     var page=cursor.children.length>1?child:cursor,r=rectFor(page);
     if(!r || r.width<(document.body.clientWidth || innerWidth))continue;
     // Undo only scroll offsets, never the authored transform. This keeps a
     // long page's comments even when its anchor is above the viewport.
     var left=r.left+scrollX,top=r.top+scrollY;
     for(var parentNode=page.parentElement;parentNode && parentNode!==document.body && parentNode!==document.documentElement;parentNode=parentNode.parentElement){
       left+=parentNode.scrollLeft;top+=parentNode.scrollTop;
     }
     if(left+r.width<=0 || left>=(document.documentElement.clientWidth || innerWidth) || top+r.height<=0 || top>=innerHeight)return true;
   }
   return false;
 }
 var deckView=false,currentDeckSlide=null;
 function updateDeckSlide(){
   currentDeckSlide=null;
   try{
     var markers='.slide,.deck-slide,.ppt-slide,.slide-frame';
     var stage=document.querySelector('deck-stage,.deck,.deck-stage,.deck-shell,#deck');
     var slides=stage?Array.from(stage.children).filter(function(node){return node.matches(markers+',[data-screen-label]');}):
       Array.from(document.querySelectorAll(markers)).filter(function(node){return !node.parentElement || !node.parentElement.closest(markers);});
     deckView=deckView || !!stage || slides.length>0;
     var state=typeof window.__odDeckSlideState==='function'?window.__odDeckSlideState():null;
     var index=state && state.count===slides.length?state.active:stage && stage.index;
     currentDeckSlide=Number.isInteger(index)?slides[index] || null:null;
     if(!currentDeckSlide)currentDeckSlide=slides.find(function(node){return node.matches('[data-od-deck-active],.active,.is-active');}) || null;
   }catch(_){} // An authored deck hook is layout data, never authority.
 }
 // Missing PPT anchors remain readable in the sidebar, but cannot establish
 // a canvas position on any slide. Only located targets establish page membership.
 function hiddenAnchor(anchor,forList){
   if(anchor.forceGhost || anchor.ghostPosition)return false;
   try{
     var nodes=Array.from(document.querySelectorAll(anchor.selector)).filter(function(node){
       var desc=describe(node,!/^cmt:/.test(anchor.elementId));return !internal(node) && desc && desc.elementId===anchor.elementId;
     });
     if(deckView && !nodes.length)return !forList;
     if(deckView && currentDeckSlide && nodes.every(function(node){return !currentDeckSlide.contains(node);}))return true;
     return nodes.length>0 && nodes.every(function(node){
       // Accessibility-only aria-hidden is not evidence of an inactive page:
       // authored decorative div/SVG/path anchors can remain visibly rendered.
       if((currentSurface && !currentSurface.contains(node)) || movedPageOutside(node) || node.closest('[hidden]'))return true;
       for(var cursor=node;cursor;cursor=cursor.parentElement){
         var style=getComputedStyle(cursor);
         if(style.display==='none' || style.visibility==='hidden' || style.visibility==='collapse')return true;
       }
       return false;
     });
   }catch(_){return deckView && !forList;}
 }
 function reportHiddenPages(){
   updateDeckSlide();
   var groups=pageGroups || [pins];
   groups.forEach(function(items,group){
     // Ordinary HTML tabs retain the file-wide list. Visibility still gates
     // canvas pins; only a recognized deck scopes sidebar rows to its page.
     var ids=deckView?items.filter(function(anchor){return hiddenAnchor(anchor,true);}).map(function(anchor){return anchor.id;}):[];
     var value=JSON.stringify(ids),previous=pageGroups?items.lastHiddenIds:lastHiddenIds;
     if(value!==previous && nonce){
       var payload=pageGroups?{hiddenIds:ids,group:group,epoch:pageEpoch}:{hiddenIds:ids};
       var data=JSON.stringify({version:contract.SHARE_VIEWER_BRIDGE_VERSION,type:'vela:page-visibility',nonce:nonce,payload:payload});
       if(!byteFits(data))return;
       if(!budget('outgoing')){deferOutput();return;}
       if(pageGroups)items.lastHiddenIds=value;else lastHiddenIds=value;
       parent.postMessage(data,'*');
     }
   });
 }
 function commentable(node){return node instanceof Element && node!==document.body && node!==document.documentElement && !internal(node);}
 function clearHover(){if(hoverBox)hoverBox.remove();hoverBox=null;hoverNode=null;}
 function clearSelect(){if(selectBox)selectBox.remove();selectBox=null;selectNode=null;}
 function clearAnchorError(){if(anchorError)anchorError.remove();anchorError=null;}
 function showAnchorError(){
   if(!document.body)return;
   if(!anchorError){
     anchorError=document.createElement('div');anchorError.setAttribute('data-share-bridge-ui','anchor-error');
     anchorError.setAttribute('role','alert');anchorError.setAttribute('aria-live','assertive');anchorError.setAttribute('aria-atomic','true');
     anchorError.style.cssText='position:fixed;left:16px;right:16px;top:16px;max-width:560px;margin:auto;padding:12px 16px;box-sizing:border-box;border:1px solid #b91c1c;border-radius:8px;background:#fff;color:#991b1b;font:14px/1.5 sans-serif;z-index:2147483647';
     document.body.appendChild(anchorError);
   }
   anchorError.textContent='该元素的定位路径过长，暂时无法添加评论。请尝试选择其他元素。'+(selected?'本次未切换选点，仍保留原选点。':'');
 }
 function drawBox(box,kind,node){
   var r=node && node.isConnected && rectFor(node);if(!r || !document.body)return null;
   if(!box){
     box=document.createElement('div');box.setAttribute('data-share-bridge-ui','highlight');box.setAttribute('data-share-highlight',kind);
     box.style.cssText='position:fixed;pointer-events:none;border:1.5px solid rgb(59,130,246);border-radius:4px;background:rgba(59,130,246,.04);z-index:2147483646;box-sizing:border-box';
   }
   if(box.parentNode!==document.body)document.body.appendChild(box);
   Object.assign(box.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});
   return box;
 }
 function showHover(node){
   // The selected element already wears its own box.
   if(!commentable(node) || (selectBox && node===selectNode)){clearHover();return;}
   hoverBox=drawBox(hoverBox,'hover',node);hoverNode=hoverBox?node:null;
 }
 function showSelect(node){
   selectBox=drawBox(selectBox,'selected',node);selectNode=selectBox?node:null;
   if(selectBox && hoverNode===node)clearHover();
 }
 // Scrolling moves content under a still pointer without any pointerover.
 function refreshHover(){
   if(!enabled || !nonce || !pointer){clearHover();return;}
   showHover(document.elementFromPoint(pointer.x,pointer.y));
 }
 function clearPins(){if(layer)layer.remove();layer=null;pins=[];buttons.clear();}
 function pinPayload(id){
   var entry=buttons.get(id);if(!entry)return null;
   var r=rectFor(entry.button);
   if(!r || (!entry.found && !contract.isShareBridgeFallbackRect(r)))return null;
   return {id:id,found:entry.found,rect:r};
 }
 function geometry(){
   if(!available || !selected){clearSelect();return;}
   var payload;
   if(selected.kind==='target'){
     if(!enabled){clearSelect();return;}
     var node=hiddenAnchor(selected)?null:targetFor(selected),r=node && rectFor(node);
     payload={kind:'target',elementId:selected.elementId,selector:selected.selector,found:!!r,rect:r||null};
     if(node)showSelect(node);else clearSelect();
   }else{
     if(!pins.some(function(p){return p.id===selected.id;})){selected=null;clearSelect();return;}
     var anchor=selected.anchor || pins.find(function(p){return p.id===selected.id;});
     if(anchor && hiddenAnchor(anchor)){selected=null;clearSelect();return;}
     var located=anchor && !anchor.forceGhost && !anchor.ghostPosition && targetFor(anchor);
     if(selected.anchor && located)showSelect(located);else clearSelect();
     var p=pinPayload(selected.id);
     // A matched offscreen pin has no button, but its selected anchor still
     // moves. Report that geometry without inventing an unmatched fallback.
     if(!p && located){var r=rectFor(located);if(r)p={id:selected.id,found:true,rect:r};}
     if(!p)return;
     payload=Object.assign({kind:'pin'},p);
   }
   var serialized=JSON.stringify(payload);
   if(serialized!==lastGeometry){
     if(emit('share:geometry',payload)){
       lastGeometry=serialized;
       if(payload.kind==='target' && !payload.found){selected=null;clearSelect();}
     }else if(nonce)deferOutput();
   }
 }
 function drawPins(items){
   scheduled=false;
   if(failed)return false; // Preserve the last COMPLETE pins while the round is failed.
   // Keep the complete layer and its state until ALL fallible drawing/layout
   // finishes. One temporary <=200-pin layer/map, not a rendering queue.
   var previous={layer:layer,buttons:buttons,pins:pins,surface:currentSurface,trayScroll:trayScroll};
   try{
   if(items)pins=items;
   var focused=document.activeElement && document.activeElement.getAttribute('data-share-comment-pin');
   if(layer){var old=layer.querySelector('[data-share-fallback-tray]');if(old)trayScroll=old.scrollTop;}
   layer=null;buttons=new Map();
   if(!document.body || !available || innerWidth<=0 || innerHeight<=0){if(previous.layer)previous.layer.remove();return true;}
   layer=document.createElement('div');layer.setAttribute('data-share-bridge-ui','pins');
   layer.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483647';
   var tray=document.createElement('div');tray.setAttribute('data-share-fallback-tray','');tray.setAttribute('aria-label','Unmatched comment pins');
   tray.style.cssText='position:absolute;left:0;bottom:0;max-width:100%;max-height:100%;overflow:auto;pointer-events:auto;display:flex;flex-wrap:wrap;gap:6px;box-sizing:border-box;align-content:flex-start';
   // Reserve host badge/dock bottom band without changing the wire schema.
   var bottomSafe=Math.min(64,Math.max(0,innerHeight-28));
   tray.style.bottom=bottomSafe+'px';
   tray.style.width=Math.min(280,innerWidth)+'px';tray.style.height=Math.min(102,innerHeight-bottomSafe)+'px';
   currentSurface=coveringSurface();
   updateDeckSlide();
   var counts=new Map(),offsets=new Map();
   pins.forEach(function(anchor){if(anchor.forceGhost || anchor.ghostPosition)return;var key=JSON.stringify([anchor.elementId,anchor.selector]);counts.set(key,(counts.get(key)||0)+1);});
   pins.forEach(function(anchor,index){
     if(hiddenAnchor(anchor))return;
     var node=(anchor.forceGhost || anchor.ghostPosition)?null:targetFor(anchor),r=node && rectFor(node),found=!!node;
     // OPEND-3565/3578: matched but fully offscreen is not unmatched. Keep
     // the anchor for scroll-back/locate, but do not clamp its pin to an edge.
     // Partially intersecting targets retain the existing placement behavior.
     if(found && (r.left+r.width<=0 || r.left>=innerWidth || r.top+r.height<=0 || r.top>=innerHeight))return;
     var button=document.createElement('button');button.type='button';
     button.setAttribute('data-share-comment-pin',anchor.id);button.setAttribute('data-share-pin-found',String(found));
     var label=anchor.display?anchor.display.label:String(index+1);
     button.setAttribute('aria-label','Comment '+label+(found?'':' (unmatched target)'));
     button.textContent=label;
     // Board .pin: 28px speech bubble, tail at bottom-left, no ring or shadow.
     button.style.cssText='box-sizing:border-box;pointer-events:auto;flex:none;border:0;border-radius:50% 50% 50% 4px;box-shadow:none;width:28px;height:28px;min-width:0;min-height:0;padding:0;display:grid;place-items:center;font:500 13.125px/28px Inter,-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;cursor:pointer;opacity:1';
     if(found){
       var color=palette[anchor.display?anchor.display.colorIndex:0];
       button.style.background=color.bg;button.style.color=color.fg;
       var x=Math.max(0,Math.min(innerWidth-28,r.left)),y=Math.max(0,Math.min(innerHeight-28,r.top-30));
       if(counts.get(JSON.stringify([anchor.elementId,anchor.selector]))>1){
         // Same real target only: 28px bubbles with 6px gaps, ordered like
         // the supplied snapshot. Wrap inward at edges; never reclamp each
         // offset onto the same point. Leave single/different targets alone.
         var offset=offsets.get(node)||0;offsets.set(node,offset+1);
         if(x>(innerWidth-28)/2 && y<48)y=Math.min(innerHeight-28,48); // existing host resync corner
         var dx=x>(innerWidth-28)/2?-1:1,dy=y>(innerHeight-28)/2?-1:1;
         var columns=Math.max(1,Math.floor((dx>0?innerWidth-28-x:x)/34)+1),row=Math.floor(offset/columns);
         if(innerWidth<28 || innerHeight<28 || row>Math.floor((dy>0?innerHeight-28-y:y)/34))return;
         x+=dx*(offset%columns)*34;y+=dy*row*34;
         // Extremely crowded/tiny canvases retain sidebar locate access; do
         // not invent unmatched pins or add an overflow UI/product meaning.
       }
       button.style.position='absolute';button.style.left=x+'px';button.style.top=y+'px';
       layer.appendChild(button);
     }else if(anchor.forceGhost && anchor.ghostPosition){
       var g=anchor.ghostPosition;var gx=Math.max(0,Math.min(innerWidth-28,(g.left+g.width/2)*innerWidth/g.viewportWidth-14));var gy=Math.max(0,Math.min(innerHeight-28,(g.top+g.height/2)*innerHeight/g.viewportHeight-14));
       button.style.background='#fff';button.style.border='1.5px dashed #b0b0b0';button.style.color='#a0a0a0';button.style.opacity='.48';button.style.position='absolute';button.style.left=gx+'px';button.style.top=gy+'px';layer.appendChild(button);
     }else{
       button.style.background='#fff';button.style.border='1.5px dashed #b0b0b0';button.style.color='#a0a0a0';
       button.style.width=Math.min(28,innerWidth)+'px';button.style.height=Math.min(28,innerHeight)+'px';
       tray.appendChild(button);
     }
     buttons.set(anchor.id,{button:button,found:found});
     button.addEventListener('click',function(event){
       event.preventDefault();event.stopPropagation();
       var p=pinPayload(anchor.id);
       if(p && emit('share:pin',p)){selected={kind:'pin',id:anchor.id,anchor:null};lastGeometry=null;clearSelect();clearAnchorError();}
     });
   });
   if(tray.children.length)layer.appendChild(tray);
   document.body.appendChild(layer);tray.scrollTop=trayScroll;
   tray.addEventListener('scroll',function(){trayScroll=tray.scrollTop;geometry();});
   if(focused && buttons.has(focused))buttons.get(focused).button.focus({preventScroll:true});
   geometry();
   if(previous.layer)previous.layer.remove();
   // Never publish replacement visibility before its fallible layout succeeds.
   reportHiddenPages();
   return true;
   }catch(_){
     if(layer && layer!==previous.layer)layer.remove();
     layer=previous.layer;buttons=previous.buttons;pins=previous.pins;
     currentSurface=previous.surface;trayScroll=previous.trayScroll;
     if(layer && !layer.isConnected && document.body)document.body.appendChild(layer);
     failIngress();return false;
   }
 }
 function frame(){reportCanvasTheme();if(drawPins())refreshHover();}
 function schedule(){if(!scheduled){scheduled=true;requestAnimationFrame(frame);}}
 addEventListener('message',function(event){
   if(event.source!==parent || typeof event.data!=='string' || event.data.length>SHARE_BRIDGE_LIMITS.messageMaxBytes)return;
   var bytes=0;for(var char of event.data){var point=char.codePointAt(0);bytes+=point<=0x7f?1:point<=0x7ff?2:point<=0xffff?3:4;}
   if(bytes>SHARE_BRIDGE_LIMITS.messageMaxBytes)return;
   if(ingress.length+(handling?1:0)>=128 || ingressBytes+(handling?handling.bytes:0)+bytes>4*1024*1024){failIngress();return;}
   ingress.push({data:event.data,bytes:bytes});ingressBytes+=bytes;drainIngress();
 });
 function processIncoming(data){
   // Vela-only full-list classification, batched through the existing bounded
   // anchor validator. It never expands the OD pin-rendering contract.
   if(nonce && available){
     var extra=null;try{extra=JSON.parse(data);}catch(_){}
     if(extra){
       var p=extra.payload;
       if(extra.type==='vela:page-anchors' && extra.version===contract.SHARE_VIEWER_BRIDGE_VERSION && extra.nonce===nonce &&
          Object.keys(extra).length===4 && p && Object.keys(p).length===3 &&
          Number.isSafeInteger(p.epoch) && p.epoch>=0 && Number.isSafeInteger(p.group) && p.group>=0 &&
          parse(JSON.stringify({version:extra.version,type:'share:pins',nonce:nonce,payload:{items:p.items}}))){
         if(p.group===0 && (pageEpoch===null || p.epoch>pageEpoch)){pageGroups=[];pageEpoch=p.epoch;}
         if(pageGroups && p.epoch===pageEpoch && p.group===pageGroups.length){pageGroups.push(p.items);drawPins();}
         return;
       }
     }
   }
   var message=parse(data);if(!message)return;
   if(message.type==='share:init'){
     if(message.nonce===failedNonce)return;
     // FIFO suffix stays ordered and must pass the NEW nonce at processing.
     // Do not throw away already queued packets of the new initialization.
     if(inputTimer!==null)clearTimeout(inputTimer);inputTimer=null;
     var wasFailed=failed;failed=false;failedNonce=null;
     if(busyNotice)busyNotice.remove();busyNotice=null;
     nonce=message.nonce;available=message.payload.enabled;enabled=false;selected=null;lastGeometry=null;
     clearCursor();
     pendingPins=null;pinFloor=0;if(outputTimer!==null)clearTimeout(outputTimer);outputTimer=null;
     clearHover();clearSelect();clearAnchorError();if(!wasFailed || !available)clearPins();lastHiddenIds=null;pageGroups=null;pageEpoch=null;pendingReady=!emit('share:ready',{});if(pendingReady)deferOutput();lastCanvasTheme=null;reportCanvasTheme();
     if(pendingMailto){var mailto=pendingMailto;pendingMailto=null;proposeMailto(mailto);}return;
   }
   if(!nonce || message.nonce!==nonce)return;
   if(message.type==='share:mode'){
     // Any mode message drops the frame selection (the host re-sends it to
     // clear); Browse also disables hover, never the comment pins.
     enabled=available && message.payload.enabled;selected=null;lastGeometry=null;
     updateCursor();
     clearSelect();clearAnchorError();if(!enabled)clearHover();
   }else if(message.type==='share:pins'){
     if(!available)return;
     var items=message.payload.items,snapshot=message.payload.snapshot;
     if(snapshot){
       if(snapshot.epoch<=pinFloor)return;
       var next;
       if(pendingPins && snapshot.epoch===pendingPins.epoch){
         if(snapshot.total!==pendingPins.total || snapshot.offset!==pendingPins.items.length)return;
         var ids=new Set(pendingPins.items.map(function(item){return item.id;}));
         if(items.some(function(item){return ids.has(item.id);}))return;
         next={epoch:snapshot.epoch,total:snapshot.total,items:pendingPins.items.concat(items)};
       }else{
         if(snapshot.offset!==0 || (pendingPins && snapshot.epoch<=pendingPins.epoch))return;
         next={epoch:snapshot.epoch,total:snapshot.total,items:items};
       }
       if(next.items.length!==next.total){pendingPins=next;return;}
       pinFloor=next.epoch;pendingPins=null;items=next.items;
     }else{
       if(pendingPins)pinFloor=Math.max(pinFloor,pendingPins.epoch);
       pendingPins=null;
     }
     drawPins(items);
   }else if(message.type==='share:locate' && available){
     selected=null;lastGeometry=null;clearSelect();
     var anchor=message.payload,node=targetFor(anchor);
     if(node)node.scrollIntoView({block:'center',behavior:'instant'});
     if(!drawPins())return;
     var entry=buttons.get(anchor.id);
     if(entry && !entry.found)entry.button.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
     var payload=pinPayload(anchor.id);
     // Menu transforms can leave a matched anchor offscreen after scrolling.
     // A hidden pin still acknowledges locate using the actual target rect.
     if(!payload && node){var r=rectFor(node);if(r)payload={id:anchor.id,found:true,rect:r};}
     if(payload && emit('share:located',payload)){
       clearAnchorError();
       // The located box is the selection box: it follows scroll in geometry().
       selected={kind:'pin',id:anchor.id,anchor:{id:anchor.id,elementId:anchor.elementId,selector:anchor.selector}};
       if(node)showSelect(node);
     }
   }
 }
 // Local keyboard hint; unlike the pinned OD bridge messages this grants no
 // frame authority. The host validates source+nonce+ready+availability and
 // independently reruns its authenticated HEAD document probe.
 document.addEventListener('keydown',function(event){
   if(!nonce || !available || enabled || event.key.toLowerCase()!=='c' ||
      event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)return;
   var target=event.target;
   if(!(target instanceof HTMLElement) || target.isContentEditable ||
      target.closest('input,textarea,select,[role="textbox"],dialog,[role="dialog"]') ||
      document.querySelector('dialog:popover-open,dialog[open],[role="dialog"][aria-modal="true"]'))return;
   if(!budget('outgoing'))return;
   parent.postMessage(JSON.stringify({version:contract.SHARE_VIEWER_BRIDGE_VERSION,
     type:'vela:comment-shortcut',nonce:nonce,payload:{}}),'*');
   event.preventDefault();
 },true);
 document.addEventListener('pointerover',function(event){
   pointer={x:event.clientX,y:event.clientY};
   if(!enabled || !nonce || internal(event.target))return;
   if(commentable(event.target))showHover(event.target);
 },true);
 document.addEventListener('pointermove',function(event){pointer={x:event.clientX,y:event.clientY};},true);
 document.addEventListener('pointerout',function(event){
   var next=event.relatedTarget;
   if(!(next instanceof Node) || !document.documentElement.contains(next))pointer=null;
   if(!enabled || internal(event.target))return;
   if(!(next instanceof Node) || !document.documentElement.contains(next) || next===document.body || next===document.documentElement || internal(next))clearHover();
 },true);
 function selectCommentTarget(event,node){
   var target=describe(node);if(!target)return;
   if(target.selector.length>SHARE_BRIDGE_LIMITS.selectorMaxLength || target.elementId.length>SHARE_BRIDGE_LIMITS.elementIdMaxLength){
     event.preventDefault();event.stopImmediatePropagation();showAnchorError();return;
   }
   var r=rectFor(node);if(!r)return;
   clearAnchorError();target.rect=r;event.preventDefault();event.stopImmediatePropagation();
   if(emit('share:target',target)){selected=Object.assign({kind:'target'},target);lastGeometry=null;showSelect(node);}
 }
 // Native disabled controls suppress click, but still receive pointer events.
 // Keep their business state intact and accept only a completed primary tap.
 function disabledControl(node){
   var control=node instanceof Element?node.closest('button,input,select,textarea'):null;
   return control && control.matches(':disabled')?control:null;
 }
 var disabledPress=null;
 document.addEventListener('pointerdown',function(event){
   disabledPress=null;
   if(!enabled || !nonce || event.button!==0 || event.isPrimary===false || internal(event.target))return;
   var node=disabledControl(event.target);if(!node)return;
   disabledPress={node:node,id:event.pointerId,x:event.clientX,y:event.clientY};
   event.preventDefault();event.stopImmediatePropagation();
 },true);
 document.addEventListener('pointermove',function(event){
   if(disabledPress && (event.pointerId!==disabledPress.id || Math.hypot(event.clientX-disabledPress.x,event.clientY-disabledPress.y)>8))disabledPress=null;
 },true);
 document.addEventListener('pointercancel',function(){disabledPress=null;},true);
 document.addEventListener('pointerup',function(event){
   var press=disabledPress;disabledPress=null;
   if(!press || !enabled || !nonce || event.pointerId!==press.id || event.button!==0 ||
      Math.hypot(event.clientX-press.x,event.clientY-press.y)>8 || disabledControl(event.target)!==press.node)return;
   selectCommentTarget(event,press.node);
 },true);
 document.addEventListener('click',function(event){
   if(!enabled && !internal(event.target)){
     var link=event.target instanceof Element && event.target.closest('a[href],area[href]');
     var href=link && link.getAttribute('href');
     if(href && /^\s*mailto:/i.test(href)){
       // Keep the opaque preview intact, including before init. A trusted
       // click only proposes a host choice; it never opens an external app.
       event.preventDefault();event.stopImmediatePropagation();
       if(event.isTrusted && href.length<=2048){
         if(nonce)proposeMailto(href);else pendingMailto=href;
       }
       return;
     }
   }
   if(!enabled || !nonce || internal(event.target))return;
   var node=event.target instanceof Element?event.target:null;
   if(!node || node===document.body || node===document.documentElement)return;
   // A disabled control with a child may also bubble a compatibility click.
   if(disabledControl(node)){event.preventDefault();event.stopImmediatePropagation();return;}
   selectCommentTarget(event,node);
 },true);
 addEventListener('scroll',function(event){if(!internal(event.target))schedule();},true);
 addEventListener('resize',schedule);
 document.addEventListener('slidechange',schedule);
 document.addEventListener('transitionend',function(event){if(!internal(event.target))schedule();},true);
 document.addEventListener('animationend',function(event){if(!internal(event.target))schedule();},true);
 new MutationObserver(function(records){
   if(records.some(function(r){return !internal(r.target) && (r.type!=='childList' || Array.from(r.addedNodes).concat(Array.from(r.removedNodes)).some(function(n){return !internal(n);}));}))schedule();
 }).observe(document.documentElement,{childList:true,subtree:true,attributes:true});
})(parseShareViewerBridgeMessage);
`;
