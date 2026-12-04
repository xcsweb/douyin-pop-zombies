/* H5 平台适配层；抖音版本后续只需替换这里，不让核心规则直接调用 tt。 */
(function (global) {
  'use strict';
  var memory = {};
  var Platform = {
    storageGet: function (key, fallback) {
      try {
        var raw = global.localStorage.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (error) {
        return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : fallback;
      }
    },
    storageSet: function (key, value) {
      memory[key] = value;
      try { global.localStorage.setItem(key, JSON.stringify(value)); return true; }
      catch (error) { return false; }
    },
    vibrate: function (pattern) {
      try {
        if (navigator.vibrate) navigator.vibrate(pattern || 18);
      } catch (error) { /* 不支持震动时静默降级 */ }
    },
    share: async function (data) {
      if (navigator.share) {
        try { await navigator.share(data); return { ok: true, method: 'web-share' }; }
        catch (error) {
          if (error && error.name === 'AbortError') return { ok: false, cancelled: true };
          return { ok: false, error: error.message };
        }
      }
      return { ok: false, unsupported: true };
    }
  };
  global.ZombiePlatform = Platform;
})(window);
