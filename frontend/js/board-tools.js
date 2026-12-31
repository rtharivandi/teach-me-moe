/* Pair the chalk with dialogue, leaving live engines and the current quiz in place. */
import { plainDialogue } from './keywords.js';
import { state, store } from './state.js';
import { $, element } from './util.js';

let following = true;
const board = $('board');
const jump = $('boardjump');
const resize = new ResizeObserver(() => {
  if (following && board.clientHeight) board.scrollTop = board.scrollHeight;
  updateJump();
});

function updateJump() {
  jump.hidden = following || board.scrollHeight <= board.clientHeight;
}

board.addEventListener('scroll', () => {
  if (!board.clientHeight) return;
  following = board.scrollHeight - board.clientHeight - board.scrollTop < 16;
  updateJump();
});
jump.onclick = () => {
  following = true;
  board.scrollTop = board.scrollHeight;
  updateJump();
};

export function resetBoardTools() {
  following = true;
  resize.disconnect();
  jump.hidden = true;
  $('linenumber').textContent = '';
}

function addPin(toolbar, step, number) {
  const key = 'pins:' + state.sessionId;
  const button = element('button', 'pin-step');
  const label = step._question || step._pageTitle;
  const refresh = () => {
    const pinned = Object.hasOwn(store.get(key, {}), step._id);
    button.textContent = pinned ? '★ Pinned' : '☆ Pin this step';
    button.setAttribute('aria-pressed', String(pinned));
  };
  button.onclick = () => {
    const pins = store.get(key, {});
    if (Object.hasOwn(pins, step._id)) delete pins[step._id];
    else pins[step._id] = `${label} · ${number} · ${plainDialogue(step.dialogue).slice(0, 60)}`;
    store.set(key, pins);
    refresh();
  };
  refresh();
  toolbar.append(button);
}

export function attachBoardTools(item, step) {
  const number = step._number;
  const toolbar = element('div', 'chalk-tools');
  toolbar.append(element('span', '', number));
  const read = element('button', 'read-line', '↶ Read line');
  read.hidden = !step.dialogue;
  read.onclick = () => {
    $('lineheading').textContent = `${number} · ${step._pageTitle}`;
    $('linetext').textContent = plainDialogue(step.dialogue);
    $('linepreview').showModal();
  };
  toolbar.append(read);
  addPin(toolbar, step, number);
  const action = item.querySelector(':scope > .engine-expand, :scope > .svg-redraw');
  if (action) toolbar.append(action);
  item.prepend(toolbar);
  resize.observe(item);
}

export function highlightBoard(step) {
  const items = board.querySelectorAll(':scope > .item');
  items.forEach((item, index) => item.classList.toggle('latest-chalk', index === items.length - 1));
  $('linenumber').textContent = items.length ? ' · ' + items[items.length - 1].querySelector('.chalk-tools span').textContent : '';
  jump.textContent = '↓ Back to step ' + step._number;
  if (following) board.scrollTop = board.scrollHeight;
  updateJump();
}
