/**
 * Novel Translator AI - settings.js
 * Gestion complète des sites sauvegardés, du cache local et du suivi des quotas
 */

document.addEventListener('DOMContentLoaded', async () => {
  const { ext, formatBytes, formatNumber } = globalThis.NTCompat;
  const { MODELS, getModelProfile } = globalThis.NTModels;
  const {
    estimateTokens,
    mergeGlossaryEntries,
    countGlossaryEntries
  } = globalThis.NTText;
  const { GLOSSARY_LEGEND, PRESETS } = globalThis.NTPresets;
  const {
    getSettings,
    saveSettings,
    getSavedSites,
    setSiteSaved,
    getCacheIndex,
    deletePageCache,
    deleteSiteCache,
    clearAllCache,
    getTodayUsage,
    resetTodayUsage
  } = globalThis.NTStorage;

  const bannerMsg = document.getElementById('bannerMsg');
  const totalSitesEl = document.getElementById('totalSites');
  const totalChaptersEl = document.getElementById('totalChapters');
  const totalSizeEl = document.getElementById('totalSize');
  const sitesListEl = document.getElementById('sitesList');
  const clearAllCacheBtn = document.getElementById('clearAllCacheBtn');
  const presetsListEl = document.getElementById('presetsList');
  const usageTableBody = document.getElementById('usageTableBody');
  const resetUsageBtn = document.getElementById('resetUsageBtn');

  function showBanner(text, type = 'info') {
    bannerMsg.textContent = text;
    bannerMsg.className = `banner-msg ${type}`;
    bannerMsg.classList.remove('hidden');
  }

  function formatDate(ts) {
    if (!ts) return '—';
    return new Date(ts).toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  async function renderCacheSection() {
    const [savedSites, cacheIndex] = await Promise.all([
      getSavedSites(),
      getCacheIndex()
    ]);

    const chaptersByOrigin = new Map();
    let totalChapters = 0;
    let totalBytes = 0;

    for (const [url, meta] of Object.entries(cacheIndex)) {
      totalChapters++;
      totalBytes += Number(meta.byteSize || 0);
      const origin = meta.origin || 'Origine inconnue';
      if (!chaptersByOrigin.has(origin)) {
        chaptersByOrigin.set(origin, []);
      }
      chaptersByOrigin.get(origin).push({ url, ...meta });
    }

    const allOrigins = Array.from(
      new Set([...Object.keys(savedSites), ...chaptersByOrigin.keys()])
    ).sort();

    totalSitesEl.textContent = formatNumber(allOrigins.length);
    totalChaptersEl.textContent = formatNumber(totalChapters);
    totalSizeEl.textContent = formatBytes(totalBytes);

    sitesListEl.innerHTML = '';

    if (allOrigins.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Aucun site sauvegardé et aucun chapitre en cache pour le moment.';
      sitesListEl.appendChild(empty);
      return;
    }

    for (const origin of allOrigins) {
      const siteCfg = savedSites[origin] || { enabled: false };
      const chapters = (chaptersByOrigin.get(origin) || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      const siteBytes = chapters.reduce((s, c) => s + Number(c.byteSize || 0), 0);

      const card = document.createElement('div');
      card.className = 'site-card';

      const row = document.createElement('div');
      row.className = 'site-row';

      const info = document.createElement('div');
      info.className = 'site-info';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Boolean(siteCfg.enabled);
      checkbox.title = 'Activer/désactiver la sauvegarde auto sur ce site';

      checkbox.addEventListener('change', async () => {
        if (checkbox.checked) {
          let granted = false;
          try {
            granted = await ext.permissions.request({ origins: [`${origin}/*`] });
          } catch (_) {
            granted = false;
          }
          if (!granted) {
            checkbox.checked = false;
            showBanner(`Autorisation refusée pour ${origin}.`, 'error');
            return;
          }
        }
        await setSiteSaved(origin, checkbox.checked);
        await ext.runtime.sendMessage({ action: 'SYNC_CONTENT_SCRIPTS' }).catch(() => {});
        showBanner(
          checkbox.checked
            ? `Sauvegarde auto activée pour ${origin}.`
            : `Sauvegarde auto désactivée pour ${origin}.`,
          'success'
        );
        await renderCacheSection();
      });

      const textBox = document.createElement('div');
      const hostEl = document.createElement('div');
      hostEl.className = 'site-host';
      hostEl.textContent = origin.replace(/^https?:\/\//, '');

      const metaEl = document.createElement('div');
      metaEl.className = 'site-meta';
      metaEl.textContent = `${chapters.length} chapitre(s) · ${formatBytes(siteBytes)}`;

      textBox.appendChild(hostEl);
      textBox.appendChild(metaEl);
      info.appendChild(checkbox);
      info.appendChild(textBox);

      const actions = document.createElement('div');
      actions.className = 'site-actions';

      const deleteSiteBtn = document.createElement('button');
      deleteSiteBtn.type = 'button';
      deleteSiteBtn.className = 'btn btn-danger btn-small';
      deleteSiteBtn.textContent = 'Supprimer le site';
      deleteSiteBtn.addEventListener('click', async () => {
        if (!confirm(`Supprimer le site ${origin} et ses ${chapters.length} chapitre(s) en cache ?`)) {
          return;
        }
        await deleteSiteCache(origin, true);
        await ext.runtime.sendMessage({ action: 'SYNC_CONTENT_SCRIPTS' }).catch(() => {});
        showBanner(`Site ${origin} et son cache supprimés.`, 'success');
        await renderCacheSection();
      });

      actions.appendChild(deleteSiteBtn);
      row.appendChild(info);
      row.appendChild(actions);
      card.appendChild(row);

      if (chapters.length > 0) {
        const details = document.createElement('details');
        details.className = 'chapters-details';

        const summary = document.createElement('summary');
        summary.textContent = `Voir les chapitres (${chapters.length})`;
        details.appendChild(summary);

        const list = document.createElement('div');
        list.className = 'chapters-list';

        for (const ch of chapters) {
          const chRow = document.createElement('div');
          chRow.className = 'chapter-row';

          const chMain = document.createElement('div');
          chMain.className = 'chapter-main';

          const chTitle = document.createElement('div');
          chTitle.className = 'chapter-title';
          chTitle.textContent = ch.title || ch.url;
          chTitle.title = ch.url;

          const chMeta = document.createElement('div');
          chMeta.className = 'chapter-meta';
          const modelLabel = ch.model ? getModelProfile(ch.model).label : '—';
          chMeta.textContent = `${ch.count || 0} paragraphes · ${ch.targetLang || '—'} · ${modelLabel} · ${formatDate(ch.updatedAt)}`;

          chMain.appendChild(chTitle);
          chMain.appendChild(chMeta);

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn btn-danger btn-small';
          delBtn.textContent = 'Supprimer';
          delBtn.addEventListener('click', async () => {
            await deletePageCache(ch.url);
            showBanner('Chapitre supprimé du cache.', 'success');
            await renderCacheSection();
          });

          chRow.appendChild(chMain);
          chRow.appendChild(delBtn);
          list.appendChild(chRow);
        }

        details.appendChild(list);
        card.appendChild(details);
      }

      sitesListEl.appendChild(card);
    }
  }

  function renderPresetsSection() {
    presetsListEl.innerHTML = '';

    for (const preset of PRESETS) {
      const charCount = countGlossaryEntries(preset.entries);
      const tokenEst = estimateTokens(`${GLOSSARY_LEGEND}\n${preset.entries}`);

      const card = document.createElement('div');
      card.className = 'site-card';

      const row = document.createElement('div');
      row.className = 'site-row';

      const info = document.createElement('div');
      const titleEl = document.createElement('div');
      titleEl.className = 'site-host';
      titleEl.textContent = preset.title;

      const metaEl = document.createElement('div');
      metaEl.className = 'site-meta';
      metaEl.textContent = `${formatNumber(charCount)} personnages · ~${formatNumber(tokenEst)} tokens`;

      info.appendChild(titleEl);
      info.appendChild(metaEl);

      const actions = document.createElement('div');
      actions.className = 'site-actions';

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'btn btn-secondary btn-small';
      addBtn.textContent = '+ Ajouter au glossaire';
      addBtn.addEventListener('click', async () => {
        const settings = await getSettings();
        const beforeCount = countGlossaryEntries(settings.characterGlossary);
        const merged = mergeGlossaryEntries(
          settings.characterGlossary,
          `${GLOSSARY_LEGEND}\n${preset.entries}`
        );
        const afterCount = countGlossaryEntries(merged);
        const added = Math.max(0, afterCount - beforeCount);
        await saveSettings({ characterGlossary: merged });
        showBanner(`+${added} personnage(s) de « ${preset.shortTitle} » ajouté(s) au glossaire.`, 'success');
      });

      const replaceBtn = document.createElement('button');
      replaceBtn.type = 'button';
      replaceBtn.className = 'btn btn-danger btn-small';
      replaceBtn.textContent = 'Remplacer';
      replaceBtn.addEventListener('click', async () => {
        if (!confirm(`Remplacer tout votre glossaire actuel par « ${preset.shortTitle} » ?`)) {
          return;
        }
        await saveSettings({ characterGlossary: `${GLOSSARY_LEGEND}\n${preset.entries}` });
        showBanner(`Glossaire remplacé par « ${preset.shortTitle} » (${charCount} personnages).`, 'success');
      });

      actions.appendChild(addBtn);
      actions.appendChild(replaceBtn);
      row.appendChild(info);
      row.appendChild(actions);
      card.appendChild(row);

      const details = document.createElement('details');
      details.className = 'chapters-details';

      const summary = document.createElement('summary');
      summary.textContent = `Aperçu de la liste (${charCount} personnages)`;
      details.appendChild(summary);

      const pre = document.createElement('pre');
      pre.className = 'preset-preview';
      pre.textContent = preset.entries;
      details.appendChild(pre);

      card.appendChild(details);
      presetsListEl.appendChild(card);
    }
  }

  async function renderUsageSection() {
    const today = await getTodayUsage();
    usageTableBody.innerHTML = '';

    for (const model of MODELS) {
      const stats = today[model.id] || {
        requests: 0,
        promptTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0
      };

      const isExhausted = Boolean(stats.exhaustedAt) || stats.requests >= model.rpd;
      const pct = Math.min(100, Math.round((stats.requests / model.rpd) * 100));

      const tr = document.createElement('tr');

      const tdModel = document.createElement('td');
      const nameDiv = document.createElement('div');
      nameDiv.className = 'model-name';
      nameDiv.textContent = model.label;
      const idDiv = document.createElement('div');
      idDiv.className = 'model-id';
      idDiv.textContent = `${model.id} · ${model.rpm} RPM · ${formatNumber(model.tpm)} TPM`;
      tdModel.appendChild(nameDiv);
      tdModel.appendChild(idDiv);

      const tdQuota = document.createElement('td');
      tdQuota.className = 'quota-cell';
      const quotaText = document.createElement('div');
      quotaText.textContent = `${formatNumber(stats.requests)} / ${formatNumber(model.rpd)}`;
      const track = document.createElement('div');
      track.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className = `progress-fill${isExhausted ? ' exhausted' : ''}`;
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      tdQuota.appendChild(quotaText);
      tdQuota.appendChild(track);

      const tdIn = document.createElement('td');
      tdIn.textContent = formatNumber(stats.promptTokens);

      const tdOut = document.createElement('td');
      tdOut.textContent = formatNumber(stats.outputTokens);

      const tdThink = document.createElement('td');
      tdThink.textContent = formatNumber(stats.thinkingTokens);

      const tdStatus = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `status-badge ${isExhausted ? 'badge-exhausted' : 'badge-ok'}`;
      badge.textContent = isExhausted ? 'Épuisé' : 'OK';
      tdStatus.appendChild(badge);

      tr.appendChild(tdModel);
      tr.appendChild(tdQuota);
      tr.appendChild(tdIn);
      tr.appendChild(tdOut);
      tr.appendChild(tdThink);
      tr.appendChild(tdStatus);

      usageTableBody.appendChild(tr);
    }
  }

  clearAllCacheBtn.addEventListener('click', async () => {
    if (!confirm('Vider tout le cache et réinitialiser la liste des sites sauvegardés ?')) {
      return;
    }
    await clearAllCache(true);
    await ext.runtime.sendMessage({ action: 'SYNC_CONTENT_SCRIPTS' }).catch(() => {});
    showBanner('Tout le cache et la liste des sites ont été vidés.', 'success');
    await renderCacheSection();
  });

  resetUsageBtn.addEventListener('click', async () => {
    await resetTodayUsage();
    showBanner('Compteurs du jour réinitialisés.', 'success');
    await renderUsageSection();
  });

  renderPresetsSection();
  await Promise.all([renderCacheSection(), renderUsageSection()]);
});
