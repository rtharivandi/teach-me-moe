/* ui.js — Net-san herself and the small shared pieces of the interface: her drawing (setSprite and
   the frame sequences), her speech bubble and dialogue line (say), her hand-written lines (sayLine,
   bubbleLine), idle chatter, pokes and focus mode; also the confirm/form dialogs and the busy message. */
import { fihDrawing, isChangingFih, wearingFih } from './fih.js';
import { renderDialogue } from './keywords.js';
import { line, pickLine } from './lines.js';
import { playVoice, voiceClipCount } from './sounds.js';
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
const NIGHT_START_HOUR = 22; /* 10 PM local time: resting pose becomes sleepy.webp */
const NIGHT_END_HOUR = 5; /* 5 AM local time: back to casual.webp */
const SETTLE_AFTER_MS = 8000;
const SLEEPY_FIDGET_MIN_MS = 25000;
const SLEEPY_FIDGET_EXTRA_MS = 25000;
const SLEEPY_RUB_MS = 1500;
const SLEEPY_YAWN_MS = 1600;
const LESSON_SLEEPY_IDLE_MS = 70000;
const THINKING_BARK_DELAY_MS = 350;
const AMBIENT_TYPING_MIN_CHARS = 16;
const AMBIENT_BACKSPACE_BURST = 12;
const AMBIENT_HESITATION_MS = 22000;

let shownExpression = null;
let shownDrawing = null; /* { drawing, isTalking } of the last showDrawing, for redrawSprite */
let frameTimer = null;
let settleTimer = null;
let thinkingBarkTimer = null;
let sleepyFidgetTimer = null;
let sleepyStepTimers = [];
const preloaded = new Set();

export function isLateNight(now = new Date()) {
  const hour = now.getHours();
  return hour >= NIGHT_START_HOUR || hour < NIGHT_END_HOUR;
}

function isPomodoroBreak() {
  const pomo = hooks.pomodoro && hooks.pomodoro();
  return Boolean(pomo && pomo.running && pomo.mode === 'break');
}

function isPomodoroFocus() {
  const pomo = hooks.pomodoro && hooks.pomodoro();
  return Boolean(pomo && pomo.running && pomo.mode === 'focus');
}

function hasExpression(name) {
  const expressions = (state.sprites && state.sprites.expressions) || {};
  return Boolean(expressions[name] && expressions[name].frames && expressions[name].frames.length);
}

const shouldRestSleepy = () => isLateNight() || isPomodoroBreak();
export const restingExpression = () => {
  if (shouldRestSleepy()) return 'sleepy';
  const moodKind = state.mood && state.mood.kind;
  if (moodKind === 'miffed' && hasExpression('pouting')) return 'pouting';
  if (moodKind === 'proud' && hasExpression('relaxed')) return 'relaxed';
  if (moodKind === 'focused' && hasExpression('determined')) return 'determined';
  if (isPomodoroFocus() && hasExpression('reading')) return 'reading';
  return 'casual';
};

const MOOD_PEEK_MS = 3600;
let moodPeekTimer = null;

