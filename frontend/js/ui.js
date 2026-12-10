/* ui.js — Net-san herself and the small shared pieces of the interface: her drawing (setSprite and
   the frame sequences), her speech bubble and dialogue line (say), her hand-written lines (sayLine,
   bubbleLine), idle chatter, pokes and focus mode; also the confirm/form dialogs and the busy message. */
import { fihDrawing, isChangingFih, wearingFih } from './fih.js';
import { renderDialogue } from './keywords.js';
import { line, pickLine } from './lines.js';
import { hooks, state, store } from './state.js';
import { $ } from './util.js';

/* ---------- helpers ---------- */
export function ask(title, okLabel = 'OK') {
  return new Promise((resolve) => {
    const dialog = $('askdlg');
    const okButton = $('askok');

    $('askt').textContent = title;
    okButton.textContent = okLabel;
    dialog.returnValue = ''; /* empty means dismissed without choosing */

    const finish = () => {
      dialog.removeEventListener('close', finish);
      resolve(dialog.returnValue === 'ok');
    };

    dialog.addEventListener('close', finish);
    dialog.showModal();
  });
}
/* A small form in a native <dialog>. The caller builds `body` (selects, inputs) and reads
   them after it resolves. Resolves 'ok', 'danger' (the optional red button) or null. */
export function formDialog({ title, body, okLabel = 'OK', dangerLabel = '' }) {
  return new Promise((resolve) => {
    const dialog = $('formdlg');
    const dangerButton = $('formdanger');

    $('formt').textContent = title;
    $('formok').textContent = okLabel;
    $('formbody').replaceChildren(body);
    dangerButton.hidden = !dangerLabel;
    dangerButton.textContent = dangerLabel;
    dangerButton.onclick = () => dialog.close('danger');
    dialog.returnValue = '';

    const finish = () => {
      dialog.removeEventListener('close', finish);
      const choice = dialog.returnValue;
      resolve(choice === 'ok' || choice === 'danger' ? choice : null);
    };

    dialog.addEventListener('close', finish);
    dialog.showModal();
    const firstField = body.querySelector('select, input');
    if (firstField) firstField.focus();
  });
}
export function showMessage(text, isError) {
  const statusEl = $('msg');
  statusEl.textContent = text || '';
  statusEl.className = isError ? 'err' : '';
}
export function setBusy(isBusy, message) {
  state.loading = isBusy;
  document.body.classList.toggle('busy', isBusy);
  $('go').disabled = isBusy;
  $('ask').disabled = isBusy || state.stepIndex < 0;

  if (!isBusy) {
    $('ask').textContent = 'Ask';
    showMessage('');
    if (shownExpression === 'thinking') setSprite(state.currentExpression || 'relaxed', false, true);
    return;
  }
  $('ask').innerHTML = '<span class="spin">✿</span>';
  startThinking();
  $('msg').className = '';
  $('msg').innerHTML = '<span class="spin">✿</span> ' + message;
}
/* ---------- Net-san's drawings ----------
   sprites/net-san/manifest.json (built by scripts/build_sprites.py from sprites/net-san_expressions)
   says which drawing is which. An expression with several frames plays them once in order and stays
   on the last one (or loops, e.g. "thinking"); one with a "talking" pair [closed, open] shows the
   open mouth while a line is being said and the closed one when she's done. In FIH mode (fih.js) every
   drawing becomes the fish suit, open-mouthed while she talks. */
const SPRITE_DIR = '/sprites/net-san/';
const DEFAULT_EXPRESSION = 'relaxed';
const DEFAULT_FRAME_MS = 1400;
const RESTING_EXPRESSION = 'casual'; /* outside lessons she goes back to this after a reaction */
const SETTLE_AFTER_MS = 8000;

let shownExpression = null;
let shownDrawing = null; /* { drawing, isTalking } of the last showDrawing, for redrawSprite */
let frameTimer = null;
let settleTimer = null;
const preloaded = new Set();

const closedMouth = (entry) => entry.frames[entry.frames.length - 1];
const openMouth = (entry) => (entry.talking ? entry.talking[entry.talking.length - 1] : closedMouth(entry));
const hasMouth = (entry) => Boolean(entry.talking) || wearingFih(); /* the fish suit talks with every expression */

export const spriteUrl = (drawing) => SPRITE_DIR + encodeURIComponent(drawing) + '.webp';
export function avatarUrl() {
  /* her round chat picture: always Net-san herself, also in the fish suit */
  if (state.sprites.avatar) return spriteUrl(state.sprites.avatar);
  const entry = expressionEntry(DEFAULT_EXPRESSION);
  return entry && entry.frames.length ? spriteUrl(entry.frames[0]) : '';
}

function expressionEntry(expression) {
  const expressions = state.sprites.expressions || {};
  return expressions[expression] || expressions[DEFAULT_EXPRESSION];
}

/* The first drawing of an expression (for places that show one still picture). */
export function expressionUrl(expression) {
  if (wearingFih()) return spriteUrl(fihDrawing(false));
  const entry = expressionEntry(expression);
  return entry && entry.frames.length ? spriteUrl(entry.frames[0]) : '';
}

