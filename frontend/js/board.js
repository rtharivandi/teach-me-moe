/* board.js — the blackboard of a lesson: one block per step (a formula, a drawing, Markdown or a live
   engine), built up step by step. Moving forward on the same page only appends, so engines already on
   the board keep running with the student's settings. */
import { DIAGRAM_FORMATS, renderDiagram } from './diagrams.js';
import { mountEngine } from './engines.js';
import { engineOptions } from './questions.js';
import { latexToHtml, markdownToFragment } from './render.js';
import { EXAMPLES, state } from './state.js';
import { bubble, formDialog } from './ui.js';
import { $, cleanFragment, element, pictureCard, post } from './util.js';

/* Turn one lesson step into a blackboard block (latex / svg / markdown / engine / a real picture). */
export function renderItem(step) {
  const item = document.createElement('div');
  item.className = 'item';

  if (step.format === 'engine' && step.engine) {
    item.classList.add('engine-item');
    const stage = document.createElement('div');
    item.appendChild(stage);
    mountEngine(stage, step.engine.name, step.engine.params, engineOptions(step));
    const expand = document.createElement('button');
    expand.type = 'button';
    expand.className = 'engine-expand';
    expand.textContent = '⤢ Bigger';
    expand.title = 'Open this interactive picture in a big window';
    expand.onclick = () => openEngineBig(step);
    item.appendChild(expand);
  } else if (step.format === 'image' && step.image) {
    item.classList.add('photo-item');
    item.appendChild(pictureCard(step.image, 'photo'));
  } else if (DIAGRAM_FORMATS.has(step.format) && step.body) {
    item.classList.add('diagram-item', `diagram-${step.format}`);
    const stage = element('div', 'diagram-stage');
    item.appendChild(stage);
    renderDiagram(stage, step.format, step.body);
  } else if (step.format === 'svg') {
    item.classList.add('svg-item');
    const stage = element('div', 'svg-stage');
    stage.replaceChildren(cleanFragment(step.body));
    if (!stage.childNodes.length && step.body) stage.textContent = step.body;
    item.appendChild(stage);
    if (state.sessionId && step._id) {
      const redraw = element('button', 'svg-redraw', '✎ Redraw');
      redraw.type = 'button';
      redraw.title = 'Ask Net-san to redraw this chalkboard figure';
      redraw.onclick = () => redrawFigure(step, stage, redraw);
      item.appendChild(redraw);
    }
  } else {
    try {
      if (step.format === 'latex' && window.katex) {
        item.innerHTML = latexToHtml(step.body);
      } else {
        item.replaceChildren(markdownToFragment(step.body));
      }
      if (!item.childNodes.length && step.body) item.textContent = step.body;
    } catch (renderError) {
      /* fall back to the raw body if a formula or markup fails to render */
      item.textContent = step.body;
    }
  }

  if (step.caption) {
    const caption = document.createElement('small');
    caption.textContent = step.caption;
    item.appendChild(caption);
  }
  return item;
}

/* Lets the student ask Net-san to redraw one wonky SVG step without regenerating the whole lesson. */
async function redrawFigure(step, stage, button) {
  const input = element('input');
  input.type = 'text';
  input.maxLength = 400;
  input.placeholder = 'e.g. labels overlap, arrows miss the boxes (optional)';
  const field = element('div', 'field');
  field.append(element('label', '', 'What looks off? (leave blank for a general cleanup)'), input);
  const choice = await formDialog({ title: 'Redraw this figure', body: field, okLabel: 'Redraw ✎' });
  if (choice !== 'ok') return;

  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = 'Redrawing…';
  try {
    const updated = await post(`/api/sessions/${state.sessionId}/redraw`, {
      step_id: step._id,
      feedback: input.value.trim(),
    });
    step.body = updated.body;
    stage.replaceChildren(cleanFragment(updated.body));
    bubble('Fresh chalk! Better now~? ✿', 4000, 'chalk');
  } catch (error) {
    bubble("Hmm, I couldn't redraw that one: " + error.message, 5000, 'concerned');
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

/* The same engine, big, in a dialog (for small windows). Exploring only: no challenge there. */
function openEngineBig(step) {
  const dialog = $('enginedlg');
  const stage = document.createElement('div');
  $('enginebig').replaceChildren(stage);
  dialog.showModal();
  mountEngine(stage, step.engine.name, step.engine.params, {});
}
$('engineclose').onclick = () => $('enginedlg').close();

/* The empty board before a lesson: suggested topics. */
export function welcome() {
  const board = $('board');
  board.innerHTML =
    '<div class="welcome"><div class="big">Welcome, student! ✿</div><div>Type a topic above, or pick one of these:</div><div class="chips" id="chips"></div></div>';
  EXAMPLES.forEach((topic) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = topic;
    chip.onclick = () => {
      $('topic').value = topic;
      $('start').requestSubmit();
    };
    $('chips').appendChild(chip);
  });
}

/* Which step ids are on the board right now, in order. */
let boardStepIds = [];

const hasBoardContent = (step) => step.body || (step.format === 'engine' && step.engine) || (step.format === 'image' && step.image);

/* Which board a step is written on: its lesson page, or its own raised-hand answer (every answer
   starts on a clean board, and the lesson page never shows the answers asked on it). */
const boardOf = (step) => step._detourId || 'page ' + step._page;

/* Draws the board as it looks at step `lastIndex`: its board's steps from the last "replace" up to it. */
export function paintBoard(lastIndex, animateLast) {
  const board = $('board');
  const shownBoard = boardOf(state.steps[lastIndex]);
  const onShownBoard = (index) => boardOf(state.steps[index]) === shownBoard;
  let firstIndex = -1;
  for (let index = 0; index <= lastIndex; index++) {
    if (!onShownBoard(index)) continue;
    if (firstIndex < 0 || state.steps[index].action === 'replace') firstIndex = index;
  }
  const wantedIndexes = [];
  for (let index = firstIndex; index <= lastIndex; index++) {
    if (onShownBoard(index) && hasBoardContent(state.steps[index])) wantedIndexes.push(index);
  }
  const wantedIds = wantedIndexes.map((index) => state.steps[index]._id);

  const onlyAppending =
    boardStepIds.length > 0 &&
    boardStepIds.length <= wantedIds.length &&
    boardStepIds.every((stepId, position) => wantedIds[position] === stepId) &&
    board.querySelectorAll(':scope > .item').length === boardStepIds.length;
  if (!onlyAppending) {
    board.innerHTML = '';
    boardStepIds = [];
  }
  wantedIndexes.slice(boardStepIds.length).forEach((index) => {
    const item = renderItem(state.steps[index]);
    if (!(animateLast && index === lastIndex)) item.style.animation = 'none';
    const image = item.querySelector('img');
    if (image && !image.complete) {
      image.addEventListener('load', () => {
        board.scrollTop = board.scrollHeight;
      });
    }
    board.appendChild(item);
  });
  boardStepIds = wantedIds;
  board.scrollTop = board.scrollHeight;
  requestAnimationFrame(() => {
    board.scrollTop = board.scrollHeight;
  });
}

/* Step ids repeat across lessons ("1.0"...), so a new lesson must never append to the old board. */
export function clearBoardMemory() {
  boardStepIds = [];
}
