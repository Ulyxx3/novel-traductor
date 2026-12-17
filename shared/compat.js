/**
 * Compatibilité inter-navigateurs (Chrome / Edge / Brave / Firefox) et helpers généraux
 */
(() => {
  if (globalThis.NTCompat) return;

  const ext = typeof browser !== 'undefined' ? browser : (typeof chrome !== 'undefined' ? chrome : null);

  const API_ORIGIN_PATTERN = 'https://generativelanguage.googleapis.com/*';
  const CONTENT_SCRIPT_FILES = [
    'shared/compat.js',
    'shared/models.js',
    'shared/text-utils.js',
    'shared/storage.js',
    'content.js'
  ];

  const RESTRICTED_HOSTS = [
    'chrome.google.com',
    'chromewebstore.google.com',
    'addons.mozilla.org',
    'microsoftedge.microsoft.com'
  ];

  function isRestrictedUrl(url) {
    if (!url || typeof url !== 'string') return true;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return true;
      }
      if (RESTRICTED_HOSTS.includes(parsed.hostname)) {
        if (parsed.hostname === 'chrome.google.com' && !parsed.pathname.startsWith('/webstore')) {
          return false;
        }
        if (parsed.hostname === 'microsoftedge.microsoft.com' && !parsed.pathname.startsWith('/addons')) {
          return false;
        }
        return true;
      }
      return false;
    } catch (_) {
      return true;
    }
  }

  function getOrigin(url) {
    if (!url || typeof url !== 'string') return null;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return parsed.origin;
    } catch (_) {
      return null;
    }
  }

  function getOriginPattern(url) {
    const origin = getOrigin(url);
    return origin ? `${origin}/*` : null;
  }

  function getHostname(url) {
    if (!url || typeof url !== 'string') return null;
    try {
      const parsed = new URL(url);
      return parsed.hostname || null;
    } catch (_) {
      return null;
    }
  }

  function getTodayUtcKey(date = new Date()) {
    return date.toISOString().slice(0, 10);
  }

  function formatBytes(bytes) {
    const val = Number(bytes || 0);
    if (val <= 0) return '0 o';
    if (val < 1024) return `${Math.round(val)} o`;
    if (val < 1024 * 1024) return `${(val / 1024).toFixed(1).replace('.', ',')} Ko`;
    return `${(val / (1024 * 1024)).toFixed(2).replace('.', ',')} Mo`;
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('fr-FR');
  }

  const api = {
    ext,
    API_ORIGIN_PATTERN,
    CONTENT_SCRIPT_FILES,
    isRestrictedUrl,
    getOrigin,
    getOriginPattern,
    getHostname,
    getTodayUtcKey,
    formatBytes,
    formatNumber
  };

  globalThis.NTCompat = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