export function preloadDrawings(drawings) {
  drawings.forEach((drawing) => {
    if (preloaded.has(drawing)) return;
    preloaded.add(drawing);
    new Image().src = spriteUrl(drawing);
  });
}

function showDrawing(drawing, isTalking = false) {
  shownDrawing = { drawing, isTalking };
  const url = spriteUrl(wearingFih() ? fihDrawing(isTalking) : drawing);
  document.querySelectorAll('.nsprite').forEach((spriteElement) => {
    spriteElement.hidden = false;
    spriteElement.classList.toggle('fihsuit', wearingFih()); /* the suit is a different shape: fih.css sizes it */
    if (!spriteElement.src.endsWith(url)) spriteElement.src = url;
  });
}

/* Shows the last drawing again (after she changed into or out of the fish suit). */
export function redrawSprite() {
  if (shownDrawing) showDrawing(shownDrawing.drawing, shownDrawing.isTalking);
}

/* A drawing outside the expressions (a skit frame), held for `holdMs` so nothing replaces it. */
export function showSkitFrame(drawing, holdMs) {
  clearInterval(frameTimer);
  shownExpression = null;
  state.holdUntil = Date.now() + holdMs;
  showDrawing(drawing);
}

/* While she waits for an answer (busy, writing a reply): the only time a "loop" expression loops. */
export const startThinking = () => setSprite('thinking', false, true, true);

/* Outside lessons she does not hold a reaction (a cheer, a pout) forever: some seconds after it she
   goes back to her resting pose. Lessons keep the face of the step; a skit or a held moment waits. */
export function settleLater() {
  clearTimeout(settleTimer);
  if (state.view === 'lesson') return;
  settleTimer = setTimeout(() => {
    if (state.view === 'lesson' || shownExpression === RESTING_EXPRESSION) return;
    const isBusy = state.loading || isChangingFih() || Date.now() < state.holdUntil || (hooks.skit && hooks.skit.busy());
    if (isBusy) {
      settleLater();
      return;
    }
    state.currentExpression = RESTING_EXPRESSION;
    setSprite(RESTING_EXPRESSION, false, true);
  }, SETTLE_AFTER_MS);
}

export function setSprite(expression, isTalking, forceUpdate, keepLooping = false) {
  const isHeld = !forceUpdate && Date.now() < state.holdUntil;
  if (isHeld) return;
  const entry = expressionEntry(expression);
  if (!entry || !entry.frames.length) return;
  if (expression !== RESTING_EXPRESSION) settleLater();

  if (isTalking && hasMouth(entry)) {
    showDrawing(openMouth(entry), true);
    shownExpression = expression;
    return;
  }
  if (expression === shownExpression && !forceUpdate) {
    /* already showing (or playing) it: only close the mouth after talking */
    if (hasMouth(entry)) showDrawing(closedMouth(entry));
    return;
  }

  shownExpression = expression;
  clearInterval(frameTimer);
  const frames = entry.frames;
  showDrawing(frames[0]);
  if (frames.length < 2) return;
  preloadDrawings(frames);
  let frameIndex = 0;
  frameTimer = setInterval(() => {
    frameIndex += 1;
    if (frameIndex >= frames.length) {
      if (!(entry.loop && keepLooping)) return clearInterval(frameTimer); /* chosen as an expression, it plays once */
      frameIndex = 0;
    }
    showDrawing(frames[frameIndex]);
  }, entry.frame_ms || DEFAULT_FRAME_MS);
}

export function say(text, expression) {
  clearInterval(state.typingTimer);
  state.typing = false;
  renderDialogue($('dlg'), text); /* [[keywords]] become clickable */
  setSprite(expression, false);
  document.body.classList.remove('talk');
}
/* ---------- Net-san: speech bubble, idle behaviour, poking ---------- */
export const pickRandomLine = (lines) => {
  let line;
  do {
    line = lines[Math.floor(Math.random() * lines.length)];
  } while (lines.length > 1 && line === state.lastLine);
  return (state.lastLine = line);
};
export const activeSprite = () => document.querySelector('.view.active .nsprite');
export function playAnimation(animationName) {
  const sprite = activeSprite();
  if (!sprite) return;

  sprite.classList.remove('hop', 'sway', 'tilt', 'poked', 'lean', 'shock');
  void sprite.offsetWidth; /* force a reflow so the animation can restart */
  sprite.classList.add(animationName);
  sprite.addEventListener('animationend', () => sprite.classList.remove(animationName), {
    once: true,
  });
}

/* Show the expression for a line she says in a bubble or chat; if it has a talking pair, the mouth
   stays open for about as long as the line takes to say, then closes. */
export function flapSprite(expression, textLength) {
  const talkDuration = Math.min(1600, textLength * 55);
  setSprite(expression, false, true);
  const entry = expressionEntry(expression);
  if (!entry || !hasMouth(entry)) return;
  state.holdUntil = Date.now() + talkDuration;
  showDrawing(openMouth(entry), true);
  setTimeout(() => {
    if (shownExpression === expression) showDrawing(closedMouth(entry));
  }, talkDuration);
}
/* Her speech bubble on the current page for `milliseconds`, with `expression` (or her current one).
   expression null = leave her drawing alone (a skit is showing its own). */
