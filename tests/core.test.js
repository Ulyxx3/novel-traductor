const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Compat = require('../shared/compat.js');
const Models = require('../shared/models.js');
const Text = require('../shared/text-utils.js');
const Presets = require('../shared/presets.js');

describe('Compat helpers', () => {
  it('detects restricted URLs properly', () => {
    assert.equal(Compat.isRestrictedUrl('chrome://extensions'), true);
    assert.equal(Compat.isRestrictedUrl('about:debugging'), true);
    assert.equal(Compat.isRestrictedUrl('moz-extension://uuid/popup.html'), true);
    assert.equal(Compat.isRestrictedUrl('https://addons.mozilla.org/fr/firefox/'), true);
    assert.equal(Compat.isRestrictedUrl('https://www.royalroad.com/fiction/123'), false);
    assert.equal(Compat.isRestrictedUrl('http://localhost:3000/ch1'), false);
  });

  it('extracts origin and pattern for HTTP/HTTPS', () => {
    assert.equal(Compat.getOrigin('https://example.com/ch/1?a=1'), 'https://example.com');
    assert.equal(Compat.getOriginPattern('https://example.com/ch/1'), 'https://example.com/*');
    assert.equal(Compat.getOrigin('about:blank'), null);
  });
});

describe('Models & Fallback', () => {
  it('migrates legacy and renamed models', () => {
    assert.equal(Models.migrateModelId('gemini-3-flash'), 'gemini-3-flash-preview');
    assert.equal(Models.migrateModelId('gemini-3.7-flash'), Models.DEFAULT_MODEL);
    assert.equal(Models.migrateModelId('gemini-3.5-flash'), Models.DEFAULT_MODEL);
    assert.equal(Models.migrateModelId('gemini-2.5-flash'), Models.DEFAULT_MODEL);
    assert.equal(Models.migrateModelId('models/gemini-4-hydrogen'), 'gemini-4-hydrogen');
  });

  it('configures thinkingLevel LOW on gemini-4-hydrogen and MINIMAL on flash-lite', () => {
    assert.deepEqual(Models.getModelProfile('gemini-4-hydrogen').thinkingConfig, { thinkingLevel: 'LOW' });
    assert.deepEqual(Models.getModelProfile('gemini-3.5-flash-lite').thinkingConfig, { thinkingLevel: 'MINIMAL' });
    assert.deepEqual(Models.getModelProfile('gemini-2.5-flash-lite').thinkingConfig, { thinkingBudget: 0 });
  });

  it('returns next fallback model skipping exhausted ones', () => {
    const next1 = Models.getNextFallbackModel('gemini-4-hydrogen', new Set(['gemini-3.8-flash']));
    assert.equal(next1, 'gemini-3.6-flash');

    const nextCustom = Models.getNextFallbackModel('my-custom-model', new Set(['gemini-4-hydrogen']));
    assert.equal(nextCustom, 'gemini-3.8-flash');

    const allExhausted = new Set(Models.FALLBACK_ORDER);
    assert.equal(Models.getNextFallbackModel('gemini-4-hydrogen', allExhausted), null);
  });
});

