# 📖 Novel Translator AI (Manifest V3 — Firefox & Chromium)

Extension de navigateur pour **Firefox**, **Google Chrome**, **Brave** et **Microsoft Edge** conçue pour traduire fidèlement les chapitres de Webnovels, Light Novels et webfictions via l'API **Google Gemini / Gemma 4**, tout en éliminant les erreurs de mégenrage grâce à un glossaire contextuel.

---

## ✨ Nouveautés v2.0

- **Multi-navigateurs** : builds dédiés `dist/firefox` (MV3 `background.scripts` + `gecko`) et `dist/chrome` (`service_worker`).
- **Modèles IA à jour** :
  - **Flash Lite (500 req/jour, 15 RPM)** : `gemini-3.5-flash-lite` *(défaut)*, `gemini-3.1-flash-lite`.
  - **Haute qualité (20 req/jour, 5 RPM)** : `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3-flash-preview`.
  - **Gemma 4 Open-weights (14,4K req/jour, 30 RPM, 16K TPM)** : `gemma-4-31b-it`, `gemma-4-26b-a4b-it`.
  - **Ancien modèle (20 req/jour, 10 RPM)** : `gemini-2.5-flash-lite`.
- **Basculement (fallback) configurable** : automatique vers le modèle disponible suivant en cas de quota journalier atteint, ou manuel.
- **Optimisation maximale des tokens** :
  - Prompt système compact envoyé via `systemInstruction` (favorable au cache implicite Gemini), en conservant **l'intégralité du glossaire**.
  - `thinkingConfig` réglé au minimum supporté par chaque modèle (`MINIMAL`, `LOW` sur `gemini-4-hydrogen`, `thinkingBudget: 0` sur `2.5-flash-lite`).
  - Chunking dynamique basé sur les caractères et le plafond **TPM** (protège notamment Gemma 4 à 16K TPM).
  - Déduplication des paragraphes identiques et filtrage des lignes non traduisibles.
- **Sauvegarde locale par site & Export** :
  - Interrupteur par domaine dans le popup : restaure automatiquement les chapitres déjà traduits à l'ouverture de la page.
  - Bascule **Original / Traduit**, bouton **Retraduire**, export en **TXT** ou **HTML**, suppression du cache de la page.
  - Page d'options dédiée (**⚙️** → `settings.html`) pour gérer tous les sites, chapitres en cache et suivre les quotas/tokens du jour.

---

## 🛠️ Build & Tests

Prérequis : **Node.js** (aucune dépendance externe requise).

```bash
# Générer dist/chrome et dist/firefox
npm run build

# Lancer les tests unitaires
npm test
```

---

## 🚀 Installation en Mode Développeur

1. Exécutez d'abord `npm run build` (ou `node build.js`) pour générer le dossier `dist/`.
2. Selon votre navigateur :

### Firefox
1. Ouvrez `about:debugging#/runtime/this-firefox`.
2. Cliquez sur **« Charger un module complémentaire temporaire… »**.
3. Sélectionnez `dist/firefox/manifest.json`.
4. Lors de la première traduction, acceptez la permission pour `https://generativelanguage.googleapis.com/*` si Firefox la demande.

### Google Chrome / Brave / Microsoft Edge
1. Ouvrez `chrome://extensions/`, `brave://extensions/` ou `edge://extensions/`.
2. Activez le **« Mode développeur »**.
3. Cliquez sur **« Charger l'extension non empaquetée »** (_Load unpacked_).
4. Sélectionnez le dossier **`dist/chrome`**.

---

## 📁 Arborescence du Projet

```text
novel-traductor/
├── build.js             # Génère dist/chrome et dist/firefox
├── package.json         # Scripts npm build & test
├── manifests/
│   ├── base.json        # Manifest V3 commun
│   ├── chrome.json      # Spécifique Chromium (service_worker)
│   └── firefox.json     # Spécifique Firefox (scripts + gecko)
├── shared/
│   ├── compat.js        # API browser/chrome, helpers URL & formatage
│   ├── models.js        # Registre des modèles, quotas & fallback
│   ├── text-utils.js    # Prompt, chunking dynamique, déduplication, export
│   └── storage.js       # Réglages, cache par page/site & suivi tokens
├── background.js        # Appels Gemini/Gemma, rate limiter RPM/TPM & sync scripts
├── content.js           # Extraction, restauration auto & remplacement in-place
├── popup.html/css/js    # Interface principale du popup
├── settings.html/css/js # Page d'options (sites sauvegardés, cache & quotas)
├── tests/core.test.js   # Tests unitaires (node:test)
└── icons/               # Icônes (16x16, 48x48, 128x128)
```
