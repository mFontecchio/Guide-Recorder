# Chrome Web Store Listing: Guide Recorder

> Last Updated: 2026-12-17

This file holds everything to enter in the Chrome Web Store Developer Dashboard, and the one-time setup for automated publishing from GitHub. Keep it in sync when permissions, features or data handling change.

## Store Listing

**Extension Name**

Guide Recorder

**Short Description** (matches the manifest description, 132 characters max)

Record point-and-click how-to guides with screenshots, edit them, and export as video, screenshots, HTML, Markdown, PDF or Teams.

**Detailed Description** (paste as plain text; the store does not render Markdown)

```text
Guide Recorder turns a task you click through once into a step-by-step guide with annotated screenshots that you can edit and share.

Start a recording from the side panel and do the task as you normally would. Every click, typed value and dropdown choice becomes a step with a screenshot, a highlight around what you clicked, and a title written for you, such as: Click the "Add Step" button, or Select "Production" from "Environment".

While recording you can:
- pause and resume
- add a screenshot or a text note as a step
- re-record, retake, insert or delete any step
- rename steps as you go

When you finish, a review page opens where you can reorder steps, edit titles and descriptions, move the highlight and click marker, and blur anything sensitive with the Redact tool.

Export the guide as:
- an MP4 video with an animated cursor, click effects and captions
- a ZIP of numbered, annotated screenshots
- a single self-contained HTML page with a step-by-step mode
- Markdown with images, for wikis
- PDF, one step per page
- a JSON file that others can import and keep editing
- Microsoft Teams: paste the whole guide with screenshots into any chat, or post the steps through a Teams Workflows webhook

Privacy: password fields are never recorded, and there is a setting to hide every typed value. Guides are stored only in your browser. Nothing is sent anywhere unless you choose to post to a Teams webhook you set up. There is no analytics or tracking.

Source code and support: https://github.com/mFontecchio/Guide-Recorder
```

**Category**

Productivity (Workflow & Planning)

**Single Purpose**

Records the steps a user performs on a web page as an annotated, editable how-to guide that can be exported and shared.

**Primary Language**

English

## Graphics & Assets

Images are in [`store-assets/`](store-assets). Regenerate them after UI changes by running `npm run store:assets` (which records a live walkthrough on Wikipedia via `scripts/capture-store-screenshots.mjs` and builds the store images with `scripts/store_assets.py`).

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store icon | 128×128 PNG | Ready | `extension/icons/icon-128.png` |
| Screenshot 1 | 1280×800 | Ready | `store-assets/screenshot-1-recording.png` |
| Screenshot 2 | 1280×800 | Ready | `store-assets/screenshot-2-review.png` |
| Small promo tile | 440×280 | Ready | `store-assets/promo-small.png` |
| Marquee promo tile | 1400×560 | Not created (optional) | |

Screenshot 1 shows a recording in progress on Wikipedia: the page on the left and the side panel listing recorded steps. Screenshot 2 shows the review editor with a highlighted click, step description, and the export buttons.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Saves recording state (recording or paused) and the user's settings, such as hiding typed values and the Teams webhook URL. |
| `unlimitedStorage` | permissions | Guides contain full-page screenshots for every step, so a single guide can take several megabytes. Without this, larger guides would fail to save. |
| `tabs` | permissions | Reads the title and address of the tab being recorded for each step, follows the active tab when the user switches tabs or opens a link in a new tab during a recording, and opens the review and print pages as tabs. |
| `scripting` | permissions | Attaches the click recorder to the page the user chose to record, and re-attaches it after the page navigates, so clicks and typed values become steps. Only injected while a recording is active. |
| `sidePanel` | permissions | The recorder controls and the live list of recorded steps are shown in the side panel so they stay visible while the user works in the page. |
| `clipboardWrite` | permissions | Copies the finished guide (text and screenshots) or a single screenshot to the clipboard so the user can paste it into a Microsoft Teams chat. |
| `<all_urls>` | host_permissions | The user records guides for whatever web application they need to document (internal tools, deployment systems, admin consoles), so the extension cannot know the sites in advance. Host access is needed to take the step screenshots and to attach the recorder to the page being recorded. It is also used to send the guide text to the Teams webhook URL the user enters. Nothing runs on a page unless the user starts a recording in that tab. |

