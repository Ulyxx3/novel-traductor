/**
 * Novel Translator AI - popup.js
 * Gère la configuration, le stockage local et le déclenchement de la traduction
 */

document.addEventListener('DOMContentLoaded', async () => {
  const apiKeyInput = document.getElementById('apiKey');
  const toggleApiKeyBtn = document.getElementById('toggleApiKey');
  const modelSelect = document.getElementById('model');
  const targetLangSelect = document.getElementById('targetLang');
  const characterGlossaryInput = document.getElementById('characterGlossary');
  const translateBtn = document.getElementById('translateBtn');
  const btnText = translateBtn.querySelector('.btn-text');
  const btnSpinner = translateBtn.querySelector('.btn-spinner');
  const statusMessage = document.getElementById('statusMessage');

  const customModelInput = document.getElementById('customModel');
  const prioritizeVisibleCheckbox = document.getElementById('prioritizeVisible');

  // 1. Charger les réglages enregistrés depuis chrome.storage.local
  try {
    const data = await chrome.storage.local.get([
      'geminiApiKey',
      'selectedModel',
      'customModelName',
      'prioritizeVisible',
      'targetLang',
      'characterGlossary'
    ]);

    if (data.geminiApiKey) apiKeyInput.value = data.geminiApiKey;
    if (data.customModelName) customModelInput.value = data.customModelName;
    if (data.prioritizeVisible !== undefined) {
      prioritizeVisibleCheckbox.checked = Boolean(data.prioritizeVisible);
    }
    if (data.selectedModel) {
      modelSelect.value = data.selectedModel;
      if (data.selectedModel === 'custom') {
        customModelInput.classList.remove('hidden');
      }
    }
    if (data.targetLang) targetLangSelect.value = data.targetLang;
    if (data.characterGlossary) characterGlossaryInput.value = data.characterGlossary;
  } catch (err) {
    console.error('Erreur lors du chargement des réglages :', err);
  }

  // 2. Sauvegarde automatique à la saisie / changement
  const saveSettings = () => {
    chrome.storage.local.set({
      geminiApiKey: apiKeyInput.value.trim(),
      selectedModel: modelSelect.value,
      customModelName: customModelInput.value.trim(),
      prioritizeVisible: prioritizeVisibleCheckbox.checked,
      targetLang: targetLangSelect.value,
      characterGlossary: characterGlossaryInput.value.trim()
    });
  };

  modelSelect.addEventListener('change', () => {
    if (modelSelect.value === 'custom') {
      customModelInput.classList.remove('hidden');
      customModelInput.focus();
    } else {
      customModelInput.classList.add('hidden');
    }
    saveSettings();
  });

  apiKeyInput.addEventListener('input', saveSettings);
  customModelInput.addEventListener('input', saveSettings);
  prioritizeVisibleCheckbox.addEventListener('change', saveSettings);
  targetLangSelect.addEventListener('change', saveSettings);
  characterGlossaryInput.addEventListener('input', saveSettings);

  // 3. Basculer la visibilité de la clé API
  toggleApiKeyBtn.addEventListener('click', () => {
    const isPassword = apiKeyInput.type === 'password';
    apiKeyInput.type = isPassword ? 'text' : 'password';
    toggleApiKeyBtn.textContent = isPassword ? '🙈' : '👁️';
  });

  // 4. Gestion des messages de statut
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
    if (loading) {
      btnText.textContent = 'Traduction en cours...';
      btnSpinner.classList.remove('hidden');
    } else {
      btnText.textContent = 'Traduire la page';
      btnSpinner.classList.add('hidden');
    }
  }

  // 5. Clic sur "Traduire la page"
  translateBtn.addEventListener('click', async () => {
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
    const targetLang = targetLangSelect.value;
    const glossary = characterGlossaryInput.value.trim();

    if (!apiKey) {
      showStatus('Veuillez renseigner votre clé API Gemini.', 'error');
      apiKeyInput.focus();
      return;
    }

    setLoading(true);
    showStatus('Initialisation et extraction du texte...', 'info');

    try {
      // Obtenir l'onglet actif
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) {
        throw new Error("Impossible d'accéder à l'onglet actif.");
      }

      // Vérifier si l'URL est supportée
      if (tab.url.startsWith('chrome://') || tab.url.startsWith('edge://') || tab.url.startsWith('about:')) {
        throw new Error("L'extension ne peut pas s'exécuter sur les pages internes du navigateur.");
      }

      // S'assurer que le content script est injecté (au cas où la page était déjà ouverte avant installation)
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js']
      }).catch(() => {
        // Déjà injecté ou géré par activeTab
      });

      // Envoyer l'ordre de démarrage au Content Script
      const response = await chrome.tabs.sendMessage(tab.id, {
        action: 'START_TRANSLATION',
        config: {
          apiKey,
          model,
          prioritizeVisible: prioritizeVisibleCheckbox.checked,
          targetLang,
          glossary
        }
      });

      if (response && response.success) {
        showStatus(response.message || 'Traduction démarrée sur la page !', 'success');
      } else {
        throw new Error(response?.error || 'Échec de démarrage de la traduction.');
      }
    } catch (err) {
      console.error(err);
      showStatus(`Erreur : ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });
});