const MOOD_EMBLEMS = {
  chill: {
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="3.2" fill="#ffe58a" stroke="#5b2745" stroke-width="1.8"/>' +
      '<path d="M12 3.5C13.6 3.5 14.4 6.2 13.4 8.2M20.5 12C20.5 13.6 17.8 14.4 15.8 13.4M12 20.5C10.4 20.5 9.6 17.8 10.6 15.8M3.5 12C3.5 10.4 6.2 9.6 8.2 10.6" stroke="#ee5d94" stroke-width="2.2" stroke-linecap="round"/>' +
      '</svg>',
    label: () => 'Chill',
    title: () => 'Net-san is relaxed and hanging out~',
  },
  proud: {
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M12 2.8L14.3 9.2L20.8 11.5L14.3 13.8L12 20.2L9.7 13.8L3.2 11.5L9.7 9.2L12 2.8Z" fill="#ffe58a" stroke="#5b2745" stroke-width="1.9" stroke-linejoin="round"/>' +
      '<circle cx="18.6" cy="5.4" r="1.8" fill="#ff9cc2" stroke="#5b2745" stroke-width="1.4"/>' +
      '</svg>',
    label: (streak) => (streak >= 2 ? `Proud ×${streak}` : 'Proud'),
    title: (streak) => (streak >= 2 ? `Net-san is proud of your streak~ (${streak} in a row)` : 'Net-san is proud of you~'),
  },
  focused: {
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M13.2 3L5.8 13.2H11.6L10.6 21L18.2 10.8H12.4L13.2 3Z" fill="#8fe5c9" stroke="#5b2745" stroke-width="1.9" stroke-linejoin="round"/>' +
      '</svg>',
    label: () => 'Focused',
    title: () => 'Net-san is locked in with you!',
  },
  miffed: {
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M7.2 18.2H17.2C19.5 18.2 21.2 16.6 21.2 14.5C21.2 12.6 19.8 11.1 17.9 10.8C17.4 7.9 14.9 5.8 11.9 5.8C9 5.8 6.6 7.8 6 10.6C4.2 11 2.8 12.6 2.8 14.5C2.8 16.6 4.7 18.2 7.2 18.2Z" fill="#d9ccff" stroke="#5b2745" stroke-width="1.9" stroke-linejoin="round"/>' +
      '<path d="M9.4 13.4L11.4 14.6M14.6 13.4L12.6 14.6" stroke="#5b2745" stroke-width="1.7" stroke-linecap="round"/>' +
      '</svg>',
    label: () => 'Miffed',
    title: () => 'Net-san is still a little miffed…',
  },
  sleepy: {
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M18.4 15.2A7.2 7.2 0 0 1 9.2 5.4A7.6 7.6 0 1 0 18.4 15.2Z" fill="#c9b6ff" stroke="#5b2745" stroke-width="1.9" stroke-linejoin="round"/>' +
      '<circle cx="17.2" cy="7.2" r="1.5" fill="#ffe58a" stroke="#5b2745" stroke-width="1.4"/>' +
      '</svg>',
    label: () => 'Sleepy',
    title: () => 'Net-san is getting sleepy…',
  },
  reading: {
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M12 6.8C10 5.3 7.2 5 4 5.6V17.8C7.2 17.2 10 17.5 12 19C14 17.5 16.8 17.2 20 17.8V5.6C16.8 5 14 5.3 12 6.8Z" fill="#ffe58a" stroke="#5b2745" stroke-width="1.9" stroke-linejoin="round"/>' +
      '<path d="M12 6.8V19" stroke="#5b2745" stroke-width="1.8" stroke-linecap="round"/>' +
      '</svg>',
    label: () => 'Reading',
    title: () => 'Net-san is reading Neuromancer while you focus~',
  },
};

function resolvedMoodKey() {
  const moodKind = state.mood && state.mood.kind;
  if (moodKind && moodKind !== 'neutral' && MOOD_EMBLEMS[moodKind]) return moodKind;
  if (shouldRestSleepy()) return 'sleepy';
  if (isPomodoroFocus() && hasExpression('reading')) return 'reading';
  return 'chill';
}

export function currentMoodPayload() {
  return {
    kind: resolvedMoodKey(),
    streak: Number((state.mood && state.mood.streak) || 0),
  };
}

/* Syncs the floating mood sticker pill beside every full-size Net-san sprite (.sbox / #spritebox).
   Always appears on hover; when `peek` is true (mood just changed), pops in briefly for 3.6s. */
export function syncMoodEmblem(peek = false) {
  const mood = state.mood || { kind: 'neutral', streak: 0 };
  const key = resolvedMoodKey();
  const entry = MOOD_EMBLEMS[key] || MOOD_EMBLEMS.chill;
  const labelText = entry.label(mood.streak || 0);
  const titleText = entry.title(mood.streak || 0);

  if (peek) clearTimeout(moodPeekTimer);
  document.querySelectorAll('.sbox, #spritebox').forEach((container) => {
    let badge = container.querySelector('.mood-emblem');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'mood-emblem';
      container.appendChild(badge);
    }
    badge.className = `mood-emblem mood-${key}` + (peek ? ' peek' : '');
    badge.innerHTML = entry.svg + `<span>${labelText}</span>`;
    badge.title = titleText;
    badge.setAttribute('aria-label', titleText);
  });

  if (peek) {
    moodPeekTimer = setTimeout(() => {
      document.querySelectorAll('.mood-emblem.peek').forEach((badge) => badge.classList.remove('peek'));
    }, MOOD_PEEK_MS);
  }
}