export function bubble(text, milliseconds = 4500, expression) {
  document.querySelectorAll('.bubble').forEach((speechBubble) => speechBubble.classList.remove('show'));
  const speechBubble = document.querySelector('.view.active .bubble');
  if (!speechBubble) return;
  speechBubble.textContent = text;
  speechBubble.classList.add('show');
  clearTimeout(state.bubbleTimer);
  state.bubbleTimer = setTimeout(() => speechBubble.classList.remove('show'), milliseconds);
  if (expression === null) return;
  const currentExpression =
    state.view === 'lesson' ? (state.steps[state.stepIndex] && state.steps[state.stepIndex].expression) || 'casual' : state.currentExpression;
  if (expression || !state.typing || state.view !== 'lesson') flapSprite(expression || currentExpression, text.length);
}
/* Her hand-written lines (NETSAN_LINES.md). Both helpers stay silent when a slot has no lines. */
/* A face written at the start of the line wins over `expression` (the situation's usual face). */
export function sayLine(slot, expression, values) {
  const picked = pickLine(slot, values);
  if (picked.text) say(picked.text, picked.expression || expression);
}
export function bubbleLine(slot, milliseconds, expression, values) {
  const picked = pickLine(slot, values);
  if (!picked.text) return;
  bubble(picked.text, milliseconds, expression === null ? null : picked.expression || expression);
}

const CHALK_BREAK_CHANCE = 1 / 40;
const LONG_IDLE_MS = 90000;

/* The idle line that fits what the student is doing right now: { text, expression } (see pickLine). */
export function pickIdleLine() {
  const idle = Date.now() - state.lastActivity;
  const pomo = hooks.pomodoro && hooks.pomodoro();
  if (Math.random() < CHALK_BREAK_CHANCE && line('chalk_break')) return pickLine('chalk_break');
  if (pomo && pomo.running && pomo.mode === 'break') return pickLine('idle_break');
  if (['home', 'chat', 'cards', 'notes', 'slides', 'engines'].includes(state.view)) return pickLine('idle_' + state.view);
  if (state.stepIndex < 0) return pickLine('idle_blank');
  if (idle > LONG_IDLE_MS && Math.random() < 0.5) return pickLine('idle_long');
  return pickLine(hooks.locked() ? 'idle_lesson_locked' : 'idle_lesson');
}
/* "Net-san~ Trying to focus here…": no skits, idle chatter or idle hops. She still reacts to what
   the student does (answers, pokes) and still performs when asked. */
export const isQuiet = () => store.get('quiet', false) === true;
export function setQuiet(quiet) {
  store.set('quiet', quiet);
  if (quiet && hooks.skit && hooks.skit.busy()) hooks.skit.stop();
  window.dispatchEvent(new CustomEvent('quiet-changed'));
  bubbleLine(quiet ? 'quiet_on' : 'quiet_off', 3200, quiet ? 'embarrassed' : 'happy');
}

export function maybeIdleChat() {
  clearTimeout(state.idleTimer);
  if (
    !document.hidden &&
    !state.loading &&
    !state.typing &&
    !isChangingFih() &&
    !isQuiet() &&
    Date.now() - state.lastActivity > 10000 &&
    activeSprite() &&
    !activeSprite().hidden
  ) {
    const skit = hooks.skit;
    if (state.view === 'cards' && skit && !skit.busy() && Math.random() < 0.65 && skit.start()) {
      /* Net-san performs */
    } else if (!(hooks.skit && hooks.skit.busy())) {
      playAnimation(pickRandomLine(['hop', 'sway', 'tilt']));
      const idleLine = pickIdleLine();
      if (idleLine.text && Math.random() < 0.75) bubble(idleLine.text, 4800, idleLine.expression);
    }
  }
  state.idleTimer = setTimeout(maybeIdleChat, 9000 + Math.random() * 8000);
}
/* any click or key counts as activity (idle chatter waits for 10 s without any) */
['pointerdown', 'keydown'].forEach((eventName) =>
  document.addEventListener(eventName, () => (state.lastActivity = Date.now()), { passive: true }),
);
export function pokeNetSan() {
  if (isChangingFih()) return;
  state.lastActivity = Date.now();
  clearTimeout(state.pokeTimer);
  state.pokes++;
  state.pokeTimer = setTimeout(() => (state.pokes = 0), 6000);
  playAnimation('poked');
  if (state.pokes >= 8) bubbleLine('poke_3', 3800, 'pouting');
  else if (state.pokes >= 4) bubbleLine('poke_2', 3000, 'angry');
  else bubbleLine('poke_1', 2400, 'flustered');
}
document.querySelectorAll('.nsprite').forEach((sprite) => {
  sprite.addEventListener('click', pokeNetSan);
  sprite.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      pokeNetSan();
    }
  });
});
state.idleTimer = setTimeout(maybeIdleChat, 9000);
