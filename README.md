# Guide Recorder

A Chrome extension for recording step-by-step how-to guides in the browser. You click through a task once and every click, typed value and selection becomes a step with an annotated screenshot. You can then review and edit the guide and export it as a video, a set of screenshots, an HTML page, Markdown, PDF, a JSON project file, or share it to Microsoft Teams.

Everything stays on your machine. Guides are stored in the extension's local browser storage and nothing is sent anywhere unless you post to a Teams webhook.

## Install

### Chrome Web Store

Install Guide Recorder from the Chrome Web Store, then pin it to your toolbar. Clicking the toolbar icon opens the recorder in the side panel. Updates are delivered automatically through the store.

### Microsoft Edge

Guide Recorder also works in Microsoft Edge (tested on Edge 159). Install it from the Chrome Web Store (turn on **Allow extensions from other stores** when Edge prompts) or from Microsoft Edge Add-ons. Clicking the toolbar icon opens the recorder in Edge's side pane.

### Install from source (development)

To run a local checkout:

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the [`extension`](extension) folder.
4. Pin Guide Recorder to the toolbar. Clicking its icon opens the recorder in the side panel.

## Recording a guide

1. Open the page where the task starts.
2. Open the side panel, give the guide a name and click **Start recording this tab**. The first step is a screenshot of the starting page.
3. Do the task normally. Each action becomes a step:
   - Clicks: `Click the "New Project" button`, `Open the "Settings" tab`, `Click the "Documentation" link`
   - Typing: `Type "Quarterly review" in "Project name"` (merged with the click on that field)
   - Selects: `Select "Public" from "Visibility"`
   - Password fields are never recorded. They appear as `Enter the value in "API key"`.
4. Use the side panel while recording:

| Control | What it does |
| --- | --- |
| Pause / Resume | Stops capturing clicks until you resume. Shortcut `Alt+Shift+P`. |
| Screenshot | Adds the current page as a step without clicking anything. Shortcut `Alt+Shift+S`. |
| Note | Adds a text-only step, for example "Wait for the upload to finish". |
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
- Typing inside rich code editors is not detected as a value. Add a description to that step or a note step instead.
- Native dropdown menus are drawn by the operating system and do not appear in screenshots. The selected value appears in the step title and in the following screenshot.

## Privacy and security

The privacy policy is in [PRIVACY.md](PRIVACY.md). To report a security issue, see [SECURITY.md](SECURITY.md).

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
npm run store:assets          # regenerate Chrome Web Store screenshots and promo tile
npm run package:store         # build dist/guide-recorder-<version>-store.zip for the Chrome Web Store
node scripts/check-manifest.mjs              # validate the manifest against store limits
node scripts/cws-publish.mjs --status        # store item status (needs CWS_* environment variables)
```

The end-to-end test must run headed because headless Chrome cannot read back tab screenshots. Set `CHROMIUM_PATH` to use a specific Chromium build, for example one already in the Playwright cache, or Edge (`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`).

### Publishing

GitHub Actions handles Chrome Web Store releases: `ci.yml` runs tests and builds the store package on every push and pull request, and `publish.yml` uploads and submits a new version when you push a tag such as `v1.0.1`. Store listing text, permission justifications, privacy answers, and the one-time publishing setup are documented in [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md).
