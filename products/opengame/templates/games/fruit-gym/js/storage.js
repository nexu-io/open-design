/* ==========================================================================
   storage.js — Sandbox-Safe Local Persistence, Haptics & Poster Export
   Falls back to in-memory storage inside opaque-origin iframes without throwing.
   ========================================================================== */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'og_fruit_gym_state_v1';
  var memoryStore = null;

  function loadState() {
    var sdkStorage = globalThis.OpenDesignGameSDK?.storage;
    if (sdkStorage && typeof sdkStorage.getJson === 'function') {
      Promise.resolve(sdkStorage.getJson(STORAGE_KEY, null)).then(function (saved) {
        if (saved && typeof saved === 'object') memoryStore = saved;
      }).catch(function () {});
    }
    try {
      var raw = global.__ogSdkStorage
        ? global.__ogSdkStorage.getItem(STORAGE_KEY)
        : (global.localStorage ? global.localStorage.getItem(STORAGE_KEY) : null);
      if (raw) {
        var parsed = JSON.parse(raw);
        memoryStore = parsed;
        return parsed;
      }
    } catch (e) {
      /* Sandboxed iframe without allow-same-origin */
    }
    return memoryStore;
  }

  function saveState(obj) {
    memoryStore = obj;
    var savedToSdk = false;
    var sdkStorage = globalThis.OpenDesignGameSDK?.storage;
    if (sdkStorage && typeof sdkStorage.setJson === 'function') {
      Promise.resolve(sdkStorage.setJson(STORAGE_KEY, obj)).catch(function () {});
      savedToSdk = true;
    }
    try {
      if (global.__ogSdkStorage) {
        global.__ogSdkStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
        return true;
      }
      if (global.localStorage) {
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
        return true;
      }
    } catch (e) {
      return savedToSdk;
    }
    return savedToSdk;
  }

  function vibrateMilestone() {
    try {
      if (global.navigator && typeof global.navigator.vibrate === 'function') {
        global.navigator.vibrate(28);
      }
    } catch (e) {}
  }

  function downloadDataUrl(dataUrl, filename) {
    try {
      var link = document.createElement('a');
      link.href = dataUrl;
      link.download = filename || 'fruit-gym-receipt.png';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return true;
    } catch (e) {
      return false;
    }
  }

  global.FruitGymStorage = {
    loadState: loadState,
    saveState: saveState,
    vibrateMilestone: vibrateMilestone,
    downloadDataUrl: downloadDataUrl
  };
})(window);
