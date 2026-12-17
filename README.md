# Guide Recorder

A Chrome extension for recording step-by-step how-to guides in the browser. You click through a task once (for example, adding a step to an Octopus Deploy process) and every click, typed value and selection becomes a step with an annotated screenshot. You can then review and edit the guide and export it as a video, a set of screenshots, an HTML page, Markdown, PDF, a JSON project file, or share it to Microsoft Teams.

Everything stays on your machine. Guides are stored in the extension's local browser storage and nothing is sent anywhere unless you post to a Teams webhook.

## Install (unpacked)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the [`extension`](extension) folder.
4. Pin Guide Recorder to the toolbar. Clicking its icon opens the recorder in the side panel.

### Sharing through Teams or a shared folder

Run `npm run package`. It writes `dist/GuideRecorder-<version>.zip`, which contains a `GuideRecorder` folder with the extension and an `INSTALL.txt` for users. Send the ZIP. Each user:

1. Extracts it to a folder on their own PC that they will keep, such as `Documents\GuideRecorder`. The browser loads the extension from that folder every time it starts, so avoid Downloads and network shares.
2. Opens `chrome://extensions` or `edge://extensions`, turns on **Developer mode**, clicks **Load unpacked** and selects the `GuideRecorder` folder.

To update, users overwrite the files in the same folder and click the reload icon on the extensions page. Their saved guides are kept. Removing the extension deletes its saved guides, so they should not uninstall it to update.

The manifest includes the public half of `keys/guide-recorder.pem` (`key` field). It gives every install the same extension ID (`lgflicekbghebahiekljfmaddiccjnlh`) no matter where the folder is, and it matches the ID of the signed `.crx` described below.

Developer mode has to stay on, and the browser may show a notice about developer-mode extensions. If a PC's policy blocks Developer mode, that user needs the policy-based install below.

### Chrome Web Store

The repository includes GitHub Actions workflows for publishing to the Chrome Web Store: `ci.yml` runs tests and builds both ZIPs on every push and pull request, and `publish.yml` uploads and submits a new version when you push a tag such as `v1.0.1`. The one-time setup (developer account, first manual upload, API credentials, GitHub environment) and all listing text, permission justifications and privacy answers are in [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md). The privacy policy is [PRIVACY.md](PRIVACY.md), and how to report security issues is in [SECURITY.md](SECURITY.md).

Never commit signing keys (`*.pem`) or packed builds (`*.crx`); `.gitignore` blocks them. Chrome's **Pack extension** button writes `extension.pem` and `extension.crx` next to the folder, so use `npm run pack:crx` instead.

### Internal distribution with a web host (no extension store)

Chrome and Edge only install packaged (`.crx`) extensions from outside a store when IT policy allows it. Users can't just double-click a `.crx`. When a web host is available, the better setup is to host the package on an internal web server and push it with policy, which also gives automatic updates.

1. Build the package, pointing it at the folder where it will be hosted:

   ```powershell
   npm run pack:crx -- --base-url https://intranet.example.com/guide-recorder/
   ```

   This writes `dist/selfhost/` with the signed `guide-recorder-<version>.crx`, `updates.xml`, `policy.txt` (the extension ID and the policy values) and `install-policy.reg` (a sample for testing on a single PC).

2. Copy `updates.xml` and the `.crx` to that URL. Any internal IIS site or static file host works. Serve `.crx` as `application/x-chrome-extension`, and make sure the files can be downloaded without an interactive login.

3. Ask IT to add the value from `policy.txt` to these policies, through Group Policy or Intune:
   - Chrome: `ExtensionInstallForcelist`
   - Edge: "Control which extensions are installed silently"

   The extension then installs on its own on the next policy refresh, and users cannot remove it. If you want people to opt in instead, set `ExtensionInstallSources` and `ExtensionInstallAllowlist` as shown in `policy.txt`. Users then open the `.crx` link and accept the prompt.

Policy installs only work on domain-joined or Intune-managed Windows devices; unmanaged PCs ignore them.

