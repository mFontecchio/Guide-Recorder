import { getGuide, putGuide, updateGuide, putImage, deleteImage, newId } from './lib/db.js';
import { buildStep, findMergeTarget, mergeIntoStep, anchorIndex, placeStep } from './lib/steps.js';

// Recording state lives in chrome.storage.session so it survives service worker restarts.
// Shape: { status: 'idle'|'recording'|'paused', guideId, windowId, position: { mode, stepId } }
const IDLE = { status: 'idle', guideId: null, windowId: null, position: { mode: 'append' } };

// captureVisibleTab is limited to 2 calls per second.
const MIN_CAPTURE_GAP_MS = 550;

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((err) => console.error('setPanelBehavior failed', err));

async function getRec() {
  const { rec } = await chrome.storage.session.get('rec');
  return rec || { ...IDLE };
}

async function setRec(rec) {
  await chrome.storage.session.set({ rec });
  // Content scripts read this copy to know whether to hold clicks for the screenshot.
  await chrome.storage.local.set({ recStatus: rec.status });
  await updateBadge(rec);
  broadcast({ type: 'REC_STATE', rec });
  return rec;
}

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { maskAllValues: false, holdClicks: true, ...(settings || {}) };
}

async function updateBadge(rec) {
  try {
    if (rec.status === 'recording') {
      await chrome.action.setBadgeText({ text: 'REC' });
      await chrome.action.setBadgeBackgroundColor({ color: '#d92d20' });
    } else if (rec.status === 'paused') {
      await chrome.action.setBadgeText({ text: '❚❚' });
      await chrome.action.setBadgeBackgroundColor({ color: '#b54708' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch (err) {
    console.error('Badge update failed', err);
  }
}

function broadcast(message) {
  chrome.runtime.sendMessage(message).catch(() => {
    // No extension page is listening; that's fine.
  });
}

// Serializes captures and guide writes so steps land in click order.
let queue = Promise.resolve();
let lastCaptureAt = 0;
function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.catch((err) => console.error('Recorder task failed', err));
  return run;
}

async function captureWindow(windowId) {
  const wait = lastCaptureAt + MIN_CAPTURE_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCaptureAt = Date.now();
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  const blob = await (await fetch(dataUrl)).blob();
  return putImage(blob);
}

function isRecordableUrl(url) {
  return /^(https?|file):/i.test(url || '');
}

async function injectRecorder(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content/recorder.js'] });
    return true;
  } catch (err) {
    console.warn('Could not inject recorder into tab', tabId, err?.message);
    return false;
  }
}

async function activeTab(windowId) {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  return tab || null;
}

// Opens the review page as a tab next to the recorded page so the side panel stays put.
async function openReviewTab(guideId, windowId) {
  const url = chrome.runtime.getURL(`review/review.html?guide=${encodeURIComponent(guideId)}`);
  const current = windowId != null ? await activeTab(windowId).catch(() => null) : null;
  const props = { url, active: true };
  if (current) {
    props.windowId = current.windowId;
    props.index = current.index + 1;
  }
  const tab = await chrome.tabs.create(props);
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  return tab;
}

async function pageViewport(tabId) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 })
    });
    return res?.result || null;
  } catch {
    return null;
  }
}

async function addStepFromEvent(_rec, evt, onCaptured) {
  // Re-read state: earlier queued steps may have moved the insertion position.
  const rec = await getRec();
  if (rec.status === 'idle' || !rec.guideId) return;
  const settings = await getSettings();
  if (evt.kind === 'input' && settings.maskAllValues) evt.masked = true;

  const imageId = await captureWindow(rec.windowId);
  onCaptured?.();
  const now = Date.now();
  const orphanImages = [];
  let position = rec.position;

  const saved = await updateGuide(rec.guideId, (g) => {
    const mergeIdx = findMergeTarget(g.steps, evt, anchorIndex(g.steps, rec.position), now);
    if (mergeIdx >= 0) {
      orphanImages.push(g.steps[mergeIdx].imageId);
      g.steps[mergeIdx] = mergeIntoStep(g.steps[mergeIdx], evt, { imageId, now });
      return g;
    }
    const step = buildStep(evt, { id: newId('step-'), imageId, now });
    const placed = placeStep(g.steps, step, rec.position);
    if (placed.replaced) orphanImages.push(placed.replaced.imageId);
    g.steps = placed.steps;
    position = placed.position;
    return g;
  });
  if (!saved) {
    await deleteImage(imageId);
    throw new Error('Guide not found');
  }

  for (const id of orphanImages) if (id && id !== imageId) await deleteImage(id);
  if (position !== rec.position) await setRec({ ...(await getRec()), position });
  broadcast({ type: 'GUIDE_UPDATED', guideId: rec.guideId });
}

