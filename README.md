# 📖 Novel Translator AI (Manifest V3)

Extension de navigateur pour **Google Chrome**, **Brave**, et **Microsoft Edge** conçue pour traduire fidèlement les chapitres de Webnovels, Light Novels et webfictions via l'API **Google Gemini** (`gemini-2.5-flash`, `gemini-1.5-flash`, etc.), en éliminant les erreurs de mégenrage grâce à un glossaire contextuel.

---

## 📁 Arborescence du Projet

```text
novel-traductor/
├── manifest.json        # Déclaration de l'extension Manifest V3 & permissions
├── popup.html           # Interface utilisateur du popup
├── popup.css            # Styles modernes, sombres et ergonomiques
├── popup.js             # Gestion du stockage local et déclenchement
├── content.js           # Extraction intelligente du texte et remplacement in-place
├── background.js        # Service Worker & appels à l'API Google Gemini
├── icons/               # Icônes de l'extension (16x16, 48x48, 128x128)
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── README.md            # Documentation et guide d'installation
```

---

## 🚀 Installation en Mode Développeur

1. **Ouvrez la page des extensions** de votre navigateur :
   - **Chrome / Brave** : `chrome://extensions/` ou `brave://extensions/`
   - **Microsoft Edge** : `edge://extensions/`
2. **Activez le « Mode développeur »** (interrupteur en haut à droite).
3. Cliquez sur le bouton **« Charger l'extension non empaquetée »** (ou *Load unpacked*).
4. Sélectionnez le dossier du projet : `c:\Users\Ulysse\Documents\GitHub\novel-traductor`.
5. L'extension apparaît dans votre barre d'outils ! Épinglez-la pour un accès rapide.

---

## ⚙️ Utilisation

1. Cliquez sur l'icône de l'extension.
2. Renseignez votre **clé d'API Google Gemini** ([Obtenir une clé sur Google AI Studio](https://aistudio.google.com/app/apikey)). Elle est enregistrée localement dans `chrome.storage.local`.
3. Renseignez le **Glossaire des personnages** avec leur genre pour éviter le mégenrage :
   ```text
   Arthur: Homme, protagoniste
   Tessia: Femme, princesse elfe
   Sylvie: Dragonne / Familière femelle
   ```
4. Ouvrez un chapitre de novel sur votre site favori (*Wuxiaworld, RoyalRoad, ReadNovelFull, ScribbleHub, etc.*).
5. Cliquez sur **« Traduire la page »**.
6. Une bannière discrète indique la progression en haut à droite et les paragraphes sont traduits au fur et à mesure sans altérer la mise en page.
