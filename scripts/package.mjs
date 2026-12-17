// Builds dist/guide-recorder-<version>.zip from the extension folder for sharing or
// uploading to the Chrome Web Store.
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZip } from '../extension/lib/zip.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extDir = join(root, 'extension');
const manifest = JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8'));

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (name.startsWith('.')) return [];
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const entries = walk(extDir).map((file) => ({
  name: relative(extDir, file).split('\\').join('/'),
  data: new Uint8Array(readFileSync(file))
}));

const outDir = join(root, 'dist');
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `guide-recorder-${manifest.version}.zip`);
writeFileSync(out, await createZip(entries));
console.log(`wrote ${relative(root, out)} (${entries.length} files)`);
