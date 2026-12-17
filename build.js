/**
 * Build script pour générer les paquets Chrome/Edge/Brave et Firefox dans dist/
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = __dirname;
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const TARGETS = ['chrome', 'firefox'];

const FILES_TO_COPY = [
  'background.js',
  'content.js',
  'popup.html',
  'popup.js',
  'popup.css',
  'settings.html',
  'settings.js',
  'settings.css'
];

const DIRS_TO_COPY = ['shared', 'icons'];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(target, source) {
  const result = { ...target };
  for (const [key, val] of Object.entries(source)) {
    if (isPlainObject(val) && isPlainObject(result[key])) {
      result[key] = deepMerge(result[key], val);
    } else {
      result[key] = val;
    }
  }
  return result;
}

function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function buildTarget(target, baseManifest) {
  const outDir = path.join(DIST_DIR, target);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  for (const relFile of FILES_TO_COPY) {
    const srcPath = path.join(ROOT_DIR, relFile);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Fichier manquant pour le build : ${relFile}`);
    }
    fs.copyFileSync(srcPath, path.join(outDir, relFile));
  }

  for (const relDir of DIRS_TO_COPY) {
    const srcDir = path.join(ROOT_DIR, relDir);
    if (!fs.existsSync(srcDir)) {
      throw new Error(`Dossier manquant pour le build : ${relDir}`);
    }
    copyDirRecursive(srcDir, path.join(outDir, relDir));
  }

  const targetManifestPath = path.join(ROOT_DIR, 'manifests', `${target}.json`);
  const targetManifest = JSON.parse(fs.readFileSync(targetManifestPath, 'utf8'));
  const mergedManifest = deepMerge(baseManifest, targetManifest);

  fs.writeFileSync(
    path.join(outDir, 'manifest.json'),
    JSON.stringify(mergedManifest, null, 2) + '\n',
    'utf8'
  );

  return outDir;
}

function main() {
  const baseManifestPath = path.join(ROOT_DIR, 'manifests', 'base.json');
  const baseManifest = JSON.parse(fs.readFileSync(baseManifestPath, 'utf8'));

  const generated = TARGETS.map(target => ({
    target,
    dir: buildTarget(target, baseManifest)
  }));

  console.log('Build terminé avec succès :');
  for (const item of generated) {
    console.log(` - ${item.target}: ${item.dir}`);
  }
}

main();
