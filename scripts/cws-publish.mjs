// Uploads a ZIP to an existing Chrome Web Store item and submits it for review,
// using the Chrome Web Store API v2.
//
//   node scripts/cws-publish.mjs <zip>              upload, then submit for review
//   node scripts/cws-publish.mjs <zip> --upload-only  upload as a draft, publish later in the dashboard
//   node scripts/cws-publish.mjs --status           print the item's review status
//   node scripts/cws-publish.mjs --public-key       print the store's public key (for manifest "key")
//
// Credentials come from environment variables:
//   CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN   OAuth client + refresh token
//   CWS_PUBLISHER_ID                                      Developer Dashboard > Publisher > Settings
//   CWS_EXTENSION_ID                                      the store item ID
import { readFileSync } from 'node:fs';

// The URL overrides exist for local testing against a mock server.
const API = process.env.CWS_API_URL || 'https://chromewebstore.googleapis.com';
const TOKEN_URL = process.env.CWS_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const zipPath = args.find((a) => !a.startsWith('--'));

function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}.`);
  return value;
}

async function accessToken() {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env('CWS_CLIENT_ID'),
      client_secret: env('CWS_CLIENT_SECRET'),
      refresh_token: env('CWS_REFRESH_TOKEN'),
      grant_type: 'refresh_token'
    })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    const hint = body.error === 'invalid_grant'
      ? ' The refresh token is invalid or expired. If the OAuth consent screen is still in "Testing", tokens expire after 7 days; publish the consent screen and create a new token.'
      : '';
    throw new Error(`Could not get an access token: ${body.error || res.status} ${body.error_description || ''}.${hint}`);
  }
  return body.access_token;
}

async function call(token, method, path, { body, contentType } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(contentType ? { 'Content-Type': contentType } : {}) },
    body
  });
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  if (!res.ok) throw new Error(`${method} ${path} failed (${res.status}): ${json.error?.message || text}`);
  return json;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const item = `publishers/${env('CWS_PUBLISHER_ID')}/items/${env('CWS_EXTENSION_ID')}`;
  const token = await accessToken();
  const status = () => call(token, 'GET', `/v2/${item}:fetchStatus`);

  if (flag('--status')) {
    console.log(JSON.stringify(await status(), null, 2));
    return;
  }
  if (flag('--public-key')) {
    const { publicKey } = await status();
    if (!publicKey) throw new Error('The store did not return a public key for this item.');
    console.log(publicKey.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
    return;
  }

  if (!zipPath) throw new Error('Pass the path to the store ZIP, e.g. dist/guide-recorder-1.0.1-store.zip');
  const zip = readFileSync(zipPath);
  console.log(`Uploading ${zipPath} (${zip.length} bytes) to ${item}`);
  const upload = await call(token, 'POST', `/upload/v2/${item}:upload`, { body: zip, contentType: 'application/zip' });
  let state = upload.uploadState;
  for (let i = 0; state === 'IN_PROGRESS' && i < 60; i++) {
    await sleep(5000);
    state = (await status()).lastAsyncUploadState;
  }
  if (state !== 'SUCCEEDED') throw new Error(`Upload did not succeed (state ${state}). ${JSON.stringify(upload)}`);
  console.log(`Upload succeeded${upload.crxVersion ? `, version ${upload.crxVersion}` : ''}.`);

  if (flag('--upload-only')) {
    console.log('Uploaded as a draft. Submit it for review from the Developer Dashboard.');
    return;
  }

  const published = await call(token, 'POST', `/v2/${item}:publish`, {
    body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }),
    contentType: 'application/json'
  });
  console.log(`Submitted for review. State: ${published.state}`);
  if (published.warningInfo) console.log('Warnings:', JSON.stringify(published.warningInfo, null, 2));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
