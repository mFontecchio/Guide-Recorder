import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeEvent, buildStep, findMergeTarget, mergeIntoStep, anchorIndex, placeStep, slugify
} from '../../extension/lib/steps.js';

const rect = { x: 10, y: 20, w: 100, h: 30 };

test('describeEvent words clicks by element kind', () => {
  assert.equal(describeEvent({ kind: 'click', tag: 'button', label: 'Save' }), 'Click the "Save" button');
  assert.equal(describeEvent({ kind: 'click', tag: 'a', label: 'Process' }), 'Click the "Process" link');
  assert.equal(describeEvent({ kind: 'click', tag: 'div', role: 'tab', label: 'Variables' }), 'Open the "Variables" tab');
  assert.equal(describeEvent({ kind: 'click', tag: 'input', inputType: 'checkbox', label: 'Enabled' }), 'Toggle "Enabled"');
  assert.equal(describeEvent({ kind: 'click', tag: 'div', label: '' }), 'Click here');
});

test('describeEvent hides masked values and handles selects', () => {
  assert.equal(describeEvent({ kind: 'input', label: 'Password', value: 'secret', masked: true }), 'Enter the value in "Password"');
  assert.equal(describeEvent({ kind: 'input', label: 'Step name', value: 'Deploy DB' }), 'Type "Deploy DB" in "Step name"');
  assert.equal(describeEvent({ kind: 'select', label: 'Environment', value: 'Production' }), 'Select "Production" from "Environment"');
});

test('describeEvent truncates long labels', () => {
  const title = describeEvent({ kind: 'click', tag: 'button', label: 'x'.repeat(200) });
  assert.ok(title.length < 90, title);
  assert.ok(title.includes('…'));
});

test('buildStep never stores a masked value', () => {
  const s = buildStep({ kind: 'input', rect, label: 'Password', value: 'hunter2', masked: true }, { id: 's1', imageId: 'i1' });
  assert.equal(s.value, '');
  assert.ok(!s.title.includes('hunter2'));
});

test('input after a click on the same field merges into that step', () => {
  const now = 1_000_000;
  const click = buildStep({ kind: 'click', rect, tag: 'input', label: 'Name', selector: '#name' }, { id: 'a', imageId: 'img-a', now });
  const steps = [click];
  const evt = { kind: 'input', rect, label: 'Name', selector: '#name', value: 'Octo' };
  const idx = findMergeTarget(steps, evt, anchorIndex(steps, { mode: 'append' }), now + 5000);
  assert.equal(idx, 0);
  const merged = mergeIntoStep(steps[0], evt, { imageId: 'img-b', now: now + 5000 });
  assert.equal(merged.type, 'input');
  assert.equal(merged.title, 'Type "Octo" in "Name"');
  assert.equal(merged.imageId, 'img-b');
  assert.equal(merged.annotations.click, false);
});

test('merge is skipped for a different field, a stale click, or a user-edited title', () => {
  const now = 1_000_000;
  const click = buildStep({ kind: 'click', rect, tag: 'input', label: 'Name', selector: '#name' }, { id: 'a', now });
  assert.equal(findMergeTarget([click], { kind: 'input', selector: '#other' }, 0, now), -1);
  assert.equal(findMergeTarget([click], { kind: 'input', selector: '#name' }, 0, now + 10 * 60 * 1000), -1);
  const edited = mergeIntoStep({ ...click, title: 'My title', titleEdited: true }, { kind: 'input', value: 'x' });
  assert.equal(edited.title, 'My title');
});

test('placeStep appends, inserts sequentially, and replaces', () => {
  const s = (id) => ({ id });
  let res = placeStep([s('a'), s('b')], s('c'), { mode: 'append' });
  assert.deepEqual(res.steps.map((x) => x.id), ['a', 'b', 'c']);

  res = placeStep([s('a'), s('b')], s('x'), { mode: 'insertAfter', stepId: 'a' });
  assert.deepEqual(res.steps.map((x) => x.id), ['a', 'x', 'b']);
  assert.deepEqual(res.position, { mode: 'insertAfter', stepId: 'x' });
  res = placeStep(res.steps, s('y'), res.position);
  assert.deepEqual(res.steps.map((x) => x.id), ['a', 'x', 'y', 'b']);

  res = placeStep([s('a'), s('b')], s('z'), { mode: 'replace', stepId: 'a' });
  assert.deepEqual(res.steps.map((x) => x.id), ['z', 'b']);
  assert.equal(res.replaced.id, 'a');
  assert.deepEqual(res.position, { mode: 'append' });

  res = placeStep([s('a')], s('q'), { mode: 'insertAfter', stepId: 'missing' });
  assert.deepEqual(res.steps.map((x) => x.id), ['a', 'q']);
});

test('anchorIndex points at the step a new input could merge into', () => {
  const steps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(anchorIndex(steps, { mode: 'append' }), 2);
  assert.equal(anchorIndex(steps, { mode: 'insertAfter', stepId: 'a' }), 0);
  assert.equal(anchorIndex(steps, { mode: 'replace', stepId: 'b' }), 0);
});

test('slugify makes safe file names', () => {
  assert.equal(slugify('Add a step: Octopus / Deploy!'), 'add-a-step-octopus-deploy');
  assert.equal(slugify('***'), 'guide');
});
