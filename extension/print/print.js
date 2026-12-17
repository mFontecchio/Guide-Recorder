import { getGuide, getImage } from '../lib/db.js';
import { renderStep, canvasToBlob } from '../lib/render.js';
import { h } from '../lib/ui.js';

const guideId = new URLSearchParams(location.search).get('guide');

async function main() {
  const guide = await getGuide(guideId);
  const container = document.getElementById('steps');
  if (!guide) {
    container.textContent = 'This guide no longer exists.';
    return;
  }
  document.title = guide.title;
  document.getElementById('title').textContent = guide.title;
  document.getElementById('desc').textContent = guide.description || '';

  const sections = [];
  for (let i = 0; i < guide.steps.length; i++) {
    const s = guide.steps[i];
    let img = null;
    if (s.imageId) {
      const canvas = await renderStep(s, await getImage(s.imageId), { number: i + 1, total: guide.steps.length, showBadge: true });
      const url = URL.createObjectURL(await canvasToBlob(canvas, 'image/png'));
      img = h('img', { src: url, alt: `Step ${i + 1}` });
    }
    sections.push(
      h('section', { class: 'step' },
        h('div', { class: 'step-head' }, h('span', { class: 'num', text: i + 1 }), h('h2', { text: s.title })),
        s.description && h('p', { text: s.description }),
        img,
        s.url && s.type !== 'note' && h('p', { class: 'url', text: s.url })
      )
    );
  }
  container.replaceChildren(...sections);
  await Promise.all([...document.images].map((im) => (im.complete ? null : new Promise((r) => { im.onload = im.onerror = r; }))));
  window.print();
}

document.getElementById('print').addEventListener('click', () => window.print());
main().catch((err) => {
  document.getElementById('steps').textContent = `Could not prepare the guide: ${err.message}`;
});
