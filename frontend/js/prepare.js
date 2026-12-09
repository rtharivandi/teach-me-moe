/* prepare.js — the scene shown while Net-san writes a new lesson (1-2 minutes), instead of an
   empty or stale board with a one-line "thinking" message. */
import { expressionUrl } from './ui.js';
import { $ } from './util.js';

const STATUS_LINES = [
  'Sketching the story on the board…',
  'Checking every number with the calculator…',
  'Writing questions, and a hint for every wrong answer…',
  'A co-teacher is double-checking the lesson…',
  'Drawing the pictures…',
  'Almost there: tidying up the chalk…',
];
const STATUS_INTERVAL_MS = 9000;

let statusTimer = null;
let clockTimer = null;

export function startPreparing(title, topic) {
  const sprite = expressionUrl('chalk'); /* "Sketching the story on the board…" */
  if (sprite) $('prepare').querySelector('.prepsprite').src = sprite;
  $('preptitle').textContent = title;
  $('preptopic').textContent = topic ? `“${topic}”` : '';
  $('prepare').hidden = false;
  document.body.classList.add('preparing');

  let lineIndex = 0;
  $('prepstep').textContent = STATUS_LINES[0];
  statusTimer = setInterval(() => {
    lineIndex = Math.min(lineIndex + 1, STATUS_LINES.length - 1);
    $('prepstep').textContent = STATUS_LINES[lineIndex];
  }, STATUS_INTERVAL_MS);

  const started = Date.now();
  const showElapsed = () => {
    const seconds = Math.round((Date.now() - started) / 1000);
    $('preptime').textContent = seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  };
  showElapsed();
  clockTimer = setInterval(showElapsed, 1000);
}

/* Replaces the fallback timer once real server progress arrives, and swaps Net-san's pose to match. */
export function updatePreparing(label, spriteName) {
  if (statusTimer) {
    clearInterval(statusTimer);
    statusTimer = null;
  }
  if (label) $('prepstep').textContent = label;
  if (spriteName) {
    const sprite = expressionUrl(spriteName);
    if (sprite) $('prepare').querySelector('.prepsprite').src = sprite;
  }
}

export function stopPreparing() {
  clearInterval(statusTimer);
  statusTimer = null;
  clearInterval(clockTimer);
  clockTimer = null;
  $('prepare').hidden = true;
  document.body.classList.remove('preparing');
}
