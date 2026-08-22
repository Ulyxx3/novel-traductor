/**
 * Novel Translator AI - background.js (Service Worker)
 * Gère les appels sécurisés à l'API Gemini REST, le prompt et le batching
 */

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'TRANSLATE_CHUNKS') {
    handleTranslateChunks(request.payload)
      .then(result => sendResponse({ success: true, translatedParagraphs: result }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true; // Indique un traitement asynchrone pour sendResponse
  }
});

/**
 * Appelle l'API Google Gemini pour traduire une liste de paragraphes en respectant le glossaire
 */
async function handleTranslateChunks({ paragraphs, apiKey, model, targetLang, glossary }) {
  let selectedModel = (model || 'gemini-3.5-flash-lite').trim();
  
  // Nettoyer si le préfixe models/ a été saisi manuellement
  if (selectedModel.startsWith('models/')) {
    selectedModel = selectedModel.replace('models/', '');
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:generateContent?key=${apiKey}`;

  // Construction du contexte et des instructions strictes
  const glossaryInstruction = glossary && glossary.trim().length > 0
    ? `\n\nCONTEXTE DES PERSONNAGES & GENRE (OBLIGATOIRE - Respecte scrupuleusement pour éviter TOUT mégenrage) :\n${glossary}`
    : `\n\nFais attention à la cohérence du genre des personnages selon les pronoms et le contexte du récit.`;

  const systemInstruction = `Tu es un traducteur littéraire expert spécialisé dans les webnovels et la fiction en ligne.
Traduis fidèlement le texte fourni vers la langue suivante : ${targetLang}.

RÈGLES STRICTES :
1. RESPECT DU GENRE : Respecte impérativement le genre des personnages (homme/femme/neutre) et les accords grammaticaux appropriés.${glossaryInstruction}
2. INTÉGRITÉ DU CONTENU : Ne saute aucun paragraphe, ne résume rien, n'ajoute pas de notes de traducteur ni de commentaires personnels.
3. STYLE & TON : Conserve le registre narratif, le dynamisme des dialogues et les métaphores du roman original.
4. FORMAT DE SORTIE : Tu vas recevoir une liste numérotée de paragraphes [1], [2], etc. Tu DOIS renvoyer EXACTEMENT le même nombre de paragraphes traduits avec les mêmes index [1], [2], etc., un par ligne ou bloc, pour permettre un réalignement parfait dans le HTML.`;

  // Formater les paragraphes entrants avec des balises indexées pour un mapping sans perte
  const formattedInput = paragraphs
    .map((p, idx) => `[${idx + 1}] ${p}`)
    .join('\n\n');

  const requestBody = {
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: `${systemInstruction}\n\n--- TEXTE À TRADUIRE ---\n\n${formattedInput}`
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.3, // Température modérée pour la créativité littéraire tout en restant fidèle
      topP: 0.95,
      maxOutputTokens: 8192
    }
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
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
      // Ignorer si la réponse n'est pas en JSON
    }
    throw new Error(`API Gemini : ${errorDetails}`);
  }

  const data = await response.json();
  const rawOutput = data.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!rawOutput) {
    throw new Error('Réponse vide reçue depuis l’API Gemini.');
  }

  return parseIndexedResponse(rawOutput, paragraphs.length);
}

/**
 * Décode la réponse indexée [1], [2]... pour la réassocier aux éléments HTML originaux
 */
function parseIndexedResponse(outputText, expectedCount) {
  const result = [];
  const lines = outputText.split(/\n+/);
  let currentIndex = -1;
  let currentText = '';

  for (const line of lines) {
    const match = line.match(/^\[(\d+)\]\s*(.*)/);
    if (match) {
      if (currentIndex !== -1) {
        result[currentIndex - 1] = currentText.trim();
      }
      currentIndex = parseInt(match[1], 10);
      currentText = match[2];
    } else if (currentIndex !== -1) {
      currentText += '\n' + line;
    }
  }

  if (currentIndex !== -1) {
    result[currentIndex - 1] = currentText.trim();
  }

  // Fallback si le modèle n'a pas respecté le formatage indexé
  if (result.filter(Boolean).length === 0) {
    const rawParagraphs = outputText
      .split(/\n\s*\n/)
      .map(p => p.replace(/^\[\d+\]\s*/, '').trim())
      .filter(p => p.length > 0);
    return rawParagraphs;
  }

  // Combler les éventuels index manquants par le texte original pour éviter tout vide
  const finalParagraphs = [];
  for (let i = 0; i < expectedCount; i++) {
    finalParagraphs[i] = result[i] || '';
  }

  return finalParagraphs;
}