async function startRecording({ windowId, title, guideId }) {
  const current = await getRec();
  if (current.status !== 'idle') throw new Error('A recording is already in progress.');
  const tab = await activeTab(windowId);
  if (!tab) throw new Error('No active tab to record.');
  if (!isRecordableUrl(tab.url)) throw new Error('This page cannot be recorded. Open a regular web page (http/https) first.');
  if (!(await injectRecorder(tab.id))) throw new Error('Could not attach the recorder to this page.');

  let guide = guideId ? await getGuide(guideId) : null;
  const isNew = !guide;
  if (isNew) {
    guide = {
      id: newId('guide-'),
      title: title || tab.title || 'Untitled guide',
      description: '',
      startUrl: tab.url,
      createdAt: Date.now(),
      steps: []
    };
    await putGuide(guide);
  }

  const rec = await setRec({ status: 'recording', guideId: guide.id, windowId, position: { mode: 'append' } });

  if (isNew) {
    const viewport = await pageViewport(tab.id);
    try {
      await enqueue(() => addStepFromEvent(rec, { kind: 'navigate', url: tab.url, pageTitle: tab.title, viewport }));
    } catch (err) {
      broadcast({ type: 'REC_ERROR', message: `Could not capture the first screenshot: ${err.message}` });
    }
  }
  broadcast({ type: 'GUIDE_UPDATED', guideId: guide.id });
  return rec;
}

async function snapshot(rec) {
  const tab = await activeTab(rec.windowId);
  if (!tab || !isRecordableUrl(tab.url)) throw new Error('The current tab cannot be captured.');
  const viewport = await pageViewport(tab.id);
  await addStepFromEvent(rec, { kind: 'snapshot', url: tab.url, pageTitle: tab.title, viewport });
}

async function addNote(_rec, { title, description }) {
  const rec = await getRec();
  if (rec.status === 'idle') return;
  let position = rec.position;
  await updateGuide(rec.guideId, (g) => {
    const step = {
      ...buildStep({ kind: 'note' }, { id: newId('step-') }),
      type: 'note',
      title: title || 'Note',
      description: description || '',
      titleEdited: true
    };
    const placed = placeStep(g.steps, step, rec.position);
    g.steps = placed.steps;
    position = placed.position;
    return g;
  });
  if (position !== rec.position) await setRec({ ...rec, position });
  broadcast({ type: 'GUIDE_UPDATED', guideId: rec.guideId });
}

async function retake(rec, stepId) {
  const tab = await activeTab(rec.windowId);
  if (!tab || !isRecordableUrl(tab.url)) throw new Error('The current tab cannot be captured.');
  const viewport = await pageViewport(tab.id);
  const imageId = await captureWindow(rec.windowId);
  let oldImage = null;
  await updateGuide(rec.guideId, (g) => {
    const step = g.steps.find((s) => s.id === stepId);
    if (!step) return g;
    oldImage = step.imageId;
    step.imageId = imageId;
    step.viewport = viewport || step.viewport;
    step.url = tab.url;
    step.pageTitle = tab.title;
    step.annotations = { ...step.annotations, redactions: [] };
    return g;
  });
  if (oldImage) await deleteImage(oldImage);
  broadcast({ type: 'GUIDE_UPDATED', guideId: rec.guideId });
}