To release an update, bump `version` in `extension/manifest.json`, run `npm run pack:crx` with the same URL, and replace both files on the server. Browsers check for updates every few hours.

The signing key `keys/guide-recorder.pem` already exists and is ignored by git. Back it up somewhere secure. The extension ID comes from this key. If you lose it, the next build gets a new ID: the policy has to be updated, and users lose the guides saved under the old ID.

Users who already loaded the unpacked folder have the same extension ID. Removing the unpacked copy deletes its guides, so have them export important guides as JSON before switching to the policy-installed version, then import them.

### Microsoft Edge

The same `extension` folder works in Edge (tested on Edge 159). Load it from `edge://extensions` with **Developer mode** on. The recorder opens in Edge's side pane when you click the toolbar icon. To share it across an organization, publish the packaged ZIP to Microsoft Edge Add-ons or deploy it through Intune/Group Policy. Users can also install it from the Chrome Web Store after allowing extensions from other stores.

## Recording a guide

1. Open the page where the task starts, such as your Octopus project's **Process** page.
2. Open the side panel, give the guide a name and click **Start recording this tab**. The first step is a screenshot of the starting page.
3. Do the task normally. Each action becomes a step:
   - Clicks: `Click the "Add Step" button`, `Open the "Variables" tab`, `Click the "Process" link`
   - Typing: `Type "Run DB migrations" in "Step name"` (merged with the click on that field)
   - Selects: `Select "Production" from "Environment"`
   - Password fields are never recorded. They appear as `Enter the value in "API key"`.
4. Use the side panel while recording:

| Control | What it does |
| --- | --- |
| Pause / Resume | Stops capturing clicks until you resume. Shortcut `Alt+Shift+P`. |
| Screenshot | Adds the current page as a step without clicking anything. Shortcut `Alt+Shift+S`. |
| Note | Adds a text-only step, for example "Wait for the release to be created". |
| Retake (per step) | Replaces that step's screenshot with the page as it looks now. |
| Re-record (per step) | Your next action replaces that step. |
| Insert after (per step) | New steps go after that step instead of at the end. **Back to end** returns to normal. |
| Delete (per step) | Removes the step. |
| Step title | Click the title to rename it. |

5. Click **Finish & review** to open the review page. You can continue a saved guide later with **Continue recording** in the side panel.

The badge on the toolbar icon shows `REC` while recording and a pause symbol while paused. Recording follows the active tab in the window where you started, including links that open new tabs.

### Settings

- **Hide all typed values**: step titles say "Enter the value in ..." instead of showing what you typed.
- **Take the screenshot before the page reacts to a click** (on by default): the recorder holds each click for up to 0.9 seconds until the screenshot is taken, then lets it through. Without this, fast pages often react before the capture and the screenshot shows the result of the click instead of the thing to click. Turn it off if a site behaves oddly while recording.

## Reviewing and editing

The review page shows every step on the left and an editor on the right.

- Drag steps (or use the arrow buttons) to reorder them. `Delete` removes the focused step.
- Edit the step title and add a description. These appear in every export.
- **Highlight box**: drag on the screenshot to redraw the highlighted area, or click once to move it.
- **Click point**: click to move the click marker.
- **Redact**: drag over anything sensitive (API keys, variable values, customer data) to pixelate it. Click a redaction to remove it. Redactions are applied in every export, and the JSON export stores the already-pixelated image so the original data does not leave your machine.
- Toggle the highlight and click marker per step, replace a screenshot with an image file, duplicate a step, or add note and image steps.

Changes save automatically.

## Exports

