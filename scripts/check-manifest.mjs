// Checks the manifest against Chrome Web Store rules before packaging.
//   node scripts/check-manifest.mjs [--tag v1.2.3]
// With --tag, also requires the git tag to match the manifest version.
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(resolve(root, 'extension/manifest.json'), 'utf8'));
const tagIndex = process.argv.indexOf('--tag');
const tag = tagIndex > -1 ? process.argv[tagIndex + 1] || '' : '';

const problems = [];
if (manifest.manifest_version !== 3) problems.push('manifest_version must be 3.');
if (!/^\d+(\.\d+){0,3}$/.test(manifest.version || '')) problems.push(`version "${manifest.version}" must be 1 to 4 dot-separated numbers.`);
if ((manifest.name || '').length > 75) problems.push('name must be 75 characters or fewer.');
if ((manifest.description || '').length > 132) problems.push(`description is ${manifest.description.length} characters; the limit is 132.`);
if (tag && tag !== `v${manifest.version}`) problems.push(`tag ${tag} does not match manifest version ${manifest.version} (expected v${manifest.version}).`);

if (problems.length) {
  console.error(problems.map((p) => `- ${p}`).join('\n'));
  process.exit(1);
}
console.log(`manifest OK: ${manifest.name} ${manifest.version}${tag ? ` (tag ${tag})` : ''}`);
