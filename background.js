/**
 * Novel Translator AI - background.js
 * Gère les appels Gemini/Gemma, le rate limiting RPM/TPM, le fallback et les content scripts dynamiques
 */

if (typeof importScripts === 'function') {
  importScripts(
    'shared/compat.js',
    'shared/models.js',
    'shared/text-utils.js',
    'shared/storage.js'
  );
}

const { ext, CONTENT_SCRIPT_FILES } = globalThis.NTCompat;
const { normalizeModelId, getModelProfile, getNextFallbackModel } = globalThis.NTModels;
const {
  estimateTokens,
  buildSystemInstruction,
  formatIndexedInput,
  getEffectiveMaxChunkChars,
  parseIndexedResponse
} = globalThis.NTText;
const {
  getSavedSites,
  recordUsage,
  getExhaustedModelsToday
} = globalThis.NTStorage;

const AUTO_RESTORE_SCRIPT_ID = 'novel-translator-autorestore';
const ONE_MINUTE = 60 * 1000;

const rpmBuckets = new Map();
const tpmBuckets = new Map();

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function pruneBucket(bucket, now) {
  while (bucket.length > 0 && now - bucket[0].ts >= ONE_MINUTE) {
    bucket.shift();
  }
}

async function waitForRateLimit(profile, estimatedTotalTokens) {
  const safeRpm = Math.max(1, Number(profile.rpm || 5) - 1);
  const safeTpm = Math.max(1000, Math.floor(Number(profile.tpm || 60000) * 0.9));

  if (!rpmBuckets.has(profile.id)) rpmBuckets.set(profile.id, []);
  if (!tpmBuckets.has(profile.id)) tpmBuckets.set(profile.id, []);

  const rpmQueue = rpmBuckets.get(profile.id);
  const tpmQueue = tpmBuckets.get(profile.id);

  while (true) {
    const now = Date.now();
    pruneBucket(rpmQueue, now);
    pruneBucket(tpmQueue, now);

    const usedTpm = tpmQueue.reduce((sum, item) => sum + item.tokens, 0);
    const rpmOk = rpmQueue.length < safeRpm;
    const tpmOk = usedTpm === 0 || (usedTpm + estimatedTotalTokens <= safeTpm);

    if (rpmOk && tpmOk) {
      rpmQueue.push({ ts: now });
      tpmQueue.push({ ts: now, tokens: estimatedTotalTokens });
      return;
    }

    const oldestTs = !rpmOk
      ? rpmQueue[0].ts
      : tpmQueue[0].ts;
    const waitMs = Math.max(1000, ONE_MINUTE - (now - oldestTs) + 500);
    await sleep(waitMs);
  }
}