/* ---------- live tool / internet activity badge above Net-san's head ---------- */
const ACTIVITY_POLL_MS = 350;
let activityPollTimer = null;
let activityPollInFlight = false;
let shownActivityKey = '';

const TOOL_ACTIVITY_ICONS = {
  web:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="2"/>' +
    '<ellipse cx="12" cy="12" rx="4" ry="8.5" stroke="currentColor" stroke-width="1.7"/>' +
    '<path d="M4 9.5H20M4 14.5H20" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
    '</svg>',
  image:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<rect x="3.5" y="5.5" width="17" height="13" rx="3" stroke="currentColor" stroke-width="2"/>' +
    '<circle cx="9" cy="10" r="1.6" fill="currentColor"/>' +
    '<path d="M5.5 16.5L10 12.2L13.4 15.2L15.8 13L18.5 16.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>',
  calc:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<rect x="5" y="3.5" width="14" height="17" rx="3" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M8.5 8H15.5M8.8 12.5H10.5M13.5 12.5H15.2M8.8 16H10.5M13.5 16H15.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '</svg>',
  notes:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M6 4.5H16.5L19 7V19.5H6V4.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M9 10.5H16M9 14.5H14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
    '</svg>',
  memory:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M12 3.5L14.2 9.4L20 11.6L14.2 13.8L12 19.7L9.8 13.8L4 11.6L9.8 9.4L12 3.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>' +
    '</svg>',
  tool:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="3.4" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M12 3.5V6M12 18V20.5M3.5 12H6M18 12H20.5M6 6L7.8 7.8M16.2 16.2L18 18M18 6L16.2 7.8M7.8 16.2L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '</svg>',
};

/* Shows or hides the small spinning activity indicator above Net-san's head. */
export function setToolActivity(active) {
  const nextKey = active ? `${active.kind || 'tool'}::${active.label || ''}` : '';
  if (nextKey === shownActivityKey) return;
  shownActivityKey = nextKey;

  document.querySelectorAll('.sbox, #spritebox').forEach((container) => {
    let badge = container.querySelector('.tool-badge');
    if (!active) {
      if (badge) badge.classList.remove('show');
      return;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'tool-badge';
      badge.setAttribute('role', 'status');
      badge.setAttribute('aria-live', 'polite');
      container.appendChild(badge);
    }
    const kind = TOOL_ACTIVITY_ICONS[active.kind] ? active.kind : 'tool';
    const labelText = String(active.label || 'Using a tool…');
    badge.className = `tool-badge kind-${kind} show`;
    badge.innerHTML =
      `<span class="tool-spinner" aria-hidden="true">${TOOL_ACTIVITY_ICONS[kind]}</span>` +
      `<span class="tool-label"></span>`;
    badge.querySelector('.tool-label').textContent = labelText;
  });
}

async function pollLiveActivity() {
  if (activityPollInFlight) return;
  activityPollInFlight = true;
  try {
    const response = await fetch('/api/activity');
    if (!response.ok) return;
    const payload = await response.json();
    if (document.body.classList.contains('busy')) {
      setToolActivity(payload && payload.active ? payload.active : null);
    }
  } catch (error) {
    /* silent: indicator is purely cosmetic */
  } finally {
    activityPollInFlight = false;
  }
}

function syncActivityPolling() {
  const isBusy = document.body.classList.contains('busy');
  if (isBusy && !activityPollTimer) {
    pollLiveActivity();
    activityPollTimer = setInterval(pollLiveActivity, ACTIVITY_POLL_MS);
  } else if (!isBusy && activityPollTimer) {
    clearInterval(activityPollTimer);
    activityPollTimer = null;
    setToolActivity(null);
  }
}

if (typeof MutationObserver !== 'undefined' && document.body) {
  new MutationObserver(syncActivityPolling).observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  });
}

