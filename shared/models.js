/**
 * Registre des modèles Gemini / Gemma 4, quotas et logique de fallback
 */
(() => {
  if (globalThis.NTModels) return;

  const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

  const MODEL_GROUPS = {
    lite: 'Flash Lite (quota élevé — 500/jour)',
    quality: 'Haute qualité (20/jour)',
    open: 'Gemma 4 Open-weights (14,4K/j — 16K TPM)',
    legacy: 'Anciens modèles (20/jour)'
  };

  const MODELS = [
    {
      id: 'gemini-3.5-flash-lite',
      label: 'Gemini 3.5 Flash Lite',
      group: 'lite',
      rpm: 15,
      tpm: 250000,
      rpd: 500,
      maxChunkChars: 12000,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
      badge: '500/j · ⭐'
    },
    {
      id: 'gemini-3.1-flash-lite',
      label: 'Gemini 3.1 Flash Lite',
      group: 'lite',
      rpm: 15,
      tpm: 250000,
      rpd: 500,
      maxChunkChars: 12000,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
      badge: '500/j'
    },
    {
      id: 'gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      group: 'quality',
      rpm: 5,
      tpm: 250000,
      rpd: 20,
      maxChunkChars: 16000,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: 'LOW' },
      badge: '20/j'
    },
    {
      id: 'gemini-3.8-flash',
      label: 'Gemini 3.8 Flash',
      group: 'quality',
      rpm: 5,
      tpm: 250000,
      rpd: 20,
      maxChunkChars: 16000,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
      badge: '20/j'
    },
    {
      id: 'gemini-3.6-flash',
      label: 'Gemini 3.6 Flash',
      group: 'quality',
      rpm: 5,
      tpm: 250000,
      rpd: 20,
      maxChunkChars: 16000,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
      badge: '20/j'
    },
    {
      id: 'gemini-3-flash-preview',
      label: 'Gemini 3 Flash',
      group: 'quality',
      rpm: 5,
      tpm: 250000,
      rpd: 20,
      maxChunkChars: 16000,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
      badge: '20/j'
    },
    {
      id: 'gemma-4-31b-it',
      label: 'Gemma 4 31B',
      group: 'open',
      rpm: 30,
      tpm: 16000,
      rpd: 14400,
      maxChunkChars: 3500,
      maxOutputTokens: 4096,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
      badge: '14,4K/j · 16K TPM'
    },
    {
      id: 'gemma-4-26b-a4b-it',
      label: 'Gemma 4 26B',
      group: 'open',
      rpm: 30,
      tpm: 16000,
      rpd: 14400,
      maxChunkChars: 3500,
      maxOutputTokens: 4096,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
      badge: '14,4K/j · 16K TPM'
    },
    {
      id: 'gemini-2.5-flash-lite',
      label: 'Gemini 2.5 Flash Lite',
      group: 'legacy',
      rpm: 10,
      tpm: 250000,
      rpd: 20,
      maxChunkChars: 14000,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingBudget: 0 },
      badge: '20/j'
    }
  ];

  const MODEL_MIGRATIONS = {
    'gemini-3-flash': 'gemini-3-flash-preview',
    'gemini-3.7-flash': DEFAULT_MODEL,
    'gemini-3.5-flash': DEFAULT_MODEL,
    'gemini-2.5-flash': DEFAULT_MODEL
  };

  const FALLBACK_ORDER = [
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3-flash-preview',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemma-4-31b-it',
    'gemma-4-26b-a4b-it',
    'gemini-2.5-flash-lite'
  ];

  function normalizeModelId(modelId) {
    let clean = String(modelId || '').trim();
    if (clean.startsWith('models/')) {
      clean = clean.slice('models/'.length);
    }
    return clean;
  }

  function migrateModelId(modelId) {
    const norm = normalizeModelId(modelId);
    if (!norm) return DEFAULT_MODEL;
    if (norm === 'custom') return 'custom';
    return MODEL_MIGRATIONS[norm] || norm;
  }

  function isKnownModel(modelId) {
    const norm = normalizeModelId(modelId);
    return MODELS.some(m => m.id === norm);
  }

  function getModelProfile(modelId) {
    const norm = migrateModelId(normalizeModelId(modelId));
    const found = MODELS.find(m => m.id === norm);
    if (found) return found;

    return {
      id: norm || DEFAULT_MODEL,
      label: norm || 'Personnalisé',
      group: 'custom',
      rpm: 5,
      tpm: 60000,
      rpd: 20,
      maxChunkChars: 10000,
      maxOutputTokens: 8192,
      thinkingConfig: null,
      badge: 'Perso',
      isCustom: true
    };
  }

  function getNextFallbackModel(currentModelId, exhaustedIds = new Set()) {
    const exhausted = exhaustedIds instanceof Set ? exhaustedIds : new Set(exhaustedIds || []);
    const current = normalizeModelId(currentModelId);
    const idx = FALLBACK_ORDER.indexOf(current);
    const startIdx = idx >= 0 ? idx + 1 : 0;

    for (let i = startIdx; i < FALLBACK_ORDER.length; i++) {
      const candidate = FALLBACK_ORDER[i];
      if (candidate !== current && !exhausted.has(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  const api = {
    DEFAULT_MODEL,
    MODEL_GROUPS,
    MODELS,
    MODEL_MIGRATIONS,
    FALLBACK_ORDER,
    normalizeModelId,
    migrateModelId,
    isKnownModel,
    getModelProfile,
    getNextFallbackModel
  };

  globalThis.NTModels = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