async function callGeminiApi({ paragraphs, apiKey, profile, targetLang, glossary, omitThinking = false }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${profile.id}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const systemText = buildSystemInstruction(targetLang, glossary);
  const userText = formatIndexedInput(paragraphs);

  const generationConfig = {
    temperature: 0.3,
    topP: 0.95,
    maxOutputTokens: profile.maxOutputTokens || 8192
  };

  if (!omitThinking && profile.thinkingConfig) {
    generationConfig.thinkingConfig = profile.thinkingConfig;
  }

  const requestBody = {
    systemInstruction: {
      parts: [{ text: systemText }]
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userText }]
      }
    ],
    generationConfig
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody)
  });

  if (!response.ok) {
    let errorDetails = `Erreur HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      if (errJson.error && errJson.error.message) {
        errorDetails = errJson.error.message;
      }
    } catch (_) {
      // Réponse non JSON
    }

    // Filet de sécurité si le modèle rejette thinkingConfig
    if (response.status === 400 && !omitThinking && profile.thinkingConfig && /thinking/i.test(errorDetails)) {
      return callGeminiApi({
        paragraphs,
        apiKey,
        profile,
        targetLang,
        glossary,
        omitThinking: true
      });
    }

    const err = new Error(errorDetails);
    err.status = response.status;
    err.rawMessage = errorDetails;
    throw err;
  }

  const data = await response.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const rawOutput = parts
    .filter(p => !p.thought && typeof p.text === 'string')
    .map(p => p.text)
    .join('\n')
    .trim();

  if (!rawOutput) {
    const finishReason = data.candidates?.[0]?.finishReason;
    throw new Error(finishReason
      ? `Réponse vide de l’API Gemini (raison : ${finishReason}).`
      : 'Réponse vide reçue depuis l’API Gemini.');
  }

  return {
    translatedParagraphs: parseIndexedResponse(rawOutput, paragraphs.length),
    usageMetadata: data.usageMetadata || null
  };
}

function isDailyQuotaError(err) {
  const msg = String(err?.rawMessage || err?.message || '');
  return /per\s*day|daily|rpd|exceeded your current quota/i.test(msg);
}

function isRateLimitError(err) {
  const msg = String(err?.rawMessage || err?.message || '');
  return err?.status === 429 || /rate\s*limit|too many requests|quota|resource_exhausted/i.test(msg);
}

async function handleTranslateChunks({ paragraphs, apiKey, model, targetLang, glossary, autoFallback }) {
  const requestedModelId = normalizeModelId(model);
  let currentModelId = requestedModelId;
  const exhausted = new Set(await getExhaustedModelsToday());

  const systemText = buildSystemInstruction(targetLang, glossary);
  const baseTokens = estimateTokens(systemText);
  const chunkChars = paragraphs.reduce((sum, p) => sum + String(p || '').length, 0);

  if (autoFallback && exhausted.has(currentModelId)) {
    const next = getNextFallbackModel(currentModelId, exhausted);
    if (next) {
      currentModelId = next;
    }
  }

  while (currentModelId) {
    const profile = getModelProfile(currentModelId);

    if (paragraphs.length > 1 && chunkChars > getEffectiveMaxChunkChars(profile, baseTokens)) {
      return {
        success: false,
        code: 'FALLBACK_RECHUNK',
        nextModel: profile.id,
        reason: `Adaptation de la taille de lot pour ${profile.label}`
      };
    }

    const userTokens = estimateTokens(formatIndexedInput(paragraphs));
    const estimatedTotalTokens = baseTokens + Math.ceil(userTokens * 2.2);

    const maxAttempts = 2;
    let attempt = 0;

    while (attempt < maxAttempts) {
      attempt++;
      await waitForRateLimit(profile, estimatedTotalTokens);

      try {
        const res = await callGeminiApi({
          paragraphs,
          apiKey,
          profile,
          targetLang,
          glossary
        });

        await recordUsage(profile.id, res.usageMetadata, false);

        return {
          success: true,
          translatedParagraphs: res.translatedParagraphs,
          usedModel: profile.id,
          usageMetadata: res.usageMetadata,
          fallbackFrom: profile.id !== requestedModelId ? requestedModelId : null
        };
      } catch (err) {
        const dailyLimit = isDailyQuotaError(err);
        const rateLimit = isRateLimitError(err);

        if (dailyLimit || (rateLimit && attempt >= maxAttempts)) {
          await recordUsage(profile.id, null, true);
          exhausted.add(profile.id);

          if (autoFallback) {
            const next = getNextFallbackModel(profile.id, exhausted);
            if (next) {
              currentModelId = next;
              break;
            }
          }

          throw new Error(`Quota atteint sur ${profile.label} : ${err.rawMessage || err.message}`);
        }

        if (rateLimit && attempt < maxAttempts) {
          await sleep(20000);
          continue;
        }

        throw new Error(`API Gemini (${profile.label}) : ${err.rawMessage || err.message}`);
      }
    }
  }

  throw new Error('Tous les modèles de la chaîne de secours ont atteint leur quota journalier.');
}

async function syncContentScripts() {
  const savedSites = await getSavedSites();
  const candidatePatterns = Object.entries(savedSites)
    .filter(([, entry]) => Boolean(entry?.enabled))
    .map(([origin]) => `${origin}/*`);

  const allowedMatches = [];
  for (const pattern of candidatePatterns) {
    try {
      const granted = await ext.permissions.contains({ origins: [pattern] });
      if (granted) {
        allowedMatches.push(pattern);
      }
    } catch (_) {
      // Ignorer un motif invalide
    }
  }

  try {
    await ext.scripting.unregisterContentScripts({ ids: [AUTO_RESTORE_SCRIPT_ID] });
  } catch (_) {
    // Aucun script enregistré précédemment
  }

  if (allowedMatches.length > 0) {
    await ext.scripting.registerContentScripts([
      {
        id: AUTO_RESTORE_SCRIPT_ID,
        matches: allowedMatches,
        js: CONTENT_SCRIPT_FILES,
        runAt: 'document_idle',
        persistAcrossSessions: true
      }
    ]);
  }

  return { count: allowedMatches.length };
}

ext.runtime.onInstalled.addListener(() => {
  syncContentScripts().catch(err => console.error('[Novel Translator] sync onInstalled:', err));
});

if (ext.runtime.onStartup) {
  ext.runtime.onStartup.addListener(() => {
    syncContentScripts().catch(err => console.error('[Novel Translator] sync onStartup:', err));
  });
}

ext.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!request || !request.action) return false;

  if (request.action === 'TRANSLATE_CHUNKS') {
    handleTranslateChunks(request.payload)
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (request.action === 'SYNC_CONTENT_SCRIPTS') {
    syncContentScripts()
      .then(result => sendResponse({ success: true, ...result }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  return false;
});