describe('Text utilities', () => {
  it('normalizes URLs by removing hash and tracking params and sorting query params', () => {
    const normalized = Text.normalizeUrl(
      'https://example.com/novel/ch-1?utm_source=x&b=2&fbclid=123&a=1#comments'
    );
    assert.equal(normalized, 'https://example.com/novel/ch-1?a=1&b=2');
  });

  it('filters non-translatable strings accurately', () => {
    assert.equal(Text.isTranslatable(''), false);
    assert.equal(Text.isTranslatable('...'), false);
    assert.equal(Text.isTranslatable('123456'), false);
    assert.equal(Text.isTranslatable('* * * * *'), false);
    assert.equal(Text.isTranslatable('https://example.com/chapter-2'), false);
    assert.equal(Text.isTranslatable('Hi!'), false);

    assert.equal(Text.isTranslatable('Hello world!'), true);
    assert.equal(Text.isTranslatable('Bonjour le monde.'), true);
    assert.equal(Text.isTranslatable('日本語のテスト文章'), true);
  });

  it('computes stable deterministic FNV-1a hashes', () => {
    const h1 = Text.hashText('Arthur looked at the sky.');
    const h2 = Text.hashText('Arthur looked at the sky.');
    const h3 = Text.hashText('Tessia smiled softly.');
    assert.match(h1, /^[0-9a-f]{8}$/);
    assert.equal(h1, h2);
    assert.notEqual(h1, h3);
  });

  it('deduplicates repeated paragraphs while preserving order and all references', () => {
    const items = [
      { id: 1, text: 'Chapter 1', hash: Text.hashText('Chapter 1') },
      { id: 2, text: 'Next Chapter', hash: Text.hashText('Next Chapter') },
      { id: 3, text: 'Chapter 1', hash: Text.hashText('Chapter 1') }
    ];
    const { unique, groups } = Text.deduplicateTexts(items);
    assert.equal(unique.length, 2);
    assert.equal(unique[0].text, 'Chapter 1');
    assert.equal(unique[1].text, 'Next Chapter');
    assert.equal(groups.get(unique[0].hash).length, 2);
  });

  it('chunks dynamically respecting Gemma 4 16K TPM ceiling and keeping oversized single items', () => {
    const gemma = Models.getModelProfile('gemma-4-31b-it');
    const items = Array.from({ length: 20 }, (_, i) => ({
      hash: `h${i}`,
      text: 'A'.repeat(900)
    }));
    const chunks = Text.buildDynamicChunks(items, gemma, 300);
    assert.ok(chunks.length >= 5);
    assert.equal(chunks.flat().length, 20);

    const maxChars = Text.getEffectiveMaxChunkChars(gemma, 300);
    assert.ok(maxChars <= 3500);
    for (const ch of chunks) {
      const totalChars = ch.reduce((s, x) => s + x.text.length, 0);
      assert.ok(totalChars <= maxChars || ch.length === 1);
    }

    const oversized = [{ hash: 'big', text: 'B'.repeat(8000) }];
    const bigChunks = Text.buildDynamicChunks(oversized, gemma, 300);
    assert.equal(bigChunks.length, 1);
    assert.equal(bigChunks[0].length, 1);
  });

  it('parses indexed responses with single newlines, double newlines, multiline and fallback', () => {
    const single = Text.parseIndexedResponse('[1] Bonjour.\n[2] Au revoir.', 2);
    assert.deepEqual(single, ['Bonjour.', 'Au revoir.']);

    const multi = Text.parseIndexedResponse('[1] Ligne 1\nLigne 2\n\n[2] Suite.', 2);
    assert.deepEqual(multi, ['Ligne 1\nLigne 2', 'Suite.']);

    const fallback = Text.parseIndexedResponse('Premier.\n\nDeuxième.', 2);
    assert.deepEqual(fallback, ['Premier.', 'Deuxième.']);
  });

  it('keeps the full glossary in buildSystemInstruction while removing blank lines', () => {
    const glossary = '\n  Arthur: Homme  \n\nTessia: Femme\n  Sylvie: Dragonne  \n';
    const sys = Text.buildSystemInstruction('Français', glossary);
    assert.ok(sys.includes('Arthur: Homme'));
    assert.ok(sys.includes('Tessia: Femme'));
    assert.ok(sys.includes('Sylvie: Dragonne'));
    assert.ok(!sys.includes('\n\n'));
  });

  it('builds TXT and XSS-safe HTML exports', () => {
    const txt = Text.buildExportContent('Mon Chapitre', 'https://example.com', ['Para 1', 'Para 2'], 'txt');
    assert.ok(txt.includes('Mon Chapitre\nSource : https://example.com\n\nPara 1\n\nPara 2'));

    const html = Text.buildExportContent(
      'Chapitre <script>alert(1)</script>',
      'https://example.com?a=1&b=2',
      ['Texte <b>gras</b>'],
      'html'
    );
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('&lt;b&gt;gras&lt;/b&gt;'));
    assert.ok(!html.includes('<script>alert(1)</script>'));
  });

  it('merges glossary entries without duplicating keys or legend and preserves user edits', () => {
    const existing = `${Presets.GLOSSARY_LEGEND}\nArthur: H, note perso\nTessia: F, elfe`;
    const addition = `${Presets.GLOSSARY_LEGEND}\narthur: H, autre description\nSylvie: F, dragonne`;
    const merged = Text.mergeGlossaryEntries(existing, addition);
    const lines = merged.split('\n');

    assert.equal(lines.length, 4);
    assert.equal(lines[0], Presets.GLOSSARY_LEGEND);
    assert.equal(lines[1], 'Arthur: H, note perso');
    assert.equal(lines[2], 'Tessia: F, elfe');
    assert.equal(lines[3], 'Sylvie: F, dragonne');
    assert.equal(Text.countGlossaryEntries(merged), 3);
  });
});

describe('Glossary presets', () => {
  it('validates structure, uniqueness of character keys, and tricky genders', () => {
    assert.ok(Array.isArray(Presets.PRESETS));
    assert.ok(Presets.PRESETS.length >= 9);

    for (const preset of Presets.PRESETS) {
      assert.ok(preset.id);
      assert.ok(preset.title);
      assert.ok(preset.shortTitle);
      assert.ok(preset.entries && preset.entries.length > 0);

      const lines = preset.entries.split('\n');
      const seen = new Set();
      for (const line of lines) {
        const key = line.split(':')[0].trim().toLowerCase();
        assert.ok(key.length > 0, `Empty key in preset ${preset.id}`);
        assert.equal(seen.has(key), false, `Duplicate key "${key}" in preset ${preset.id}`);
        seen.add(key);
      }
    }

    const tensura = Presets.getPresetById('tensura');
    assert.ok(tensura);
    assert.ok(Text.countGlossaryEntries(tensura.entries) >= 110);
    assert.match(tensura.entries, /Rimuru Tempest \/ Limule: N\/H/);
    assert.match(tensura.entries, /Ciel \/ Raphael \/ Grand Sage: F/);
    assert.match(tensura.entries, /Testarossa \/ Blanc: F/);
    assert.match(tensura.entries, /Guy Crimson \/ Gii \/ Rouge: H/);

    const overlord = Presets.getPresetById('overlord');
    assert.match(overlord.entries, /Mare Bello Fiore: H/);

    const rezero = Presets.getPresetById('rezero');
    assert.match(rezero.entries, /Felix Argyle \/ Ferris: H/);

    const mushoku = Presets.getPresetById('mushoku');
    assert.match(mushoku.entries, /Sylphiette \/ Fitz: F/);
  });
});