/* Lightweight emotional momentum across turns so Net-san does not reset to blank neutral instantly. */
export function updateMood(signal) {
  if (!state.mood) state.mood = { kind: 'neutral', streak: 0, turnsLeft: 0 };
  const previousKey = resolvedMoodKey();
  const previousStreak = state.mood.streak || 0;
  if (signal === 'strong') {
    state.mood.streak += 1;
    if (state.mood.streak >= 2) {
      state.mood.kind = 'proud';
      state.mood.turnsLeft = 2;
    } else if (state.mood.kind === 'focused' || state.mood.kind === 'miffed') {
      state.mood.kind = 'neutral';
      state.mood.turnsLeft = 0;
    }
    const changed = resolvedMoodKey() !== previousKey || state.mood.streak !== previousStreak;
    syncMoodEmblem(changed && resolvedMoodKey() !== 'chill');
    return;
  }
  if (signal === 'struggle') {
    state.mood.streak = 0;
    state.mood.kind = 'focused';
    state.mood.turnsLeft = 2;
    syncMoodEmblem(true);
    return;
  }
  if (signal === 'miffed') {
    state.mood.streak = 0;
    state.mood.kind = 'miffed';
    state.mood.turnsLeft = 2;
    syncMoodEmblem(true);
    return;
  }
  if (signal === 'calm' && state.mood.turnsLeft > 0) {
    state.mood.turnsLeft -= 1;
    if (state.mood.turnsLeft === 0) state.mood.kind = 'neutral';
    syncMoodEmblem(resolvedMoodKey() !== previousKey);
  }
}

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

function clearSleepyFidget() {
  clearTimeout(sleepyFidgetTimer);
  sleepyFidgetTimer = null;
  sleepyStepTimers.forEach(clearTimeout);
  sleepyStepTimers = [];
}

function canSleepyFidget() {
  if (document.hidden || !shouldRestSleepy() || isQuiet()) return false;
  if (state.loading || state.typing || isChangingFih() || wearingFih()) return false;
  if (hooks.skit && hooks.skit.busy()) return false;
  if (Date.now() < state.holdUntil) return false;
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  const sprite = activeSprite();
  if (!sprite || sprite.hidden) return false;
  return shownExpression === 'sleepy' && Boolean(shownDrawing && shownDrawing.drawing === 'sleepy');
}

function scheduleSleepyFidget() {
  clearTimeout(sleepyFidgetTimer);
  if (!shouldRestSleepy() || isQuiet()) return;
  sleepyFidgetTimer = setTimeout(() => {
    if (canSleepyFidget()) {
      triggerSleepyFidget();
    } else if (shownExpression === 'sleepy' && shouldRestSleepy()) {
      scheduleSleepyFidget();
    }
  }, SLEEPY_FIDGET_MIN_MS + Math.random() * SLEEPY_FIDGET_EXTRA_MS);
}

/* Quietly plays one sleepy micro-animation (eye-rub, yawn, or both) with no speech bubble,
   then settles back onto still sleepy.webp. Returns true when started. */
export function triggerSleepyFidget(force = false) {
  if (!force && !canSleepyFidget()) return false;
  clearSleepyFidget();
  preloadDrawings(['sleepy', 'sleepy_rubbing_eyes', 'yawning']);
  const roll = Math.random();
  const sequence =
    roll < 0.5
      ? [['sleepy_rubbing_eyes', SLEEPY_RUB_MS]]
      : roll < 0.85
        ? [['yawning', SLEEPY_YAWN_MS]]
        : [
            ['sleepy_rubbing_eyes', SLEEPY_RUB_MS - 100],
            ['yawning', SLEEPY_YAWN_MS],
          ];
  let elapsed = 0;
  sequence.forEach(([drawing, duration]) => {
    sleepyStepTimers.push(
      setTimeout(() => {
        if (shownExpression === 'sleepy') showDrawing(drawing);
      }, elapsed),
    );
    elapsed += duration;
  });
  sleepyStepTimers.push(
    setTimeout(() => {
      sleepyStepTimers = [];
      if (shownExpression === 'sleepy') {
        showDrawing('sleepy');
        scheduleSleepyFidget();
      }
    }, elapsed),
  );
  return true;
}

/* Shows the resting pose cleanly as a still drawing (so settling into sleepy.webp does not
   replay the full 4-frame yawn sequence on every page switch). */
