// Builds a signed .crx plus the files needed to self-host it internally and
// force-install it in Chrome and Edge through policy (no extension store).
//
// Usage:
//   node scripts/pack-crx.mjs --base-url https://intranet.example.com/guide-recorder/
//
// Output in dist/selfhost/:
//   guide-recorder-<version>.crx   signed package to host
//   updates.xml                    update manifest the browsers poll
//   install-policy.reg             sample registry policy for Chrome and Edge (one PC)
//   policy.txt                     values to enter in GPO / Intune
//
// The signing key lives in keys/guide-recorder.pem (created on first run, never committed).
// It fixes the extension ID; losing it means a new ID and users lose their saved guides.
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, cpSync, renameSync, mkdtempSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, createPrivateKey, createPublicKey, createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), [])
);

const baseUrl = (args['base-url'] || process.env.GUIDE_BASE_URL || '').replace(/\/?$/, '/');
if (!/^https?:\/\/[^/]+/.test(baseUrl)) {
  console.error('Pass the internal folder URL where the files will be hosted, e.g.\n  node scripts/pack-crx.mjs --base-url https://intranet.example.com/guide-recorder/');
  process.exit(1);
}
if (baseUrl.startsWith('http://')) console.warn('Warning: use https for the update URL if at all possible.');

function findBrowser() {
  const candidates = [
    args.browser,
    process.env.BROWSER_PATH,
    join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe'),
    join(process.env['ProgramFiles(x86)'] || '', 'Google/Chrome/Application/chrome.exe'),
    join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
    join(process.env.ProgramFiles || '', 'Microsoft/Edge/Application/msedge.exe')
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('No Chrome or Edge found. Pass --browser <path to chrome.exe or msedge.exe>.');
  return found;
}

// Chrome extension ID: first 32 hex chars of SHA-256(public key DER), mapped 0-f -> a-p.
function extensionId(pem) {
  const der = createPublicKey(createPrivateKey(pem)).export({ type: 'spki', format: 'der' });
  return [...createHash('sha256').update(der).digest('hex').slice(0, 32)]
    .map((c) => String.fromCharCode(97 + parseInt(c, 16)))
    .join('');
}

const keyFile = join(root, 'keys', 'guide-recorder.pem');
if (!existsSync(keyFile)) {
  mkdirSync(dirname(keyFile), { recursive: true });
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  console.log(`Created signing key ${keyFile}. Back it up somewhere safe; do not commit it.`);
}
const pem = readFileSync(keyFile, 'utf8');
const id = extensionId(pem);

const manifest = JSON.parse(readFileSync(join(root, 'extension', 'manifest.json'), 'utf8'));
const version = manifest.version;
const outDir = join(root, 'dist', 'selfhost');
const buildDir = join(root, 'dist', 'guide-recorder');
rmSync(buildDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
cpSync(join(root, 'extension'), buildDir, { recursive: true });

// update_url lets installed copies find new versions on the internal server.
// The signed package carries its own key, so the manifest key used for unpacked installs is dropped.
manifest.update_url = `${baseUrl}updates.xml`;
delete manifest.key;
writeFileSync(join(buildDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

// A throwaway profile keeps packing independent of any browser window already open.
const browser = findBrowser();
const profile = mkdtempSync(join(tmpdir(), 'guide-pack-'));
try {
  execFileSync(browser, [
    `--pack-extension=${buildDir}`,
    `--pack-extension-key=${keyFile}`,
    `--user-data-dir=${profile}`,
    '--no-message-box'
  ], { stdio: 'inherit', timeout: 120000 });
} finally {
  rmSync(profile, { recursive: true, force: true });
}
const packed = `${buildDir}.crx`;
if (!existsSync(packed)) throw new Error(`Packing failed: ${packed} was not created.`);
const crxName = `guide-recorder-${version}.crx`;
renameSync(packed, join(outDir, crxName));
rmSync(buildDir, { recursive: true, force: true });

writeFileSync(join(outDir, 'updates.xml'), `<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='${id}'>
    <updatecheck codebase='${baseUrl}${crxName}' version='${version}' />
  </app>
</gupdate>
`);

const policyValue = `${id};${baseUrl}updates.xml`;
writeFileSync(join(outDir, 'install-policy.reg'), `Windows Registry Editor Version 5.00

; Force-installs Guide Recorder in Chrome and Edge on this computer.
; Only honored on domain-joined or MDM-managed (Intune) Windows devices.
; If other extensions are already force-installed, change "1" to the next free number.

[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Google\\Chrome\\ExtensionInstallForcelist]
"1"="${policyValue}"

[HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\\Edge\\ExtensionInstallForcelist]
"1"="${policyValue}"
`.replace(/\n/g, '\r\n'));

writeFileSync(join(outDir, 'policy.txt'), `Guide Recorder ${version}
Extension ID: ${id}
Update URL:   ${baseUrl}updates.xml

Force install (users cannot remove it):
  Chrome policy "ExtensionInstallForcelist" / Edge policy "Control which extensions are installed silently"
  Value: ${policyValue}

Optional install (users choose to install from a link):
  ExtensionInstallSources:   ${baseUrl}*
  ExtensionInstallAllowlist: ${id}
  Users then open ${baseUrl}${crxName} and accept the prompt.

Host these files at ${baseUrl}:
  updates.xml        (Content-Type: text/xml)
  ${crxName}   (Content-Type: application/x-chrome-extension)
`);

console.log(`\nExtension ID: ${id}\nVersion:      ${version}\nOutput:       ${outDir}`);
