const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const iconsDir = path.join(__dirname, 'icons');
const svgPath = path.join(iconsDir, 'icon.svg');
const SIZES = [16, 32, 48, 128];

if (!fs.existsSync(svgPath)) {
  console.error(`Fichier SVG introuvable : ${svgPath}`);
  process.exit(1);
}

for (const size of SIZES) {
  const outPath = path.join(iconsDir, `icon${size}.png`);
  try {
    execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), svgPath, '-o', outPath], {
      stdio: 'pipe'
    });
    const stats = fs.statSync(outPath);
    console.log(`Généré : icons/icon${size}.png (${stats.size} octets)`);
  } catch (err) {
    if (err.code === 'ENOENT') {
      console.error('rsvg-convert est requis pour générer les PNG depuis icons/icon.svg.');
    } else {
      console.error(`Erreur génération icon${size}.png :`, err.message);
    }
    process.exit(1);
  }
}
