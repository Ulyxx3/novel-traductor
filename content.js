/**
 * Novel Translator AI - content.js
 * Extrait le texte des chapitres, restaure le cache par site, gère le chunking dynamique et l'export
 */

(() => {
  if (window.__novelTranslatorInjected) return;
  window.__novelTranslatorInjected = true;

  const { ext, getOrigin } = globalThis.NTCompat;
  const { normalizeModelId, getModelProfile } = globalThis.NTModels;
  const {
    hashText,
    isTranslatable,
    estimateTokens,
    buildSystemInstruction,
    deduplicateTexts,
    buildDynamicChunks
  } = globalThis.NTText;
  const {
    isSiteSaved,
    getPageCache,
    savePageCache,
    deletePageCache,
    saveLastTranslationStats
  } = globalThis.NTStorage;

  let bannerElement = null;
  let bannerTimer = null;
  let isTranslating = false;
  let showingOriginal = false;

  ext.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || !request.action) return false;

    if (request.action === 'START_TRANSLATION') {
      if (isTranslating) {
        sendResponse({ success: false, error: 'Une traduction est déjà en cours sur cette page.' });
        return false;
      }

      startPageTranslation(request.config)
        .then(result => sendResponse({ success: true, ...result }))
        .catch(err => {
          isTranslating = false;
          console.error('[Novel Translator]', err);
          updateBanner(`❌ Erreur : ${err.message}`, true);
          sendResponse({ success: false, error: err.message });
        });
      return true;
    }

    if (request.action === 'GET_PAGE_STATE') {
      getPageState()
        .then(state => sendResponse({ success: true, ...state }))
        .catch(err => sendResponse({ success: false, error: err.message }));
      return true;
    }

    if (request.action === 'TOGGLE_ORIGINAL') {
      const result = toggleOriginalView();
      sendResponse({ success: true, ...result });
      return false;
    }

    if (request.action === 'SAVE_CURRENT_TRANSLATION') {
      saveCurrentDomTranslations()
        .then(count => sendResponse({ success: true, count }))
        .catch(err => sendResponse({ success: false, error: err.message }));
      return true;
    }

    if (request.action === 'EXPORT_PAGE') {
      const elements = detectNovelContentElements();
      const paragraphs = elements
        .map(el => el.dataset.novelTranslatedText || el.innerText.trim())
        .filter(Boolean);
      sendResponse({
        success: true,
        title: document.title || 'Chapitre traduit',
        url: location.href,
        paragraphs
      });
      return false;
    }

    return false;
  });

  function applyTranslationToElement(el, translatedText) {
    if (el.dataset.originalNovelHtml === undefined) {
      el.dataset.originalNovelHtml = el.innerHTML;
    }
    if (el.dataset.originalNovelText === undefined) {
      el.dataset.originalNovelText = el.innerText.trim();
    }
    el.dataset.novelTranslatedText = translatedText;
    el.dataset.novelTranslated = 'true';
    if (!showingOriginal) {
      el.innerText = translatedText;
    }
  }

  function clearElementTranslationState(el) {
    if (el.dataset.originalNovelHtml !== undefined) {
      el.innerHTML = el.dataset.originalNovelHtml;
    }
    delete el.dataset.novelTranslated;
    delete el.dataset.novelTranslatedText;
    delete el.dataset.originalNovelHtml;
    delete el.dataset.originalNovelText;
  }

  async function getPageState() {
    const elements = detectNovelContentElements();
    const translatedCount = elements.filter(el => el.dataset.novelTranslated === 'true').length;
    const cache = await getPageCache(location.href).catch(() => null);
    return {
      isTranslating,
      total: elements.length,
      translatedCount,
      showingOriginal,
      hasCache: Boolean(cache && Object.keys(cache).length > 0)
    };
  }

  function toggleOriginalView() {
    const elements = detectNovelContentElements().filter(el => el.dataset.novelTranslated === 'true');
    if (elements.length === 0) {
      return { showingOriginal: false, count: 0 };
    }

    showingOriginal = !showingOriginal;
    for (const el of elements) {
      if (showingOriginal) {
        if (el.dataset.originalNovelHtml !== undefined) {
          el.innerHTML = el.dataset.originalNovelHtml;
        }
      } else if (el.dataset.novelTranslatedText) {
        el.innerText = el.dataset.novelTranslatedText;
      }
    }

    updateBanner(
      showingOriginal ? '👁️ Affichage du texte original' : '📖 Affichage de la traduction',
      false,
      2000
    );

    return { showingOriginal, count: elements.length };
  }

  async function saveCurrentDomTranslations() {
    const origin = getOrigin(location.href);
    if (!origin) return 0;

    const elements = detectNovelContentElements().filter(
      el => el.dataset.novelTranslated === 'true' && el.dataset.originalNovelText && el.dataset.novelTranslatedText
    );
    if (elements.length === 0) return 0;

    const entries = {};
    for (const el of elements) {
      entries[hashText(el.dataset.originalNovelText)] = el.dataset.novelTranslatedText;
    }

    await savePageCache(
      location.href,
      {
        origin,
        title: document.title || location.href,
        targetLang: '',
        model: ''
      },
      entries
    );

    return Object.keys(entries).length;
  }

  async function autoRestoreIfSaved() {
    const origin = getOrigin(location.href);
    if (!origin) return;

    const saved = await isSiteSaved(origin);
    if (!saved) return;

    const cache = await getPageCache(location.href);
    if (!cache) return;

    const elements = detectNovelContentElements();
    let restored = 0;

    for (const el of elements) {
      if (el.dataset.novelTranslated === 'true') continue;
      const originalText = el.innerText.trim();
      const key = hashText(originalText);
      if (cache[key]) {
        applyTranslationToElement(el, cache[key]);
        restored++;
      }
    }

    if (restored > 0) {
      updateBanner(`💾 Traduction restaurée (${restored} paragraphes)`, false, 3500);
    }
  }

  /**
   * Pipeline principal de traduction de la page
   */
  async function startPageTranslation(config) {
    isTranslating = true;
    showingOriginal = false;
    showBanner('Analyse de la page et détection du contenu...');

    const elements = detectNovelContentElements();
    if (!elements || elements.length === 0) {
      isTranslating = false;
      removeBanner();
      throw new Error('Aucun paragraphe ou texte de chapitre pertinent trouvé sur cette page.');
    }

    const totalElements = elements.length;
    const origin = getOrigin(location.href);
    const siteSaved = origin ? await isSiteSaved(origin) : false;

    if (config.forceRetranslate) {
      await deletePageCache(location.href);
      for (const el of elements) {
        clearElementTranslationState(el);
      }
    }

    let cachedCount = 0;
    if (siteSaved && !config.forceRetranslate) {
      const cache = await getPageCache(location.href);
      if (cache) {
        for (const el of elements) {
          if (el.dataset.novelTranslated === 'true') continue;
          const key = hashText(el.innerText.trim());
          if (cache[key]) {
            applyTranslationToElement(el, cache[key]);
            cachedCount++;
          }
        }
      }
    }

    let pendingElements = elements.filter(el => el.dataset.novelTranslated !== 'true');
    const alreadyTranslatedCount = totalElements - pendingElements.length;

    if (pendingElements.length === 0) {
      isTranslating = false;
      updateBanner(
        cachedCount > 0
          ? `💾 Tous les paragraphes (${totalElements}) restaurés depuis le cache !`
          : `✅ Tous les paragraphes (${totalElements}) sont déjà traduits !`,
        false,
        4000
      );
      return {
        message: `Page déjà traduite (${totalElements} paragraphes).`,
        totalElements,
        cachedCount
      };
    }

    if (config.prioritizeVisible) {
      pendingElements = sortElementsByViewportPriority(pendingElements);
    }

    if (alreadyTranslatedCount > 0) {
      updateBanner(`Reprise : ${alreadyTranslatedCount}/${totalElements} déjà prêts. Suite en cours...`);
    }

    const items = pendingElements.map(el => {
      const text = el.innerText.trim();
      return { el, text, hash: hashText(text) };
    });

    const { unique, groups } = deduplicateTexts(items);
    const dedupSaved = pendingElements.length - unique.length;

    let activeModel = normalizeModelId(config.model);
    let remaining = [...unique];
    let processedCount = alreadyTranslatedCount;
    const totals = {
      promptTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0
    };

    const baseTokens = estimateTokens(buildSystemInstruction(config.targetLang, config.glossary));

    while (remaining.length > 0) {
      const profile = getModelProfile(activeModel);
      const [currentChunk] = buildDynamicChunks(remaining, profile, baseTokens);
      if (!currentChunk || currentChunk.length === 0) break;

      const chunkElements = [];
      for (const item of currentChunk) {
        const groupItems = groups.get(item.hash) || [];
        for (const { el } of groupItems) {
          if (el.dataset.originalNovelHtml === undefined) {
            el.dataset.originalNovelHtml = el.innerHTML;
          }
          if (el.dataset.originalNovelText === undefined) {
            el.dataset.originalNovelText = el.innerText.trim();
          }
          el.style.transition = 'opacity 0.3s ease';
          el.style.opacity = '0.4';
          chunkElements.push(el);
        }
      }

      const pct = Math.round((processedCount / totalElements) * 100);
      updateBanner(`Traduction (${profile.label}) : ${processedCount}/${totalElements} (${pct}%)...`);

      const response = await ext.runtime.sendMessage({
        action: 'TRANSLATE_CHUNKS',
        payload: {
          paragraphs: currentChunk.map(item => item.text),
          apiKey: config.apiKey,
          model: activeModel,
          targetLang: config.targetLang,
          glossary: config.glossary,
          autoFallback: Boolean(config.autoFallback)
        }
      });

      if (response && response.code === 'FALLBACK_RECHUNK') {
        chunkElements.forEach(el => { el.style.opacity = '1'; });
        activeModel = response.nextModel;
        updateBanner(`🔄 Bascule vers ${getModelProfile(activeModel).label}...`);
        continue;
      }

      if (!response || !response.success) {
        chunkElements.forEach(el => { el.style.opacity = '1'; });
        isTranslating = false;
        throw new Error(response?.error || 'Erreur inconnue.');
      }

      if (response.usedModel && response.usedModel !== activeModel) {
        activeModel = response.usedModel;
        updateBanner(`🔄 Bascule automatique vers ${getModelProfile(activeModel).label}...`);
      }

      if (response.usageMetadata) {
        totals.promptTokens += Number(response.usageMetadata.promptTokenCount || 0);
        totals.outputTokens += Number(response.usageMetadata.candidatesTokenCount || 0);
        totals.thinkingTokens += Number(response.usageMetadata.thoughtsTokenCount || 0);
      }

      const translatedParagraphs = response.translatedParagraphs || [];
      const newCacheEntries = {};

      currentChunk.forEach((item, idx) => {
        const translatedText = translatedParagraphs[idx];
        const groupItems = groups.get(item.hash) || [];

        if (translatedText && translatedText.length > 0) {
          for (const { el } of groupItems) {
            applyTranslationToElement(el, translatedText);
            el.style.opacity = '1';
          }
          newCacheEntries[item.hash] = translatedText;
        } else {
          for (const { el } of groupItems) {
            el.style.opacity = '1';
          }
        }
        processedCount += groupItems.length;
      });

      if (siteSaved && origin && Object.keys(newCacheEntries).length > 0) {
        await savePageCache(
          location.href,
          {
            origin,
            title: document.title || location.href,
            targetLang: config.targetLang,
            model: activeModel
          },
          newCacheEntries
        );
      }

      remaining = remaining.slice(currentChunk.length);
    }

    await saveLastTranslationStats({
      url: location.href,
      model: activeModel,
      promptTokens: totals.promptTokens,
      outputTokens: totals.outputTokens,
      thinkingTokens: totals.thinkingTokens,
      cachedCount,
      translatedCount: pendingElements.length,
      dedupSaved,
      timestamp: Date.now()
    });

    isTranslating = false;
    const savedNote = siteSaved ? ' · sauvegardée' : '';
    updateBanner(`✅ Traduction terminée (${totalElements} paragraphes${savedNote}) !`, false, 4000);

    return {
      message: `Traduction terminée (${totalElements} paragraphes) !`,
      totalElements,
      cachedCount,
      model: activeModel,
      ...totals
    };
  }

  /**
   * Sélecteur intelligent pour cibler le conteneur du novel
   */
  function detectNovelContentElements() {
    const commonSelectors = [
      '#chapter-content p',
      '.chapter-content p',
      '.entry-content p',
      '.text-content p',
      '.chapter-inner p',
      '.reading-content p',
      '.cha-content p',
      '.epcontent p',
      'article p',
      '.novel-content p',
      '#novelcontent p',
      '.post-content p',
      '.content-area p',
      'main p'
    ];

    for (const selector of commonSelectors) {
      const found = Array.from(document.querySelectorAll(selector))
        .filter(el => isValidParagraph(el));
      if (found.length >= 3) {
        return found;
      }
    }

    const allP = Array.from(document.querySelectorAll('p'))
      .filter(el => isValidParagraph(el));

    if (allP.length >= 2) {
      return allP;
    }

    return Array.from(document.querySelectorAll('div'))
      .filter(el => el.children.length === 0 && isValidParagraph(el) && el.innerText.trim().length > 80);
  }

  function isValidParagraph(el) {
    if (!el || isExcluded(el)) return false;
    return isTranslatable(el.innerText.trim());
  }

  function sortElementsByViewportPriority(elements) {
    const windowHeight = window.innerHeight || document.documentElement.clientHeight;

    return [...elements].sort((a, b) => {
      const rectA = a.getBoundingClientRect();
      const rectB = b.getBoundingClientRect();

      const isAVisible = rectA.bottom > 0 && rectA.top < windowHeight;
      const isBVisible = rectB.bottom > 0 && rectB.top < windowHeight;

      if (isAVisible && !isBVisible) return -1;
      if (!isAVisible && isBVisible) return 1;
      if (isAVisible && isBVisible) return rectA.top - rectB.top;

      const isABelow = rectA.top >= windowHeight;
      const isBBelow = rectB.top >= windowHeight;

      if (isABelow && !isBBelow) return -1;
      if (!isABelow && isBBelow) return 1;

      return rectA.top - rectB.top;
    });
  }

  function isExcluded(el) {
    const parent = el.closest('header, footer, nav, aside, .comments, #comments, .sidebar, .ad, .advertisement, .nav-buttons');
    if (parent) return true;
    const style = window.getComputedStyle(el);
    return style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0';
  }

  function showBanner(message) {
    if (bannerTimer) {
      clearTimeout(bannerTimer);
      bannerTimer = null;
    }

    if (!bannerElement) {
      bannerElement = document.createElement('div');
      bannerElement.id = 'novel-translator-banner';
      Object.assign(bannerElement.style, {
        position: 'fixed',
        top: '16px',
        right: '16px',
        zIndex: '2147483647',
        backgroundColor: '#1b202c',
        color: '#f8fafc',
        padding: '10px 16px',
        borderRadius: '8px',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(99, 102, 241, 0.4)',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        fontSize: '13px',
        fontWeight: '500',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        transition: 'all 0.3s ease',
        pointerEvents: 'none'
      });
      document.body.appendChild(bannerElement);
    }
    bannerElement.textContent = message;
    bannerElement.style.opacity = '1';
    bannerElement.style.transform = 'translateY(0)';
  }

  function updateBanner(message, isError = false, autoDismissDelay = null) {
    if (bannerTimer) {
      clearTimeout(bannerTimer);
      bannerTimer = null;
    }

    if (!bannerElement) {
      showBanner(message);
    } else {
      bannerElement.textContent = message;
      bannerElement.style.opacity = '1';
      bannerElement.style.transform = 'translateY(0)';
    }

    if (isError) {
      bannerElement.style.backgroundColor = '#7f1d1d';
      bannerElement.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.4), 0 0 0 1px #ef4444';
      bannerElement.style.color = '#fecaca';
    } else {
      bannerElement.style.backgroundColor = '#1b202c';
      bannerElement.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(99, 102, 241, 0.4)';
      bannerElement.style.color = '#f8fafc';
    }

    if (autoDismissDelay) {
      bannerTimer = setTimeout(() => {
        removeBanner();
      }, autoDismissDelay);
    }
  }

  function removeBanner() {
    if (bannerTimer) {
      clearTimeout(bannerTimer);
      bannerTimer = null;
    }
    if (bannerElement) {
      const target = bannerElement;
      target.style.opacity = '0';
      target.style.transform = 'translateY(-10px)';
      setTimeout(() => {
        if (target && target.parentNode) {
          target.parentNode.removeChild(target);
        }
        if (bannerElement === target) {
          bannerElement = null;
        }
      }, 300);
    }
  }

  autoRestoreIfSaved().catch(err => console.error('[Novel Translator] autoRestore:', err));
})();
