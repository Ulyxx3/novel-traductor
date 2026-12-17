/**
 * Novel Translator AI - popup.js
 * Configuration, sélection des modèles, permissions Firefox/Chrome, sauvegarde par site et export
 */

document.addEventListener('DOMContentLoaded', async () => {
  const {
    ext,
    API_ORIGIN_PATTERN,
    CONTENT_SCRIPT_FILES,
    isRestrictedUrl,
    getOrigin,
    getOriginPattern,
    getHostname,
    formatNumber
  } = globalThis.NTCompat;

  const { MODELS, MODEL_GROUPS, getModelProfile } = globalThis.NTModels;
  const {
    normalizeUrl,
    sanitizeFilename,
    buildExportContent,
    estimateTokens,
    cleanGlossary,
    mergeGlossaryEntries,
    countGlossaryEntries
  } = globalThis.NTText;
  const { GLOSSARY_LEGEND, PRESETS, getPresetById } = globalThis.NTPresets;
  const {
    getSettings,
    saveSettings,
    isSiteSaved,
    setSiteSaved,
    getCacheIndex,
    deletePageCache,
    getLastTranslationStats
  } = globalThis.NTStorage;

  const openSettingsBtn = document.getElementById('openSettings');
  const apiKeyInput = document.getElementById('apiKey');
  const toggleApiKeyBtn = document.getElementById('toggleApiKey');
  const modelSelect = document.getElementById('model');
  const customModelInput = document.getElementById('customModel');
  const targetLangSelect = document.getElementById('targetLang');
  const prioritizeVisibleCheckbox = document.getElementById('prioritizeVisible');
  const autoFallbackCheckbox = document.getElementById('autoFallback');
  const saveSiteCheckbox = document.getElementById('saveSite');
  const saveSiteLabel = document.getElementById('saveSiteLabel');
  const currentHostSpan = document.getElementById('currentHost');
  const glossaryPresetSelect = document.getElementById('glossaryPreset');
  const addPresetBtn = document.getElementById('addPresetBtn');
  const replacePresetBtn = document.getElementById('replacePresetBtn');
  const clearGlossaryBtn = document.getElementById('clearGlossaryBtn');
  const glossaryTokenBadge = document.getElementById('glossaryTokenBadge');
  const characterGlossaryInput = document.getElementById('characterGlossary');

  const translateBtn = document.getElementById('translateBtn');
  const btnText = translateBtn.querySelector('.btn-text');
  const btnSpinner = translateBtn.querySelector('.btn-spinner');

  const pageActionsDiv = document.getElementById('pageActions');
  const toggleOriginalBtn = document.getElementById('toggleOriginalBtn');
  const retranslateBtn = document.getElementById('retranslateBtn');
  const exportTxtBtn = document.getElementById('exportTxtBtn');
  const exportHtmlBtn = document.getElementById('exportHtmlBtn');
  const clearPageCacheBtn = document.getElementById('clearPageCacheBtn');

  const tokenStatsDiv = document.getElementById('tokenStats');
  const statusMessage = document.getElementById('statusMessage');

  let activeTab = null;
  let currentOrigin = null;
  let currentOriginPattern = null;
  let hasApiPermission = false;

  function populateModelsSelect() {
    modelSelect.innerHTML = '';
    const groupOrder = ['lite', 'quality', 'open', 'legacy'];

    for (const groupKey of groupOrder) {
      const groupModels = MODELS.filter(m => m.group === groupKey);
      if (groupModels.length === 0) continue;

      const optgroup = document.createElement('optgroup');
      optgroup.label = MODEL_GROUPS[groupKey] || groupKey;

      for (const m of groupModels) {
        const option = document.createElement('option');
        option.value = m.id;
        option.textContent = `${m.label} (${m.badge})`;
        optgroup.appendChild(option);
      }

      modelSelect.appendChild(optgroup);
    }

    const customOption = document.createElement('option');
    customOption.value = 'custom';
    customOption.textContent = 'Autre (saisie manuelle)...';
    modelSelect.appendChild(customOption);
  }

  function populatePresetsSelect() {
    for (const preset of PRESETS) {
      const option = document.createElement('option');
      option.value = preset.id;
      option.textContent = `${preset.shortTitle} (${countGlossaryEntries(preset.entries)} pers.)`;
      glossaryPresetSelect.appendChild(option);
    }
  }

  function updateGlossaryTokenBadge() {
    const tokens = estimateTokens(cleanGlossary(characterGlossaryInput.value));
    glossaryTokenBadge.textContent = `${formatNumber(tokens)} tok.`;

    const selectedId = modelSelect.value === 'custom'
      ? customModelInput.value.trim()
      : modelSelect.value;
    const activeProfile = getModelProfile(selectedId);

    if (tokens > 1000 && activeProfile.tpm <= 20000) {
      glossaryTokenBadge.classList.add('warn');
      glossaryTokenBadge.title = 'Attention : glossaire volumineux pour Gemma 4 (16K TPM).';
    } else {
      glossaryTokenBadge.classList.remove('warn');
      glossaryTokenBadge.title = 'Tokens estimés envoyés dans le prompt système.';
    }
  }

  function renderTokenStats(stats) {
    if (!stats) {
      tokenStatsDiv.classList.add('hidden');
      return;
    }

    const profile = getModelProfile(stats.model);
    const parts = [
      `${formatNumber(stats.promptTokens)} in`,
      `${formatNumber(stats.outputTokens)} out`
    ];
    if (stats.thinkingTokens > 0) {
      parts.push(`${formatNumber(stats.thinkingTokens)} réf.`);
    }
    if (stats.cachedCount > 0) {
      parts.push(`${stats.cachedCount} cache`);
    }
    parts.push(profile.label);

    tokenStatsDiv.textContent = parts.join(' · ');
    tokenStatsDiv.classList.remove('hidden');
  }

  function showStatus(text, type = 'info') {
    statusMessage.textContent = text;
    statusMessage.className = `status-msg ${type}`;
    statusMessage.classList.remove('hidden');
  }

  function hideStatus() {
    statusMessage.classList.add('hidden');
  }

  function setLoading(loading) {
    translateBtn.disabled = loading;
    retranslateBtn.disabled = loading;
    if (loading) {
      btnText.textContent = 'Traduction en cours...';
      btnSpinner.classList.remove('hidden');
    } else {
      btnText.textContent = 'Traduire la page';
      btnSpinner.classList.add('hidden');
    }
  }

  async function refreshPageState() {
    if (!activeTab || !activeTab.id || isRestrictedUrl(activeTab.url)) {
      pageActionsDiv.classList.add('hidden');
      return;
    }

    let state = null;
    try {
      state = await ext.tabs.sendMessage(activeTab.id, { action: 'GET_PAGE_STATE' });
    } catch (_) {
      state = null;
    }

    const index = await getCacheIndex();
    const hasCache = Boolean(index[normalizeUrl(activeTab.url)]) || Boolean(state?.hasCache);
    const translatedCount = state?.translatedCount || 0;

    if (translatedCount > 0 || hasCache) {
      pageActionsDiv.classList.remove('hidden');
      toggleOriginalBtn.disabled = translatedCount === 0;
      toggleOriginalBtn.textContent = state?.showingOriginal ? 'Traduit' : 'Original';
      clearPageCacheBtn.disabled = !hasCache;
    } else {
      pageActionsDiv.classList.add('hidden');
    }
  }

  // Initialisation
  populateModelsSelect();
  populatePresetsSelect();

  try {
    const [settings, lastStats, tabs, apiGranted] = await Promise.all([
      getSettings(),
      getLastTranslationStats(),
      ext.tabs.query({ active: true, currentWindow: true }),
      ext.permissions.contains({ origins: [API_ORIGIN_PATTERN] }).catch(() => false)
    ]);

    hasApiPermission = Boolean(apiGranted);

    apiKeyInput.value = settings.geminiApiKey || '';
    customModelInput.value = settings.customModelName || '';
    prioritizeVisibleCheckbox.checked = Boolean(settings.prioritizeVisible);
    autoFallbackCheckbox.checked = Boolean(settings.autoFallback);
    targetLangSelect.value = settings.targetLang || 'Français';
    characterGlossaryInput.value = settings.characterGlossary || '';

    if (settings.selectedModel) {
      modelSelect.value = settings.selectedModel;
      if (settings.selectedModel === 'custom') {
        customModelInput.classList.remove('hidden');
      }
    }

    renderTokenStats(lastStats);
    updateGlossaryTokenBadge();

    activeTab = tabs && tabs[0] ? tabs[0] : null;
    if (!activeTab || isRestrictedUrl(activeTab.url)) {
      currentHostSpan.textContent = 'page non supportée';
      saveSiteCheckbox.disabled = true;
      saveSiteLabel.classList.add('disabled');
    } else {
      currentOrigin = getOrigin(activeTab.url);
      currentOriginPattern = getOriginPattern(activeTab.url);
      currentHostSpan.textContent = getHostname(activeTab.url) || 'ce site';
      saveSiteCheckbox.checked = await isSiteSaved(currentOrigin);
      await refreshPageState();
    }
  } catch (err) {
    console.error('Erreur initialisation popup :', err);
  }

  const persistCurrentSettings = () => {
    saveSettings({
      geminiApiKey: apiKeyInput.value.trim(),
      selectedModel: modelSelect.value,
      customModelName: customModelInput.value.trim(),
      prioritizeVisible: prioritizeVisibleCheckbox.checked,
      autoFallback: autoFallbackCheckbox.checked,
      targetLang: targetLangSelect.value,
      characterGlossary: characterGlossaryInput.value.trim()
    }).catch(err => console.error('Erreur sauvegarde réglages :', err));
  };

  modelSelect.addEventListener('change', () => {
    if (modelSelect.value === 'custom') {
      customModelInput.classList.remove('hidden');
      customModelInput.focus();
    } else {
      customModelInput.classList.add('hidden');
    }
    updateGlossaryTokenBadge();
    persistCurrentSettings();
  });

  apiKeyInput.addEventListener('input', persistCurrentSettings);
  customModelInput.addEventListener('input', () => {
    updateGlossaryTokenBadge();
    persistCurrentSettings();
  });
  prioritizeVisibleCheckbox.addEventListener('change', persistCurrentSettings);
  autoFallbackCheckbox.addEventListener('change', persistCurrentSettings);
  targetLangSelect.addEventListener('change', persistCurrentSettings);
  characterGlossaryInput.addEventListener('input', () => {
    updateGlossaryTokenBadge();
    persistCurrentSettings();
  });

  addPresetBtn.addEventListener('click', () => {
    const preset = getPresetById(glossaryPresetSelect.value);
    if (!preset) return;

    const beforeCount = countGlossaryEntries(characterGlossaryInput.value);
    const merged = mergeGlossaryEntries(
      characterGlossaryInput.value,
      `${GLOSSARY_LEGEND}\n${preset.entries}`
    );
    const afterCount = countGlossaryEntries(merged);
    const addedCount = Math.max(0, afterCount - beforeCount);

    characterGlossaryInput.value = merged;
    updateGlossaryTokenBadge();
    persistCurrentSettings();
    glossaryPresetSelect.value = '';
    showStatus(`+${addedCount} personnage(s) de ${preset.shortTitle} ajouté(s).`, 'success');
  });

  replacePresetBtn.addEventListener('click', () => {
    const preset = getPresetById(glossaryPresetSelect.value);
    if (!preset) return;

    characterGlossaryInput.value = `${GLOSSARY_LEGEND}\n${preset.entries}`;
    updateGlossaryTokenBadge();
    persistCurrentSettings();
    glossaryPresetSelect.value = '';
    showStatus(`Glossaire remplacé par ${preset.shortTitle} (${countGlossaryEntries(preset.entries)} pers.).`, 'success');
  });

  clearGlossaryBtn.addEventListener('click', () => {
    if (!characterGlossaryInput.value.trim()) return;
    if (!confirm('Vider tout le glossaire actuel ?')) return;

    characterGlossaryInput.value = '';
    updateGlossaryTokenBadge();
    persistCurrentSettings();
    showStatus('Glossaire vidé.', 'info');
  });

  toggleApiKeyBtn.addEventListener('click', () => {
    const isPassword = apiKeyInput.type === 'password';
    apiKeyInput.type = isPassword ? 'text' : 'password';
    toggleApiKeyBtn.textContent = isPassword ? '🙈' : '👁️';
  });

  openSettingsBtn.addEventListener('click', () => {
    ext.runtime.openOptionsPage();
  });

  // Activation / désactivation sauvegarde automatique sur ce site
  saveSiteCheckbox.addEventListener('change', async () => {
    if (!currentOrigin || !currentOriginPattern) return;

    if (saveSiteCheckbox.checked) {
      // Appel direct dans le handler pour préserver le user gesture sous Firefox
      let granted = false;
      try {
        granted = await ext.permissions.request({ origins: [currentOriginPattern] });
      } catch (err) {
        console.error('Permission refusée / erreur :', err);
        granted = false;
      }

      if (!granted) {
        saveSiteCheckbox.checked = false;
        showStatus(`Autorisation requise pour sauvegarder et restaurer sur ${currentHostSpan.textContent}.`, 'error');
        return;
      }

      await setSiteSaved(currentOrigin, true);
      await ext.runtime.sendMessage({ action: 'SYNC_CONTENT_SCRIPTS' }).catch(() => {});

      if (activeTab?.id) {
        const res = await ext.tabs.sendMessage(activeTab.id, { action: 'SAVE_CURRENT_TRANSLATION' }).catch(() => null);
        if (res?.success && res.count > 0) {
          showStatus(`Sauvegarde activée (${res.count} paragraphes enregistrés).`, 'success');
        } else {
          showStatus(`Sauvegarde automatique activée sur ${currentHostSpan.textContent}.`, 'success');
        }
      }
      await refreshPageState();
    } else {
      await setSiteSaved(currentOrigin, false);
      await ext.runtime.sendMessage({ action: 'SYNC_CONTENT_SCRIPTS' }).catch(() => {});
      showStatus(`Sauvegarde automatique désactivée sur ${currentHostSpan.textContent}.`, 'info');
    }
  });

  async function ensureContentScriptsInjected(tabId) {
    try {
      await ext.tabs.sendMessage(tabId, { action: 'GET_PAGE_STATE' });
    } catch (_) {
      await ext.scripting.executeScript({
        target: { tabId },
        files: CONTENT_SCRIPT_FILES
      });
    }
  }

  async function runTranslation(forceRetranslate = false) {
    hideStatus();

    const apiKey = apiKeyInput.value.trim();
    let model = modelSelect.value;
    if (model === 'custom') {
      model = customModelInput.value.trim();
      if (!model) {
        showStatus('Veuillez saisir un nom de modèle Gemini valide.', 'error');
        customModelInput.focus();
        return;
      }
    }

    if (!apiKey) {
      showStatus('Veuillez renseigner votre clé API Gemini.', 'error');
      apiKeyInput.focus();
      return;
    }

    // Demander la permission API en premier (user gesture Firefox) si manquante
    if (!hasApiPermission) {
      let granted = false;
      try {
        granted = await ext.permissions.request({ origins: [API_ORIGIN_PATTERN] });
      } catch (_) {
        granted = false;
      }
      if (!granted) {
        showStatus("Permission d'accès à l'API Gemini refusée.", 'error');
        return;
      }
      hasApiPermission = true;
    }

    const targetLang = targetLangSelect.value;
    const glossary = characterGlossaryInput.value.trim();

    setLoading(true);
    showStatus('Initialisation et extraction du texte...', 'info');

    try {
      const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) {
        throw new Error("Impossible d'accéder à l'onglet actif.");
      }
      if (isRestrictedUrl(tab.url)) {
        throw new Error("L'extension ne peut pas s'exécuter sur cette page.");
      }

      activeTab = tab;
      await ensureContentScriptsInjected(tab.id);

      const response = await ext.tabs.sendMessage(tab.id, {
        action: 'START_TRANSLATION',
        config: {
          apiKey,
          model,
          prioritizeVisible: prioritizeVisibleCheckbox.checked,
          autoFallback: autoFallbackCheckbox.checked,
          targetLang,
          glossary,
          forceRetranslate
        }
      });

      if (response && response.success) {
        showStatus(response.message || 'Traduction terminée !', 'success');
        const lastStats = await getLastTranslationStats();
        renderTokenStats(lastStats);
    updateGlossaryTokenBadge();
        await refreshPageState();
      } else {
        throw new Error(response?.error || 'Échec de la traduction.');
      }
    } catch (err) {
      console.error(err);
      showStatus(`Erreur : ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  }

  translateBtn.addEventListener('click', () => runTranslation(false));
  retranslateBtn.addEventListener('click', () => runTranslation(true));

  toggleOriginalBtn.addEventListener('click', async () => {
    if (!activeTab?.id) return;
    try {
      const res = await ext.tabs.sendMessage(activeTab.id, { action: 'TOGGLE_ORIGINAL' });
      if (res?.success) {
        toggleOriginalBtn.textContent = res.showingOriginal ? 'Traduit' : 'Original';
      }
    } catch (err) {
      showStatus(`Erreur : ${err.message}`, 'error');
    }
  });

  async function handleExport(format) {
    if (!activeTab?.id) return;
    try {
      await ensureContentScriptsInjected(activeTab.id);
      const res = await ext.tabs.sendMessage(activeTab.id, { action: 'EXPORT_PAGE' });
      if (!res?.success || !res.paragraphs?.length) {
        throw new Error('Aucun contenu exportable trouvé sur cette page.');
      }

      const content = buildExportContent(res.title, res.url, res.paragraphs, format);
      const mime = format === 'html' ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8';
      const blob = new Blob([content], { type: mime });
      const blobUrl = URL.createObjectURL(blob);

      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `${sanitizeFilename(res.title)}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      showStatus(`Fichier ${format.toUpperCase()} téléchargé.`, 'success');
    } catch (err) {
      showStatus(`Erreur export : ${err.message}`, 'error');
    }
  }

  exportTxtBtn.addEventListener('click', () => handleExport('txt'));
  exportHtmlBtn.addEventListener('click', () => handleExport('html'));

  clearPageCacheBtn.addEventListener('click', async () => {
    if (!activeTab?.url) return;
    await deletePageCache(activeTab.url);
    showStatus('Cache de cette page supprimé.', 'info');
    await refreshPageState();
  });
});
