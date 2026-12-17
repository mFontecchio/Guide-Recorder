// Pure helpers for turning captured page events into guide steps.
// No chrome.* or DOM APIs here so the logic can be unit tested in Node.

export const MERGE_WINDOW_MS = 120000;

function clip(text, max = 60) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

function quoted(label) {
  const l = clip(label);
  return l ? `"${l}"` : '';
}

export function describeEvent(evt) {
  const label = quoted(evt.label);
  const tag = (evt.tag || '').toLowerCase();
  const role = (evt.role || '').toLowerCase();
  const inputType = (evt.inputType || '').toLowerCase();

  switch (evt.kind) {
    case 'input': {
      if (evt.masked) return label ? `Enter the value in ${label}` : 'Enter the value';
      const value = quoted(evt.value);
      if (!value) return label ? `Clear ${label}` : 'Clear the field';
      return label ? `Type ${value} in ${label}` : `Type ${value}`;
    }
    case 'select': {
      const value = quoted(evt.value);
      return label ? `Select ${value} from ${label}` : `Select ${value}`;
    }
    case 'key':
      return `Press ${evt.key || 'Enter'}`;
    case 'navigate':
      return evt.pageTitle ? `Open ${quoted(evt.pageTitle)}` : 'Open the page';
    case 'snapshot':
      return evt.pageTitle ? `Review ${quoted(evt.pageTitle)}` : 'Review the page';
    case 'note':
      return 'Note';
    case 'click':
    default: {
      if (!label) return 'Click here';
      if (inputType === 'checkbox' || role === 'checkbox' || role === 'switch') return `Toggle ${label}`;
      if (inputType === 'radio' || role === 'radio') return `Choose ${label}`;
      if (role === 'tab') return `Open the ${label} tab`;
      if (role === 'menuitem' || role === 'option' || tag === 'option') return `Select ${label}`;
      if (tag === 'a' || role === 'link') return `Click the ${label} link`;
      if (tag === 'button' || role === 'button' || inputType === 'submit' || inputType === 'button') return `Click the ${label} button`;
      if (tag === 'input' || tag === 'textarea' || role === 'textbox' || role === 'combobox' || tag === 'select') return `Click the ${label} field`;
      return `Click ${label}`;
    }
  }
}

export function defaultAnnotations() {
  return { highlight: true, click: true, redactions: [] };
}

export function buildStep(evt, { id, imageId, now = Date.now() } = {}) {
  const hasTarget = !!evt.rect;
  return {
    id,
    type: evt.kind || 'click',
    title: describeEvent(evt),
    description: '',
    url: evt.url || '',
    pageTitle: evt.pageTitle || '',
    createdAt: now,
    imageId: imageId || null,
    viewport: evt.viewport || null,
    target: hasTarget
      ? {
          rect: evt.rect,
          point: evt.point || { x: evt.rect.x + evt.rect.w / 2, y: evt.rect.y + evt.rect.h / 2 },
          label: evt.label || '',
          tag: evt.tag || '',
          role: evt.role || '',
          inputType: evt.inputType || '',
          selector: evt.selector || ''
        }
      : null,
    value: evt.masked ? '' : (evt.value ?? ''),
    annotations: {
      ...defaultAnnotations(),
      highlight: hasTarget,
      click: hasTarget && (evt.kind === 'click' || !evt.kind)
    }
  };
}

// An input/select event that follows a click on the same element becomes part of
// that click step instead of a separate step ("Click Name" + "Type x" -> "Type x in Name").
export function findMergeTarget(steps, evt, anchorIndex, now = Date.now()) {
  if (evt.kind !== 'input' && evt.kind !== 'select') return -1;
  if (anchorIndex < 0 || anchorIndex >= steps.length) return -1;
  const prev = steps[anchorIndex];
  if (!prev || !prev.target || !evt.selector) return -1;
  if (prev.type !== 'click' && prev.type !== evt.kind) return -1;
  if (prev.target.selector !== evt.selector) return -1;
  if (now - (prev.updatedAt || prev.createdAt || 0) > MERGE_WINDOW_MS) return -1;
  return anchorIndex;
}

export function mergeIntoStep(step, evt, { imageId, now = Date.now() } = {}) {
  const userEditedTitle = step.titleEdited === true;
  return {
    ...step,
    type: evt.kind,
    title: userEditedTitle ? step.title : describeEvent(evt),
    value: evt.masked ? '' : (evt.value ?? ''),
    imageId: imageId || step.imageId,
    viewport: evt.viewport || step.viewport,
    target: evt.rect
      ? { ...step.target, rect: evt.rect, label: evt.label || step.target.label }
      : step.target,
    annotations: { ...step.annotations, click: false },
    updatedAt: now
  };
}

// Recording position. mode: 'append' | 'insertAfter' | 'replace'.
// Returns the index the anchor step occupies for merge checks.
export function anchorIndex(steps, position) {
  if (!position || position.mode === 'append') return steps.length - 1;
  const idx = steps.findIndex((s) => s.id === position.stepId);
  if (idx === -1) return steps.length - 1;
  if (position.mode === 'replace') return idx - 1;
  return idx;
}

// Places `step` according to `position` and returns the new steps array plus the
// position to use for the next captured step.
export function placeStep(steps, step, position) {
  const next = steps.slice();
  if (!position || position.mode === 'append') {
    next.push(step);
    return { steps: next, position: { mode: 'append' }, replaced: null };
  }
  const idx = next.findIndex((s) => s.id === position.stepId);
  if (idx === -1) {
    next.push(step);
    return { steps: next, position: { mode: 'append' }, replaced: null };
  }
  if (position.mode === 'replace') {
    const replaced = next[idx];
    next[idx] = step;
    return { steps: next, position: { mode: 'append' }, replaced };
  }
  next.splice(idx + 1, 0, step);
  return { steps: next, position: { mode: 'insertAfter', stepId: step.id }, replaced: null };
}

export function slugify(text, fallback = 'guide') {
  const s = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return s || fallback;
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}