export function settleToResting(updateStateExpression = true) {
  const resting = restingExpression();
  clearInterval(frameTimer);
  clearSleepyFidget();
  if (updateStateExpression) state.currentExpression = resting;
  shownExpression = resting;
  const entry = expressionEntry(resting);
  if (!entry || !entry.frames.length) return;
  showDrawing(entry.frames[0]);
  syncMoodEmblem(false);
  if (resting === 'sleepy') {
    preloadDrawings(['sleepy', 'sleepy_rubbing_eyes', 'yawning']);
    scheduleSleepyFidget();
  }
}

/* A drawing outside the expressions (a skit frame), held for `holdMs` so nothing replaces it. */
export function showSkitFrame(drawing, holdMs) {
  clearInterval(frameTimer);
  clearSleepyFidget();
  shownExpression = null;
  state.holdUntil = Date.now() + holdMs;
  showDrawing(drawing);
}

export function stopThinking() {
  clearTimeout(thinkingBarkTimer);
  thinkingBarkTimer = null;
}

/* While she waits for an answer (busy, writing a reply): immediate head-tilt beat plus a
   latency-bridging thinking voice bark if the reply takes longer than 350 ms. */
export function startThinking() {
  stopThinking();
  setSprite('thinking', false, true, true);
  if (!isQuiet()) playAnimation('thinking-beat');
  thinkingBarkTimer = setTimeout(() => {
    thinkingBarkTimer = null;
    if (shownExpression !== 'thinking') return;
    const clipCount = voiceClipCount('thinking');
    const chance = clipCount >= 2 ? 0.85 : 0.65;
    if (Math.random() < chance) playVoice('thinking');
  }, THINKING_BARK_DELAY_MS);
}

/* Quietly watches a student's typing/hesitation on a composer (Chat, Tutor, Final Question) and
   shifts Net-san's posture without popping speech bubbles or making sounds. Respects quiet mode. */
export function watchComposer(inputElement) {
  if (!inputElement) return;
  let lastLength = inputElement.value.length;
  let deletedRecently = 0;
  let deleteResetTimer = null;
  let hesitationTimer = null;
  let ambientPoseActive = false;

  const setAttentiveClass = (isOn) => {
    const sprite = activeSprite();
    if (sprite) sprite.classList.toggle('attentive', isOn);
  };

  const clearAmbient = () => {
    clearTimeout(hesitationTimer);
    hesitationTimer = null;
    setAttentiveClass(false);
    ambientPoseActive = false;
  };

  const canReactAmbiently = () => {
    if (isQuiet() || state.loading || state.typing || isChangingFih() || wearingFih()) return false;
    if (hooks.skit && hooks.skit.busy()) return false;
    if (Date.now() < state.holdUntil) return false;
    return true;
  };

  inputElement.addEventListener('input', () => {
    const currentLength = inputElement.value.length;
    const delta = currentLength - lastLength;
    lastLength = currentLength;

    clearTimeout(hesitationTimer);
    if (!currentLength) {
      clearAmbient();
      return;
    }
    if (!canReactAmbiently()) return;

    if (delta < 0) {
      deletedRecently += -delta;
      clearTimeout(deleteResetTimer);
      deleteResetTimer = setTimeout(() => {
        deletedRecently = 0;
      }, 2500);
      if (deletedRecently >= AMBIENT_BACKSPACE_BURST) {
        deletedRecently = 0;
        const hesitantExpression = hasExpression('curious') ? 'curious' : 'concerned';
        setSprite(hesitantExpression, false);
        setAttentiveClass(true);
        ambientPoseActive = true;
        return;
      }
    }

    if (currentLength >= AMBIENT_TYPING_MIN_CHARS && !ambientPoseActive) {
      const listeningExpression = hasExpression('listening') ? 'listening' : 'thinking';
      setSprite(listeningExpression, false);
      setAttentiveClass(true);
      ambientPoseActive = true;
    }

    hesitationTimer = setTimeout(() => {
      if (!canReactAmbiently()) return;
      if (inputElement.value.trim().length >= 10 && document.activeElement === inputElement) {
        const curiousExpression = hasExpression('curious') ? 'curious' : 'concerned';
        setSprite(curiousExpression, false);
        setAttentiveClass(true);
        ambientPoseActive = true;
      }
    }, AMBIENT_HESITATION_MS);
  });

  inputElement.addEventListener('blur', () => {
    clearTimeout(hesitationTimer);
    setAttentiveClass(false);
    ambientPoseActive = false;
  });
}