async function handlePanelMessage(msg) {
  const rec = await getRec();
  switch (msg.type) {
    case 'GET_STATE':
      return { rec };
    case 'START':
      return { rec: await startRecording(msg) };
    case 'PAUSE':
      if (rec.status !== 'recording') return { rec };
      return { rec: await setRec({ ...rec, status: 'paused' }) };
    case 'RESUME': {
      if (rec.status !== 'paused') return { rec };
      const tab = await activeTab(rec.windowId);
      if (tab && isRecordableUrl(tab.url)) await injectRecorder(tab.id);
      return { rec: await setRec({ ...rec, status: 'recording' }) };
    }
    case 'STOP': {
      if (rec.status === 'idle') return { rec };
      await queue;
      const guideId = rec.guideId;
      const windowId = rec.windowId;
      const next = await setRec({ ...IDLE });
      if (msg.openReview && guideId) await openReviewTab(guideId, windowId);
      return { rec: next, guideId };
    }
    case 'SET_POSITION':
      if (rec.status === 'idle') return { rec };
      return { rec: await setRec({ ...rec, position: msg.position || { mode: 'append' } }) };
    case 'SNAPSHOT':
      if (rec.status === 'idle') throw new Error('Start a recording first.');
      await enqueue(() => snapshot(rec));
      return { rec: await getRec() };
    case 'ADD_NOTE':
      if (rec.status === 'idle') throw new Error('Start a recording first.');
      await enqueue(() => addNote(rec, msg));
      return { rec: await getRec() };
    case 'RETAKE':
      if (rec.status === 'idle') throw new Error('Start a recording first.');
      await enqueue(() => retake(rec, msg.stepId));
      return { rec };
    default:
      throw new Error(`Unknown message ${msg.type}`);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;

  if (msg.type === 'PAGE_EVENT') {
    // Enqueue synchronously so events keep the order they were sent in. The reply is
    // sent as soon as the screenshot exists so the page can release a held click.
    let replied = false;
    const reply = (captured) => {
      if (replied) return;
      replied = true;
      try { sendResponse({ ok: true, captured }); } catch { /* page navigated away */ }
    };
    enqueue(async () => {
      const rec = await getRec();
      if (rec.status !== 'recording' || !sender.tab) return;
      if (sender.frameId !== 0 || sender.tab.windowId !== rec.windowId) return;
      const tab = await chrome.tabs.get(sender.tab.id).catch(() => null);
      if (!tab?.active) return;
      await addStepFromEvent(rec, msg.event, () => reply(true));
    }).catch((err) => {
      broadcast({ type: 'REC_ERROR', message: `Could not capture step: ${err.message}` });
    }).finally(() => reply(false));
    return true;
  }

  if (msg.type === 'GUIDE_UPDATED' || msg.type === 'REC_STATE' || msg.type === 'REC_ERROR') return false;

  (async () => {
    try {
      sendResponse({ ok: true, ...(await handlePanelMessage(msg)) });
    } catch (err) {
      sendResponse({ ok: false, error: err.message || String(err) });
    }
  })();
  return true;
});

// Re-attach the recorder after full page loads and when the user switches tabs.
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  const rec = await getRec();
  if (rec.status === 'idle' || tab.windowId !== rec.windowId || !isRecordableUrl(tab.url)) return;
  await injectRecorder(tabId);
});

chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  const rec = await getRec();
  if (rec.status === 'idle' || windowId !== rec.windowId) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (isRecordableUrl(tab.url)) await injectRecorder(tabId);
  } catch (err) {
    console.warn('Tab lookup failed', err?.message);
  }
});

chrome.windows.onRemoved.addListener(async (windowId) => {
  const rec = await getRec();
  if (rec.status !== 'idle' && rec.windowId === windowId) await setRec({ ...IDLE });
});

chrome.commands.onCommand.addListener(async (command) => {
  const rec = await getRec();
  try {
    if (command === 'toggle-pause') {
      if (rec.status === 'recording') await setRec({ ...rec, status: 'paused' });
      else if (rec.status === 'paused') await handlePanelMessage({ type: 'RESUME' });
    } else if (command === 'take-snapshot' && rec.status !== 'idle') {
      await enqueue(() => snapshot(rec));
    }
  } catch (err) {
    broadcast({ type: 'REC_ERROR', message: err.message });
  }
});

async function syncAfterRestart() {
  const rec = await getRec();
  await chrome.storage.local.set({ recStatus: rec.status });
  await updateBadge(rec);
}
chrome.runtime.onStartup.addListener(syncAfterRestart);
chrome.runtime.onInstalled.addListener(syncAfterRestart);
