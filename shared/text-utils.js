/**
 * Utilitaires purs de texte, hachage, chunking dynamique, parsing et export
 */
(() => {
  if (globalThis.NTText) return;

  const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|ref$|mc_cid$|mc_eid$|igshid$)/i;

  function hashText(str) {
    const input = String(str || '');
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function normalizeUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      const url = new URL(rawUrl);
      url.hash = '';
      const kept = [];
      for (const [key, value] of url.searchParams.entries()) {
        if (!TRACKING_PARAMS.test(key)) {
          kept.push([key, value]);
        }
      }
      kept.sort((a, b) => {
        if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
        return a[1] < b[1] ? -1 : (a[1] > b[1] ? 1 : 0);
      });
      const qs = kept.length > 0
        ? '?' + kept.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
        : '';
      return `${url.origin}${url.pathname}${qs}`;
    } catch (_) {
      return rawUrl;
    }
  }

  function isTranslatable(text) {
    const trimmed = String(text || '').trim();
    if (trimmed.length <= 5) return false;
    if (/^https?:\/\/\S+$/i.test(trimmed)) return false;
    return /\p{L}/u.test(trimmed);
  }

  function estimateTokens(text) {
    return Math.ceil(String(text || '').length / 3.5);
  }

  function cleanGlossary(glossary) {
    if (!glossary) return '';
    return String(glossary)
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line.length > 0)
      .join('\n');
  }

  function getGlossaryEntryKey(line) {
    const colonIdx = line.indexOf(':');
    const head = colonIdx >= 0 ? line.slice(0, colonIdx) : line;
    return head.trim().toLowerCase();
  }

  function mergeGlossaryEntries(existing, addition) {
    const existingLines = cleanGlossary(existing).split('\n').filter(Boolean);
    const additionLines = cleanGlossary(addition).split('\n').filter(Boolean);

    const seenKeys = new Set();
    const merged = [];

    for (const line of existingLines) {
      const key = getGlossaryEntryKey(line);
      if (key) seenKeys.add(key);
      merged.push(line);
    }

    for (const line of additionLines) {
      const key = getGlossaryEntryKey(line);
      if (!key) continue;
      if (key === 'légende' && seenKeys.has('légende')) continue;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        merged.push(line);
      }
    }

    return merged.join('\n');
  }

  function countGlossaryEntries(glossary) {
    const cleaned = cleanGlossary(glossary);
    if (!cleaned) return 0;
    return cleaned
      .split('\n')
      .filter(line => {
        const lower = line.toLowerCase();
        return !lower.startsWith('légende:') && !lower.startsWith('#');
      })
      .length;
  }

  function buildSystemInstruction(targetLang, glossary) {
    const cleaned = cleanGlossary(glossary);
    const glossaryBlock = cleaned ? `\nGlossary (mandatory):\n${cleaned}` : '';
    return (
      `Literary webnovel translator. Translate numbered paragraphs [1], [2]... into ${targetLang}.\n` +
      `Rules:\n` +
      `- Keep style, tone, and dialogue natural. No omissions, summaries, or notes.\n` +
      `- Preserve exact numbering [1], [2]... (one paragraph per index).\n` +
      `- Strictly respect character genders and grammatical agreement.${glossaryBlock}`
    );
  }

  function formatIndexedInput(paragraphs) {
    return paragraphs
      .map((p, idx) => `[${idx + 1}] ${String(p || '').replace(/\s*\n+\s*/g, ' ').trim()}`)
      .join('\n');
  }

  function deduplicateTexts(items) {
    const unique = [];
    const groups = new Map();

    for (const item of items) {
      const hash = item.hash || hashText(item.text);
      if (!groups.has(hash)) {
        groups.set(hash, []);
        unique.push({ hash, text: item.text });
      }
      groups.get(hash).push(item);
    }

    return { unique, groups };
  }

  function getEffectiveMaxChunkChars(profile, baseTokens = 0) {
    const tpm = Number(profile?.tpm || 60000);
    const maxChunkChars = Number(profile?.maxChunkChars || 10000);
    const tpmBudgetChars = Math.floor((tpm * 0.45 - baseTokens - 40) * 3.5);
    return Math.max(1000, Math.min(maxChunkChars, tpmBudgetChars));
  }

  function buildDynamicChunks(uniqueItems, profile, baseTokens = 0, maxItemsPerChunk = 50) {
    if (!Array.isArray(uniqueItems) || uniqueItems.length === 0) return [];

    const maxChars = getEffectiveMaxChunkChars(profile, baseTokens);
    const chunks = [];
    let current = [];
    let currentChars = 0;

    for (const item of uniqueItems) {
      const itemChars = String(item.text || '').length + 8;
      const wouldExceedChars = current.length > 0 && currentChars + itemChars > maxChars;
      const wouldExceedCount = current.length >= maxItemsPerChunk;

      if (wouldExceedChars || wouldExceedCount) {
        chunks.push(current);
        current = [];
        currentChars = 0;
      }

      current.push(item);
      currentChars += itemChars;
    }

    if (current.length > 0) {
      chunks.push(current);
    }

    return chunks;
  }

  function parseIndexedResponse(outputText, expectedCount) {
    const text = String(outputText || '');
    const result = [];
    const lines = text.split(/\r?\n/);
    let currentIndex = -1;
    let currentText = '';

    for (const line of lines) {
      const match = line.match(/^\s*\[(\d+)\]\s*(.*)/);
      if (match) {
        if (currentIndex >= 1) {
          result[currentIndex - 1] = currentText.trim();
        }
        currentIndex = parseInt(match[1], 10);
        currentText = match[2];
      } else if (currentIndex >= 1) {
        currentText = currentText ? `${currentText}\n${line}` : line;
      }
    }

    if (currentIndex >= 1) {
      result[currentIndex - 1] = currentText.trim();
    }

    if (result.filter(Boolean).length === 0) {
      let fallback = text
        .split(/\r?\n\s*\r?\n/)
        .map(p => p.replace(/^\s*\[\d+\]\s*/, '').trim())
        .filter(Boolean);

      if (fallback.length !== expectedCount && expectedCount > 1) {
        const byLine = text
          .split(/\r?\n/)
          .map(p => p.replace(/^\s*\[\d+\]\s*/, '').trim())
          .filter(Boolean);
        if (byLine.length === expectedCount) {
          fallback = byLine;
        }
      }

      const finalFallback = [];
      for (let i = 0; i < expectedCount; i++) {
        finalFallback[i] = fallback[i] || '';
      }
      return finalFallback;
    }

    const finalParagraphs = [];
    for (let i = 0; i < expectedCount; i++) {
      finalParagraphs[i] = result[i] || '';
    }
    return finalParagraphs;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeFilename(title) {
    const cleaned = String(title || '')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80);
    return cleaned || 'novel-translation';
  }

  function buildExportContent(title, url, paragraphs, format = 'txt') {
    const safeTitle = String(title || 'Chapitre traduit').trim();
    const safeUrl = String(url || '').trim();
    const cleanParagraphs = (paragraphs || []).map(p => String(p || '').trim()).filter(Boolean);

    if (format === 'html') {
      const paragraphsHtml = cleanParagraphs.map(p => `    <p>${escapeHtml(p)}</p>`).join('\n');
      const safeHref = /^https?:\/\//i.test(safeUrl) ? escapeHtml(safeUrl) : '#';
      return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(safeTitle)}</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      max-width: 740px;
      margin: 2.5rem auto;
      padding: 0 1.25rem;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 1.1rem;
      line-height: 1.75;
    }
    header {
      border-bottom: 1px solid rgba(128, 128, 128, 0.3);
      margin-bottom: 2rem;
      padding-bottom: 1rem;
    }
    h1 { font-size: 1.6rem; line-height: 1.3; margin: 0 0 0.5rem; }
    .source { font-family: system-ui, sans-serif; font-size: 0.85rem; opacity: 0.75; word-break: break-all; }
    p { margin: 0 0 1.1rem; }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(safeTitle)}</h1>
    <div class="source">Source : <a href="${safeHref}">${escapeHtml(safeUrl)}</a></div>
  </header>
  <main>
${paragraphsHtml}
  </main>
</body>
</html>
`;
    }

    return `${safeTitle}\nSource : ${safeUrl}\n\n${cleanParagraphs.join('\n\n')}\n`;
  }

  const api = {
    hashText,
    normalizeUrl,
    isTranslatable,
    estimateTokens,
    cleanGlossary,
    mergeGlossaryEntries,
    countGlossaryEntries,
    buildSystemInstruction,
    formatIndexedInput,
    deduplicateTexts,
    getEffectiveMaxChunkChars,
    buildDynamicChunks,
    parseIndexedResponse,
    escapeHtml,
    sanitizeFilename,
    buildExportContent
  };

  globalThis.NTText = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