/* Outside lessons she does not hold a reaction (a cheer, a pout) forever: some seconds after it she
   goes back to her resting pose (casual by day; still sleepy.webp after 10 PM or on Pomodoro breaks).
   Lessons keep the face of the step; a skit or a held moment waits. */
export function settleLater() {
  clearTimeout(settleTimer);
  if (state.view === 'lesson') return;
  settleTimer = setTimeout(() => {
    const resting = restingExpression();
    if (state.view === 'lesson' || shownExpression === resting) return;
    const isBusy = state.loading || isChangingFih() || Date.now() < state.holdUntil || (hooks.skit && hooks.skit.busy());
    if (isBusy) {
      settleLater();
      return;
    }
    settleToResting(true);
  }, SETTLE_AFTER_MS);
}

export function setSprite(expression, isTalking, forceUpdate, keepLooping = false) {
  const isHeld = !forceUpdate && Date.now() < state.holdUntil;
  if (isHeld) return;
  const entry = expressionEntry(expression);
  if (!entry || !entry.frames.length) return;
  clearSleepyFidget();
  if (expression !== restingExpression()) settleLater();

  if (isTalking && hasMouth(entry)) {
    showDrawing(openMouth(entry), true);
    shownExpression = expression;
    return;
  }
  if (expression === shownExpression && !forceUpdate) {
    /* already showing (or playing) it: only close the mouth after talking */
    if (hasMouth(entry)) showDrawing(closedMouth(entry));
    if (expression === 'sleepy' && shouldRestSleepy()) scheduleSleepyFidget();
    return;
  }

  const previousExpression = shownExpression;
  if (expression !== 'thinking') stopThinking();
  shownExpression = expression;
  clearInterval(frameTimer);
  const frames = entry.frames;
  showDrawing(frames[0]);
  if (previousExpression && previousExpression !== expression && !wearingFih() && !isChangingFih() && !isQuiet()) {
    playAnimation('swap');
  }
  if (frames.length < 2) {
    if (expression === 'sleepy' && shouldRestSleepy()) scheduleSleepyFidget();
    return;
  }
  preloadDrawings(frames);
  let frameIndex = 0;
  frameTimer = setInterval(() => {
    frameIndex += 1;
    if (frameIndex >= frames.length) {
      if (!(entry.loop && keepLooping)) {
        clearInterval(frameTimer); /* chosen as an expression, it plays once */
        if (expression === 'sleepy' && shouldRestSleepy()) scheduleSleepyFidget();
        return;
      }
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

  sprite.classList.remove('hop', 'sway', 'tilt', 'poked', 'lean', 'shock', 'swap', 'thinking-beat');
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
  /* Do not replay the 4-frame yawn burst when she is already resting calmly in sleepy.webp. */
  if (expression === 'sleepy' && shownExpression === 'sleepy' && !wearingFih()) return;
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
  if (quiet) {
    if (hooks.skit && hooks.skit.busy()) hooks.skit.stop();
    clearSleepyFidget();
  } else if (shownExpression === 'sleepy' && shouldRestSleepy()) {
    scheduleSleepyFidget();
  }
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
    const idleMs = Date.now() - state.lastActivity;
    const lessonLongIdleSleepy =
      state.view === 'lesson' &&
      state.stepIndex >= 0 &&
      shouldRestSleepy() &&
      idleMs >= LESSON_SLEEPY_IDLE_MS &&
      shownExpression !== 'sleepy';
    if (state.view === 'cards' && skit && !skit.busy() && Math.random() < 0.65 && skit.start()) {
      /* Net-san performs */
    } else if (lessonLongIdleSleepy) {
      /* After a long pause on one lesson step at night (or on break), quietly drift to still sleepy.webp
         without altering the lesson's saved step expression. */
      settleToResting(false);
    } else if (!(hooks.skit && hooks.skit.busy())) {
      playAnimation(pickRandomLine(shouldRestSleepy() ? ['sway', 'tilt'] : ['hop', 'sway', 'tilt']));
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
  else if (shownExpression === 'reading' && hasExpression('reading_caught')) bubbleLine('poke_1', 2600, 'reading_caught');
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
syncMoodEmblem(false);