| Export | Output |
| --- | --- |
| Video | An MP4 (or WebM if MP4 recording is unavailable) with a title card, an animated cursor that moves to each click, a click ripple, zoom on the target and a caption bar. Choose seconds per step, 1080p or 720p, and whether to zoom. Rendering runs in real time, so keep the tab visible until it finishes. |
| Screenshots | ZIP of numbered, annotated PNG files plus `steps.txt`. |
| HTML | One self-contained HTML file with all images embedded. It has an "All steps" view and a "Step by step" tour view with Previous/Next and arrow keys. |
| Markdown | ZIP with `guide.md` and an `images/` folder. Works in Azure DevOps wikis and GitHub. |
| PDF | Opens a print layout with one step per page. Choose **Save as PDF** in the print dialog. |
| JSON | A project file you can import on another machine with **Import** in the side panel and keep editing. |

## Sharing to Microsoft Teams

**Paste into a chat.** In the Teams dialog, click **Copy guide**. This copies the titles, descriptions and screenshots as rich content. Open any Teams chat or channel and press `Ctrl+V`. **Open Teams chat** starts a chat with the people you list (by email). If your Teams client drops some images from the full paste, open **Copy one screenshot at a time** and paste each image.

**Post through a webhook.** Teams Workflows can post incoming webhook messages to a chat or channel:

1. In Teams, open **Workflows** and create a flow from the template "Send webhook alerts to a chat" or "Send webhook alerts to a channel".
2. Copy the webhook URL the template gives you and paste it into the dialog. The URL is saved in the extension's local storage.
3. Optionally add a link to the full guide, for example the exported HTML or video stored in SharePoint or OneDrive.
4. Click **Post to Teams**.

Teams limits a message to about 28 KB, so the webhook posts an Adaptive Card with the step titles and descriptions only. Screenshots are not included in the card; use the link field or the paste option for those.

## Permissions

| Permission | Why it is needed |
| --- | --- |
| `<all_urls>` host access | Attach the recorder to the page you choose to record and take screenshots of it. Also used to post to the Teams webhook URL you enter. The recorder is only attached while you are recording. |
| `tabs` | Read the page title and address for each step, and follow the active tab while recording. |
| `scripting` | Attach the recorder to the page when you start recording or navigate. |
| `sidePanel` | Show the recorder in the side panel. |
| `storage`, `unlimitedStorage` | Keep recording state, settings and guides (screenshots can be several MB per guide). |
| `clipboardWrite` | Copy guides and screenshots for pasting into Teams. |

## Limitations

- Chrome internal pages (`chrome://`, the Chrome Web Store) cannot be recorded.
- Clicks inside iframes are not recorded. Use **Screenshot** to capture those screens.
- Typing inside rich code editors (for example, Octopus script editors) is not detected as a value. Add a description to that step or a note step instead.
- Native dropdown menus are drawn by the operating system and do not appear in screenshots. The selected value appears in the step title and in the following screenshot.

## Development

```text
extension/            Load this folder as the unpacked extension
  background.js       Recording state, screenshots, step creation
  content/recorder.js Injected into the recorded tab, reports clicks and values
  sidepanel/          Recorder UI
  review/             Review and export page
  print/              Print layout used for PDF
  lib/                Storage, step logic, rendering, exporters, ZIP writer
scripts/              Icon generation and packaging
tests/unit/           Node tests for step logic and the ZIP writer
tests/e2e/            Playwright test that records a guide on a fixture page and runs every export
```

```powershell
npm install
npm test                      # unit tests
$env:HEADED = "1"; npm run test:e2e   # end-to-end, needs a desktop session
npm run icons                 # regenerate icons (needs Python with Pillow)
npm run package               # build dist/GuideRecorder-<version>.zip for sharing
npm run package:store         # build dist/guide-recorder-<version>-store.zip for the Chrome Web Store
node scripts/check-manifest.mjs              # validate the manifest against store limits
node scripts/cws-publish.mjs --status        # store item status (needs CWS_* environment variables)
npm run pack:crx -- --base-url <url>   # signed .crx + update/policy files for internal hosting
```

The end-to-end test must run headed because headless Chrome cannot read back tab screenshots. Set `CHROMIUM_PATH` to use a specific Chromium build, for example one already in the Playwright cache, or Edge (`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`).
