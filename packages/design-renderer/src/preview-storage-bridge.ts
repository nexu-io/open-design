export const PREVIEW_STORAGE_MAX_CHARS = 256 * 1024;

/** Runs before authored scripts, after the shell receives this frame's seed. */
export function buildPreviewStorageBridge(): string {
  return `<script data-od-preview-storage>(function(){
    var seed = window.__odPreviewStorageSeed;
    try { delete window.__odPreviewStorageSeed; } catch (_) {}
    if (!seed || typeof seed.generation !== 'string' || !seed.values) return;
    var values = Object.assign(Object.create(null), seed.values);
    function commit(next){
      if (JSON.stringify(next).length > ${PREVIEW_STORAGE_MAX_CHARS}) {
        throw new DOMException('Preview storage quota exceeded', 'QuotaExceededError');
      }
      values = next;
      window.parent.postMessage({type:'od:preview-local-storage',generation:seed.generation,values:values}, '*');
    }
    var storage = {
      getItem:function(key){key=String(key);return Object.prototype.hasOwnProperty.call(values,key)?values[key]:null;},
      setItem:function(key,value){var next=Object.assign(Object.create(null),values);next[String(key)]=String(value);commit(next);},
      removeItem:function(key){var next=Object.assign(Object.create(null),values);delete next[String(key)];commit(next);},
      clear:function(){commit(Object.create(null));},
      key:function(index){return Object.keys(values)[index] || null;}
    };
    Object.defineProperty(storage,'length',{get:function(){return Object.keys(values).length;}});
    Object.defineProperty(window,'localStorage',{configurable:true,value:storage});
  })();</script>`;
}