**Remote code:** No. All code is included in the package.

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** The extension handles website content and user activity, but only stores it locally. The only transmission is user-initiated (posting step text to the user's own Teams webhook). Declare the two types below so the form matches the privacy policy.

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | | No |
| Health info | No | No | | No |
| Financial info | No | No | | No |
| Authentication info | No (password fields are never recorded) | No | | No |
| Personal communications | No | No | | No |
| Location | No | No | | No |
| Web history | No | No | | No |
| User activity | Yes: clicks and typed values during a recording | Only step titles, when the user posts to their Teams webhook | Building the guide's steps | No |
| Website content | Yes: screenshots and element text of recorded pages | Only step titles and descriptions, when the user posts to their Teams webhook | Building the guide's steps | No |

### Data Use Certification

- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL**

https://github.com/mFontecchio/Guide-Recorder/blob/main/PRIVACY.md

This URL works only after `PRIVACY.md` is pushed to `main` on the public repository. Open it in a private browser window before submitting.

## Distribution

**Visibility:** Unlisted is recommended for an internal tool. It is installable by anyone with the link and does not appear in search. Public makes it searchable. Private limits it to testers you list by Google account email, or to a Google Workspace domain, which only fits if everyone signs in to Chrome with a Google account.

**Regions:** All regions

Edge users can install from the Chrome Web Store after turning on "Allow extensions from other stores" when Edge prompts. Publishing to Microsoft Edge Add-ons is a separate submission and is optional.

## Developer Info

**Publisher Name:** to be set at registration

**Contact Email:** a monitored address; Google sends policy and takedown notices here and shows it on the listing

**Support URL:** https://github.com/mFontecchio/Guide-Recorder/issues

**Homepage URL:** https://github.com/mFontecchio/Guide-Recorder

## Publishing setup (one time)

The API cannot create a store item, so the first version is uploaded by hand. After that, GitHub Actions uploads and submits new versions.

### 1. Register and make the first upload

1. Register at the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) (one-time US$5 fee). Turn on 2-Step Verification for the Google account; publishing requires it.
2. Push this repository to GitHub so the privacy policy URL is live.
3. Run `npm run package:store`. Upload `dist/guide-recorder-<version>-store.zip` with **Add new item**.
4. Fill in the **Store listing**, **Privacy** and **Distribution** tabs from this file, upload the images, then click **Submit for review**. Because of the all-sites host permission, expect an in-depth review that can take several days or longer.

### 2. Match the extension ID

The store gives the item its own ID, which differs from the `lgflicekbghebahiekljfmaddiccjnlh` ID used by the shared ZIP. To make ZIP installs and store installs the same extension (so guides carry over):

1. On the item's **Package** tab, click **View public key**. Copy the text between the BEGIN and END lines and remove the line breaks.
2. Replace the `key` value in `extension/manifest.json` with it, and update the ID mentioned in `README.md`.
3. Load the unpacked folder in `chrome://extensions` and confirm the ID matches the store item ID.

Anyone who already loaded an earlier ZIP gets a new ID after this change and will not see their old guides. They should export them as JSON first and import them afterwards. The `keys/guide-recorder.pem` key stays relevant only for the self-hosted `.crx` route.

### 3. Create API credentials

1. In the [Google Cloud Console](https://console.cloud.google.com), create a project and enable the **Chrome Web Store API**.
2. Configure the **OAuth consent screen** as **External**, add yourself as a test user, then **Publish app** to move it to production. Refresh tokens for an app left in "Testing" expire after 7 days, which breaks the workflow a week later. The app does not need Google verification for your own use; you will see an "unverified app" warning once when authorizing.
3. Under **Credentials**, create an **OAuth client ID** of type **Web application** with `https://developers.google.com/oauthplayground` as an authorized redirect URI.
4. In the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), open settings, choose **Use your own OAuth credentials**, enter the client ID and secret, authorize the scope `https://www.googleapis.com/auth/chromewebstore` with the account that owns the store item, and exchange the code for tokens. Keep the refresh token.
5. Copy your publisher ID from **Publisher > Settings** in the Developer Dashboard.

Check the credentials locally before adding them to GitHub:

```powershell
$env:CWS_CLIENT_ID = "..."; $env:CWS_CLIENT_SECRET = "..."; $env:CWS_REFRESH_TOKEN = "..."
$env:CWS_PUBLISHER_ID = "..."; $env:CWS_EXTENSION_ID = "..."
node scripts/cws-publish.mjs --status
```

### 4. Configure GitHub

In the repository, go to **Settings > Environments** and create an environment named `chrome-web-store`:

- **Required reviewers:** add yourself, so every store submission waits for your approval.
- **Deployment branches and tags:** allow tags matching `v*`.
- **Environment secrets:** `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`.
- **Environment variables:** `CWS_PUBLISHER_ID`, `CWS_EXTENSION_ID`.

### 5. Release a new version

1. Bump `version` in `extension/manifest.json` (the store rejects a version that is not higher than the published one) and add a row to the version history below.
2. Commit, then tag and push the tag:

   ```powershell
   git tag v1.0.1
   git push origin main v1.0.1
   ```

3. The **Publish to Chrome Web Store** workflow runs tests, checks the tag matches the manifest, uploads, submits for review, and creates a GitHub release with both ZIPs attached. Approve the run when GitHub asks.

To upload a draft without submitting it, run the workflow manually from the **Actions** tab with "upload only" checked.

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.0.0 | 2026-12-17 | First release: recorder, review editor, video, screenshot, HTML, Markdown, PDF, JSON and Teams exports. | Draft |

## Review Notes

### Known Issues / Limitations

- Clicks inside iframes are not recorded; users add those screens with the Screenshot button.
- Typing in rich code editors is not detected as a typed value.
- The all-sites host permission triggers an in-depth review. If review is slow or rejected, the fallback is to move `<all_urls>` to `optional_host_permissions` and request access for the current site when a recording starts.
- The listing mentions Microsoft Teams only to describe compatibility. Do not use Microsoft logos in store images.

### Rejection History

None yet.
