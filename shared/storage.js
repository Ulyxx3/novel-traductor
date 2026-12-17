/**
 * Gestion centralisée du stockage local (réglages, sites sauvegardés, cache par page, quotas/tokens)
 */
(() => {
  if (globalThis.NTStorage) return;

  const Compat = globalThis.NTCompat || (typeof require === 'function' ? require('./compat.js') : null);
  const Models = globalThis.NTModels || (typeof require === 'function' ? require('./models.js') : null);
  const Text = globalThis.NTText || (typeof require === 'function' ? require('./text-utils.js') : null);

  function getLocalStorageArea() {
    if (!Compat?.ext?.storage?.local) {
      throw new Error('API storage.local indisponible dans ce contexte.');
    }
    return Compat.ext.storage.local;
  }

  const DEFAULT_SETTINGS = {
    geminiApiKey: '',
    selectedModel: Models ? Models.DEFAULT_MODEL : 'gemini-3.5-flash-lite',
    customModelName: '',
    prioritizeVisible: true,
    autoFallback: true,
    targetLang: 'Français',
    characterGlossary: ''
  };

  const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS);

  async function getSettings() {
    const storage = getLocalStorageArea();
    const raw = await storage.get(SETTINGS_KEYS);
    const merged = { ...DEFAULT_SETTINGS, ...raw };

    if (Models && merged.selectedModel && merged.selectedModel !== 'custom') {
      const migrated = Models.migrateModelId(merged.selectedModel);
      if (migrated !== merged.selectedModel) {
        merged.selectedModel = migrated;
        await storage.set({ selectedModel: migrated });
      }
    }

    return merged;
  }

  async function saveSettings(partial) {
    const storage = getLocalStorageArea();
    await storage.set(partial);
  }

  async function getSavedSites() {
    const storage = getLocalStorageArea();
    const data = await storage.get('savedSites');
    return data.savedSites || {};
  }

  async function isSiteSaved(origin) {
    if (!origin) return false;
    const sites = await getSavedSites();
    return Boolean(sites[origin]?.enabled);
  }

  async function setSiteSaved(origin, enabled) {
    if (!origin) return;
    const storage = getLocalStorageArea();
    const sites = await getSavedSites();
    const existing = sites[origin];

    if (enabled) {
      sites[origin] = {
        enabled: true,
        addedAt: existing?.addedAt || Date.now()
      };
    } else {
      const index = await getCacheIndex();
      const hasCachedPages = Object.values(index).some(entry => entry.origin === origin);
      if (hasCachedPages) {
        sites[origin] = {
          enabled: false,
          addedAt: existing?.addedAt || Date.now()
        };
      } else {
        delete sites[origin];
      }
    }

    await storage.set({ savedSites: sites });
  }

  async function getCacheIndex() {
    const storage = getLocalStorageArea();
    const data = await storage.get('cacheIndex');
    return data.cacheIndex || {};
  }

  function getPageCacheKey(rawUrl) {
    const normalizedUrl = Text.normalizeUrl(rawUrl);
    return {
      normalizedUrl,
      key: `cache:${Text.hashText(normalizedUrl)}`
    };
  }

  async function getPageCache(rawUrl) {
    const storage = getLocalStorageArea();
    const { key } = getPageCacheKey(rawUrl);
    const data = await storage.get(key);
    return data[key] || null;
  }

  function estimateJsonByteSize(obj) {
    const serialized = JSON.stringify(obj);
    if (typeof Blob !== 'undefined') {
      return new Blob([serialized]).size;
    }
    return serialized.length * 2;
  }

  async function savePageCache(rawUrl, meta, newEntries) {
    if (!newEntries || Object.keys(newEntries).length === 0) return;
    const storage = getLocalStorageArea();
    const { normalizedUrl, key } = getPageCacheKey(rawUrl);
    const [existingPageData, index] = await Promise.all([
      storage.get(key),
      getCacheIndex()
    ]);

    const merged = { ...(existingPageData[key] || {}), ...newEntries };
    const byteSize = estimateJsonByteSize(merged);

    index[normalizedUrl] = {
      key,
      origin: meta.origin || Compat.getOrigin(normalizedUrl) || '',
      title: meta.title || normalizedUrl,
      targetLang: meta.targetLang || '',
      model: meta.model || '',
      count: Object.keys(merged).length,
      updatedAt: Date.now(),
      byteSize
    };

    await storage.set({
      [key]: merged,
      cacheIndex: index
    });
  }

  async function deletePageCache(rawUrl) {
    const storage = getLocalStorageArea();
    const { normalizedUrl, key } = getPageCacheKey(rawUrl);
    const index = await getCacheIndex();
    delete index[normalizedUrl];
    await storage.remove(key);
    await storage.set({ cacheIndex: index });
  }

  async function deleteSiteCache(origin, removeSiteEntry = false) {
    const storage = getLocalStorageArea();
    const index = await getCacheIndex();
    const keysToRemove = [];

    for (const [url, meta] of Object.entries(index)) {
      if (meta.origin === origin) {
        keysToRemove.push(meta.key);
        delete index[url];
      }
    }

    if (keysToRemove.length > 0) {
      await storage.remove(keysToRemove);
    }

    const updates = { cacheIndex: index };
    if (removeSiteEntry) {
      const sites = await getSavedSites();
      delete sites[origin];
      updates.savedSites = sites;
    }

    await storage.set(updates);
  }

  async function clearAllCache(removeSites = false) {
    const storage = getLocalStorageArea();
    const index = await getCacheIndex();
    const keysToRemove = Object.values(index).map(entry => entry.key).filter(Boolean);

    if (keysToRemove.length > 0) {
      await storage.remove(keysToRemove);
    }

    const updates = { cacheIndex: {} };
    if (removeSites) {
      updates.savedSites = {};
    }
    await storage.set(updates);
  }

  function pruneOldUsageDays(usageStats) {
    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() - 7);
    const cutoffKey = Compat.getTodayUtcKey(cutoff);
    for (const dayKey of Object.keys(usageStats)) {
      if (dayKey < cutoffKey) {
        delete usageStats[dayKey];
      }
    }
  }

  async function getTodayUsage() {
    const storage = getLocalStorageArea();
    const data = await storage.get('usageStats');
    const usageStats = data.usageStats || {};
    return usageStats[Compat.getTodayUtcKey()] || {};
  }

  async function recordUsage(modelId, usageMetadata = null, markExhausted = false) {
    const storage = getLocalStorageArea();
    const data = await storage.get('usageStats');
    const usageStats = data.usageStats || {};
    pruneOldUsageDays(usageStats);

    const todayKey = Compat.getTodayUtcKey();
    if (!usageStats[todayKey]) {
      usageStats[todayKey] = {};
    }

    const normId = Models.normalizeModelId(modelId);
    const prev = usageStats[todayKey][normId] || {
      requests: 0,
      promptTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0
    };

    if (usageMetadata || !markExhausted) {
      prev.requests += 1;
    }
    if (usageMetadata) {
      prev.promptTokens += Number(usageMetadata.promptTokenCount || 0);
      prev.outputTokens += Number(usageMetadata.candidatesTokenCount || 0);
      prev.thinkingTokens += Number(usageMetadata.thoughtsTokenCount || 0);
    }
    if (markExhausted) {
      prev.exhaustedAt = Date.now();
    }

    usageStats[todayKey][normId] = prev;
    await storage.set({ usageStats });
    return prev;
  }

  async function getExhaustedModelsToday() {
    const today = await getTodayUsage();
    const exhausted = [];

    for (const [modelId, entry] of Object.entries(today)) {
      if (!entry) continue;
      if (entry.exhaustedAt) {
        exhausted.push(modelId);
        continue;
      }
      const profile = Models.isKnownModel(modelId) ? Models.getModelProfile(modelId) : null;
      if (profile && entry.requests >= profile.rpd) {
        exhausted.push(modelId);
      }
    }

    return exhausted;
  }

  async function resetTodayUsage() {
    const storage = getLocalStorageArea();
    const data = await storage.get('usageStats');
    const usageStats = data.usageStats || {};
    delete usageStats[Compat.getTodayUtcKey()];
    await storage.set({ usageStats });
  }

  async function getLastTranslationStats() {
    const storage = getLocalStorageArea();
    const data = await storage.get('lastTranslationStats');
    return data.lastTranslationStats || null;
  }

  async function saveLastTranslationStats(stats) {
    const storage = getLocalStorageArea();
    await storage.set({ lastTranslationStats: stats });
  }

  const api = {
    DEFAULT_SETTINGS,
    getSettings,
    saveSettings,
    getSavedSites,
    isSiteSaved,
    setSiteSaved,
    getCacheIndex,
    getPageCacheKey,
    getPageCache,
    savePageCache,
    deletePageCache,
    deleteSiteCache,
    clearAllCache,
    getTodayUsage,
    recordUsage,
    getExhaustedModelsToday,
    resetTodayUsage,
    getLastTranslationStats,
    saveLastTranslationStats
  };

  globalThis.NTStorage = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
