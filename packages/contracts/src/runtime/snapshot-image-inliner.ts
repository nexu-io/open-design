// Injected by both preview snapshot bridges. SVGs loaded as images cannot
// load external subresources, so embed the image already selected by the page.
export const SNAPSHOT_IMAGE_INLINER = String.raw`
  async function inlineSnapshotImages(root, images){
    if (images.length === 0) return;
    var controller = new AbortController();
    var timer = setTimeout(function(){ controller.abort(); }, 1200);
    var cache = new Map();
    async function readImage(url){
      if (/^data:/i.test(url)) return url;
      if (!/^(https?:|blob:)/i.test(url)) return null;
      var response = await fetch(url, { credentials: 'same-origin', signal: controller.signal });
      if (!response.ok) return null;
      var blob = await response.blob();
      if (!/^image\//i.test(blob.type)) return null;
      return new Promise(function(resolve){
        var reader = new FileReader();
        reader.onload = function(){ resolve(reader.result); };
        reader.onerror = function(){ resolve(null); };
        reader.readAsDataURL(blob);
      });
    }
    try {
      await Promise.all(images.map(async function(image){
        var target = image.clone;
        if (!root.contains(target)) return;
        if (!cache.has(image.url)) cache.set(image.url, readImage(image.url).catch(function(){ return null; }));
        var dataUrl = await cache.get(image.url);
        if (!dataUrl) return;
        target.setAttribute('src', dataUrl);
        target.removeAttribute('srcset');
        if (target.parentElement && target.parentElement.localName === 'picture') {
          target.parentElement.querySelectorAll('source[srcset]').forEach(function(source){
            source.removeAttribute('srcset');
          });
        }
      }));
    } finally {
      clearTimeout(timer);
    }
  }`;
