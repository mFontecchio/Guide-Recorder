// Builds the extension ZIPs.
//   node scripts/package.mjs          dist/GuideRecorder-<version>.zip for sharing through Teams
//                                     or a shared folder: a "GuideRecorder" folder plus INSTALL.txt,
//                                     loaded with "Load unpacked".
//   node scripts/package.mjs --store  dist/guide-recorder-<version>-store.zip for the Chrome Web
//                                     Store: manifest at the root and no "key" field (the store
//                                     signs the package with its own key).
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZip } from '../extension/lib/zip.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extDir = join(root, 'extension');
const manifest = JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8'));
const folder = 'GuideRecorder';
const outDir = join(root, 'dist');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (name.startsWith('.')) return [];
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const extFiles = (prefix) => walk(extDir).map((file) => {
  const name = relative(extDir, file).split('\\').join('/');
  return { name: `${prefix}${name}`, data: new Uint8Array(readFileSync(file)) };
});

if (process.argv.includes('--store')) {
  const { key: _key, ...storeManifest } = manifest;
  const entries = extFiles('').map((e) =>
    e.name === 'manifest.json' ? { name: e.name, data: JSON.stringify(storeManifest, null, 2) + '\n' } : e
  );
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, `guide-recorder-${manifest.version}-store.zip`);
  writeFileSync(out, await createZip(entries));
  console.log(`wrote ${relative(root, out)} (${entries.length} files)`);
  process.exit(0);
}

const install = `Guide Recorder ${manifest.version}
Records step-by-step how-to guides with screenshots in Chrome or Edge.

INSTALL
1. Extract this ZIP to a folder on your own PC that you will keep, for example
   C:\\Users\\<you>\\Documents\\GuideRecorder
   (not your Downloads folder and not a network share; the browser loads the
   extension from this folder every time it starts).
2. Open the extensions page:
     Chrome: chrome://extensions
     Edge:   edge://extensions
3. Turn on "Developer mode" (top right in Chrome, left side in Edge).
4. Click "Load unpacked" and select the GuideRecorder folder
   (the one that contains this INSTALL.txt and manifest.json).
5. Pin Guide Recorder to the toolbar (puzzle-piece icon, then the pin).
   Click its icon to open the recorder in the side panel.

USING IT
- Open the page where the task starts, name the guide, click "Start recording this tab".
- Click through the task. Each click, typed value and selection becomes a step.
- Pause, add screenshots or notes, re-record or delete steps from the side panel.
- "Finish & review" opens a tab where you edit the guide and export it
  (video, screenshots, HTML, Markdown, PDF, JSON, or share to Teams).
- Guides are saved only in your browser. Use the JSON export to share an editable
  copy; others add it with "Import" in the side panel.

UPDATING TO A NEW VERSION
1. Close the review tab if it is open.
2. Replace the files in your GuideRecorder folder with the new ones
   (same folder, overwrite everything).
3. On the extensions page, click the reload icon on Guide Recorder.
Your saved guides are kept.
Do not click "Remove" to update: removing the extension deletes your saved guides.
Export anything important as JSON first if you are unsure.

NOTES
- The browser may show a notice about developer-mode extensions. That is expected
  for internally shared extensions. Keep Developer mode on or the extension is disabled.
- If "Developer mode" or "Load unpacked" is greyed out, your PC's policy blocks it;
  contact IT.
- Password fields are never recorded. Use the Redact tool on the review page to hide
  anything else sensitive before sharing.
`.replace(/\n/g, '\r\n');

const entries = [...extFiles(`${folder}/`), { name: `${folder}/INSTALL.txt`, data: install }];

mkdirSync(outDir, { recursive: true });
const out = join(outDir, `GuideRecorder-${manifest.version}.zip`);
writeFileSync(out, await createZip(entries));
console.log(`wrote ${relative(root, out)} (${entries.length} files)`);
