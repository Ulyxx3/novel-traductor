/**
 * Novel Translator AI - content.js
 * Extrait le texte des chapitres de novels, gère la progression et remplace le texte in-place
 */

(() => {
  // Évite la ré-injection multiple
  if (window.__novelTranslatorInjected) return;
  window.__novelTranslatorInjected = true;

  let bannerElement = null;
  let isTranslating = false;

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'START_TRANSLATION') {
      if (isTranslating) {
        sendResponse({ success: false, error: 'Une traduction est déjà en cours sur cette page.' });
        return false;
      }
      
      startPageTranslation(request.config)
        .then(() => sendResponse({ success: true, message: 'Traduction terminée avec succès !' }))
        .catch(err => {
          console.error('[Novel Translator]', err);
          updateBanner(`❌ Erreur : ${err.message}`, true);
          sendResponse({ success: false, error: err.message });
        });

      return true; // Asynchrone
    }
  });

  /**
   * Retourne le profil du modèle (Taille optimale de chunk et limite de requêtes/min sécurisée)
   */
  function getModelProfile(modelName) {
    const m = (modelName || '').toLowerCase();

    // Modèles avec 500 RPD / 15 RPM
    if (m.includes('3.5-flash-lite') || m.includes('3.1-flash-lite')) {
      return {
        chunkSize: 20,       // Gros chunks de 20 paragraphes (~1.5k à 2.5k tokens)
        maxRequestsPerMin: 14 // 14 req/min pour garder une marge de sécurité stricte sous les 15 RPM
      };
    }

    // Modèles Flash standards avec 20 RPD / 5 RPM (gemini-3.7-flash, gemini-3.6-flash, gemini-3.5-flash, etc.)
    if (m.includes('3.7-flash') || m.includes('3.6-flash') || m.includes('3.5-flash') || m.includes('3-flash')) {
      return {
        chunkSize: 35,       // Très gros chunks pour rentabiliser le quota journalier très restreint (20 req/jour)
        maxRequestsPerMin: 4  // 4 req/min sous la limite de 5 RPM
      };
    }

    // Autres / Custom par défaut
    return {
      chunkSize: 18,
      maxRequestsPerMin: 8
    };
  }

  // Historique des timestamps de requêtes pour le sliding window rate limiting
  const requestTimestamps = [];

  /**
   * Attend si le quota RPM (requests per minute) risque d'être dépassé
   */
  async function enforceRateLimit(maxRPM) {
    const ONE_MINUTE = 60 * 1000;
    while (true) {
      const now = Date.now();
      // Nettoyer les requêtes de plus d'une minute
      while (requestTimestamps.length > 0 && now - requestTimestamps[0] >= ONE_MINUTE) {
        requestTimestamps.shift();
      }

      if (requestTimestamps.length < maxRPM) {
        requestTimestamps.push(now);
        break;
      }

      // Calculer le temps d'attente jusqu'à ce que la plus ancienne requête expire
      const oldestReq = requestTimestamps[0];
      const waitTimeMs = Math.max(1000, ONE_MINUTE - (now - oldestReq) + 500);
      
      const waitSeconds = Math.ceil(waitTimeMs / 1000);
      for (let s = waitSeconds; s > 0; s--) {
        updateBanner(`⏳ Limite RPM : pause de sécurité (${s}s avant la prochaine requête)...`);
        await new Promise(r => setTimeout(r, 1000));
      }
    }
  }

  /**
   * Pipeline principal de traduction de la page
   */
  async function startPageTranslation(config) {
    isTranslating = true;
    showBanner('Analyse de la page et détection du contenu...');

    const elements = detectNovelContentElements();

    if (!elements || elements.length === 0) {
      isTranslating = false;
      removeBanner();
      throw new Error('Aucun paragraphe ou texte de chapitre pertinent trouvé sur cette page.');
    }

    const totalElements = elements.length;

    // Filtrer les éléments qui n'ont pas encore été traduits avec succès
    let pendingElements = elements.filter(el => !el.dataset.novelTranslated);
    const alreadyTranslatedCount = totalElements - pendingElements.length;

    if (pendingElements.length === 0) {
      isTranslating = false;
      updateBanner(`✅ Tous les paragraphes (${totalElements}) sont déjà traduits !`, false, 4000);
      return;
    }

    // Si l'option "priorité visible" est activée, réordonner les paragraphes à traduire
    if (config.prioritizeVisible) {
      pendingElements = sortElementsByViewportPriority(pendingElements);
    }

    if (alreadyTranslatedCount > 0) {
      updateBanner(`Reprise : ${alreadyTranslatedCount}/${totalElements} déjà traduits. Suite en cours...`);
    }

    // Déterminer la taille de chunk et le rate limit selon le modèle
    const profile = getModelProfile(config.model);
    const CHUNK_SIZE = profile.chunkSize;
    const MAX_RPM = profile.maxRequestsPerMin;

    const chunks = [];
    for (let i = 0; i < pendingElements.length; i += CHUNK_SIZE) {
      chunks.push(pendingElements.slice(i, i + CHUNK_SIZE));
    }

    let processedCount = alreadyTranslatedCount;

    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      const currentChunk = chunks[chunkIndex];
      const textsToTranslate = currentChunk.map(el => el.innerText.trim());

      updateBanner(
        `Traduction en cours : ${processedCount}/${totalElements} paragraphes (${Math.round((processedCount / totalElements) * 100)}%)...`
      );

      // Met en surbrillance subtile les éléments en cours de traitement
      currentChunk.forEach(el => {
        if (!el.dataset.originalNovelText) {
          el.dataset.originalNovelText = el.innerHTML;
        }
        el.style.transition = 'opacity 0.3s ease';
        el.style.opacity = '0.4';
      });

      // Gestion du Rate Limiter préventif
      await enforceRateLimit(MAX_RPM);

      let success = false;
      let attempts = 0;
      const MAX_ATTEMPTS = 3;

      while (!success && attempts < MAX_ATTEMPTS) {
        attempts++;
        try {
          const response = await chrome.runtime.sendMessage({
            action: 'TRANSLATE_CHUNKS',
            payload: {
              paragraphs: textsToTranslate,
              apiKey: config.apiKey,
              model: config.model,
              targetLang: config.targetLang,
              glossary: config.glossary
            }
          });

          if (!response || !response.success) {
            const errMsg = response?.error || 'Erreur inconnue.';
            
            // Si c'est un 429 Too Many Requests / Quota minute, temporiser automatiquement au lieu de planter
            if (errMsg.includes('429') || errMsg.toLowerCase().includes('quota') || errMsg.toLowerCase().includes('rate limit')) {
              if (attempts < MAX_ATTEMPTS) {
                for (let s = 30; s > 0; s--) {
                  updateBanner(`⏳ Quota minute atteint. Reprise automatique dans ${s}s...`);
                  await new Promise(r => setTimeout(r, 1000));
                }
                continue; // Réessayer ce même lot
              }
            }
            throw new Error(errMsg);
          }

          const translatedParagraphs = response.translatedParagraphs;

          // Remplacement in-place et marquage comme traduit
          currentChunk.forEach((el, idx) => {
            const translatedText = translatedParagraphs[idx];
            if (translatedText && translatedText.length > 0) {
              el.innerText = translatedText;
              el.dataset.novelTranslated = 'true';
            }
            el.style.opacity = '1';
          });

          processedCount += currentChunk.length;
          success = true;
        } catch (err) {
          if (attempts >= MAX_ATTEMPTS) {
            currentChunk.forEach(el => {
              el.style.opacity = '1';
            });
            isTranslating = false;
            throw err;
          }
        }
      }
    }

    isTranslating = false;
    updateBanner(`✅ Traduction terminée (${totalElements} paragraphes) !`, false, 4000);
  }

  /**
   * Sélecteur intelligent pour cibler le conteneur du novel
   */
  function detectNovelContentElements() {
    // Sélecteurs courants sur les sites de webnovel / webfiction (Wuxiaworld, RoyalRoad, ReadNovelFull, Scribblehub, etc.)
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

    // Fallback : recherche de tous les <p> significatifs de la page
    const allP = Array.from(document.querySelectorAll('p'))
      .filter(el => isValidParagraph(el));

    if (allP.length >= 2) {
      return allP;
    }

    // Fallback 2 : divs textuels denses dans un conteneur principal
    const textDivs = Array.from(document.querySelectorAll('div'))
      .filter(el => {
        return el.children.length === 0 && el.innerText.trim().length > 80 && !isExcluded(el);
      });

    return textDivs;
  }

  /**
   * Filtre pour exclure les menus, publicités, footers et scripts
   */
  function isValidParagraph(el) {
    if (!el || isExcluded(el)) return false;
    const text = el.innerText.trim();
    // Exclure les paragraphes trop courts (ex: boutons de navigation "Next Chapter") ou vides
    return text.length > 5;
  }

  /**
   * Trie les éléments afin de traduire en premier :
   * 1. Ce qui est actuellement visible dans le viewport
   * 2. Ce qui est situé juste après (sens de lecture naturel vers le bas)
   * 3. Ce qui est situé au-dessus (déjà scrollé)
   */
  function sortElementsByViewportPriority(elements) {
    const windowHeight = window.innerHeight || document.documentElement.clientHeight;
    
    return [...elements].sort((a, b) => {
      const rectA = a.getBoundingClientRect();
      const rectB = b.getBoundingClientRect();

      const isAVisible = rectA.bottom > 0 && rectA.top < windowHeight;
      const isBVisible = rectB.bottom > 0 && rectB.top < windowHeight;

      // 1. Les éléments visibles passent en premier
      if (isAVisible && !isBVisible) return -1;
      if (!isAVisible && isBVisible) return 1;

      // 2. Si les deux sont visibles, préserver l'ordre d'apparition vertical
      if (isAVisible && isBVisible) {
        return rectA.top - rectB.top;
      }

      // 3. Si aucun n'est visible : privilégier ceux qui sont sous le viewport (suite logique de lecture)
      const isABelow = rectA.top >= windowHeight;
      const isBBelow = rectB.top >= windowHeight;

      if (isABelow && !isBBelow) return -1;
      if (!isABelow && isBBelow) return 1;

      // 4. Ordre naturel
      return rectA.top - rectB.top;
    });
  }

  function isExcluded(el) {
    const parent = el.closest('header, footer, nav, aside, .comments, #comments, .sidebar, .ad, .advertisement, .nav-buttons');
    if (parent) return true;
    const style = window.getComputedStyle(el);
    return style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0';
  }

  /**
   * Bannière d'état flottante discrète en haut à droite
   */
  function showBanner(message) {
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
    if (!bannerElement) showBanner(message);
    bannerElement.textContent = message;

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
      setTimeout(() => {
        removeBanner();
      }, autoDismissDelay);
    }
  }

  function removeBanner() {
    if (bannerElement) {
      bannerElement.style.opacity = '0';
      bannerElement.style.transform = 'translateY(-10px)';
      setTimeout(() => {
        if (bannerElement && bannerElement.parentNode) {
          bannerElement.parentNode.removeChild(bannerElement);
          bannerElement = null;
        }
      }, 300);
    }
  }
})();
