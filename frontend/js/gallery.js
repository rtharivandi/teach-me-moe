/* gallery.js — "🧪 Engines" (#/engines): every engine Net-san built, live, with its default
   settings. The student can play with each, ask Net-san to improve one, or delete it. */
import { loadEngines, mountEngine } from './engines.js';
import { icon } from './icons.js';
import { state } from './state.js';
import { ask, bubble, formDialog } from './ui.js';
import { $, api, element, post } from './util.js';

const KIND_BADGES = {
  plot: { iconName: 'chart', label: 'plot' },
  stepper: { glyph: '⏭', label: 'step by step' },
  simulation: { iconName: 'timer', label: 'simulation' },
};


function button(label, className, onClick) {
  const node = element('button', className, label);
  node.type = 'button';
  node.onclick = onClick;
  return node;
}

export async function openGallery() {
  const list = $('elist');
  list.innerHTML = '<p class="nwait"><span class="spin">✿</span> Fetching the engines…</p>';
  let engines;
  try {
    engines = await api('/api/engines?code=1');
  } catch (error) {
    list.textContent = error.message;
    return;
  }
  state.engines = Object.fromEntries(engines.map((engine) => [engine.name, engine]));
  list.innerHTML = '';
  if (!engines.length) {
    list.appendChild(
      element(
        'p',
        'empty-lib',
        'No engines yet. When an idea is best understood by playing with it (a distribution, an algorithm, a simulation), Net-san builds one inside a lesson and it shows up here ✿',
      ),
    );
    return;
  }
  engines.forEach((engine) => list.appendChild(engineCard(engine)));
}

function engineCard(engine) {
  const card = element('article', 'ecard card');
  const head = element('div', 'ehead');
  const titles = element('div');
  const meta = element('small', '', `${engine.name} · `);
  const kindBadge = KIND_BADGES[engine.kind];
  if (kindBadge && kindBadge.iconName) {
    meta.append(icon(kindBadge.iconName), ' ' + kindBadge.label);
  } else if (kindBadge && kindBadge.glyph) {
    meta.append(`${kindBadge.glyph} ${kindBadge.label}`);
  } else {
    meta.append(engine.kind || '');
  }
  meta.append(` · used in ${engine.used_in} lesson${engine.used_in === 1 ? '' : 's'}`);
  titles.append(element('h3', '', engine.title || engine.name), meta);
  const tools = element('div', 'etools');
  const deleteButton = button('', 'ghost', () => remove(engine, card));
  deleteButton.appendChild(icon('trash'));
  deleteButton.setAttribute('aria-label', 'Delete this engine');
  tools.append(
    button('✎ Improve', 'ghost', () => improve(engine, card)),
    deleteButton,
  );
  tools.lastChild.title = 'Delete this engine';
  head.append(titles, tools);

  const description = element('p', 'edesc', engine.description || '');
  description.title = 'Click to read all';
  description.onclick = () => description.classList.toggle('open');
  const board = element('div', 'eboard');
  const stage = element('div');
  board.appendChild(stage);
  /* the engine first; its (often long) description after, folded to two lines */
  card.append(head, board, description);
  mountEngine(stage, engine.name, {}); /* {} = the engine's own defaults */
  return card;
}

async function improve(engine, card) {
  const input = document.createElement('textarea');
  input.rows = 3;
  input.maxLength = 1000;
  input.className = 'efeedback';
  input.placeholder = 'What should Net-san change? e.g. “show the mean as a dashed line”, “slower animation”';
  const choice = await formDialog({ title: `Improve “${engine.title || engine.name}”`, body: input, okLabel: 'Ask Net-san' });
  const feedback = input.value.trim();
  if (choice !== 'ok' || feedback.length < 3) return;
  const board = card.querySelector('.eboard');
  board.innerHTML = '<p class="engine-fixing"><span class="spin">✿</span> Net-san is reworking her engine…</p>';
  try {
    const improved = await post(`/api/engines/${encodeURIComponent(engine.name)}/improve`, { feedback });
    await loadEngines();
    card.replaceWith(engineCard({ ...improved, used_in: engine.used_in }));
    bubble('Ta-da~ improved! Give it a spin ✿', 4000, 'relaxed');
  } catch (error) {
    bubble(error.message, 6000, 'concerned');
    const stage = element('div');
    board.replaceChildren(stage);
    mountEngine(stage, engine.name, {});
  }
}

async function remove(engine, card) {
  const warning = engine.used_in
    ? `Delete “${engine.title || engine.name}”? ${engine.used_in} lesson${engine.used_in === 1 ? '' : 's'} will only show its caption there.`
    : `Delete “${engine.title || engine.name}”?`;
  if (!(await ask(warning, 'Delete'))) return;
  try {
    await api('/api/engines/' + encodeURIComponent(engine.name), { method: 'DELETE' });
    delete state.engines[engine.name];
    card.remove();
  } catch (error) {
    bubble(error.message, 6000, 'concerned');
  }
}
