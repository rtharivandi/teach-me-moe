/* home.js — the Home page (#/home): the greeting (with the student's name once she knows it), topic
   suggestions, "Continue learning" and the recent lessons. */
import { startLesson } from './lesson.js';
import { EXAMPLES, state, store } from './state.js';
import { $, api, element, nav } from './util.js';

const RECENT_LESSONS_SHOWN = 6;
const REVISIT_SHOWN = 4;
const DAY_SECONDS = 86400;
const EXAM_KEY_PATTERN = /exam|test|midterm|final|quiz|deadline/i;
const ISO_DATE_PATTERN = /\b(20\d{2}-\d{2}-\d{2})\b/;
const NAMED_DATE_PATTERN = /\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*(?:\s+20\d{2})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:,?\s+20\d{2})?)\b/i;

/* ---------- home ---------- */
/* "Welcome back, Mika! ✿" once she knows the name (told in chat or set in Settings), plus any upcoming exam. */
async function greetByName() {
  let profile = {};
  try {
    profile = await api('/api/student');
  } catch (error) {
    /* no profile: the plain greeting stays */
  }
  const name = (profile.name && profile.name.value) || '';
  $('hgreet').textContent = name ? `Welcome back, ${name}! ✿` : 'Welcome back! ✿';
  renderExamCountdown(profile);
}

/* Parses an upcoming exam date from Net-san's student profile (YYYY-MM-DD or "15 May 2026") and shows a pill. */
function parseUpcomingExam(profile) {
  const today = new Date();
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let soonest = null;
  for (const [factKey, entry] of Object.entries(profile || {})) {
    const rawValue = String((entry && entry.value) || '');
    if (!EXAM_KEY_PATTERN.test(factKey) && !EXAM_KEY_PATTERN.test(rawValue)) continue;
    let parsedDate = null;
    const isoMatch = rawValue.match(ISO_DATE_PATTERN);
    if (isoMatch) {
      const [year, month, day] = isoMatch[1].split('-').map(Number);
      parsedDate = new Date(year, month - 1, day);
    } else {
      const namedMatch = rawValue.match(NAMED_DATE_PATTERN);
      if (namedMatch) {
        const hasYear = /20\d{2}/.test(namedMatch[1]);
        const candidate = new Date(hasYear ? namedMatch[1] : `${namedMatch[1]} ${today.getFullYear()}`);
        if (!Number.isNaN(candidate.getTime())) parsedDate = new Date(candidate.getFullYear(), candidate.getMonth(), candidate.getDate());
      }
    }
    if (!parsedDate || Number.isNaN(parsedDate.getTime())) continue;
    const daysLeft = Math.round((parsedDate - todayStart) / (DAY_SECONDS * 1000));
    if (daysLeft < 0 || daysLeft > 90) continue;
    const label = factKey.replace(/_/g, ' ').replace(/\bdate\b/i, '').trim() || 'Exam';
    const prettyLabel = label.charAt(0).toUpperCase() + label.slice(1);
    if (!soonest || daysLeft < soonest.daysLeft) {
      soonest = { label: prettyLabel, daysLeft };
    }
  }
  return soonest;
}

function renderExamCountdown(profile) {
  const pill = $('hexam');
  const upcoming = parseUpcomingExam(profile);
  if (!upcoming) {
    pill.hidden = true;
    return;
  }
  if (upcoming.daysLeft === 0) {
    pill.textContent = `📅 ${upcoming.label} is today — you've got this! ✿`;
  } else if (upcoming.daysLeft === 1) {
    pill.textContent = `📅 ${upcoming.label} is tomorrow — one calm review & good sleep ✿`;
  } else {
    pill.textContent = `📅 ${upcoming.label} in ${upcoming.daysLeft} days`;
  }
  pill.hidden = false;
}

export function renderHome() {
  greetByName();
  renderSuggestions();
  renderContinueTile();
  renderRevisitLessons();
  renderRecentLessons();
}

/* Cozy "Needs a revisit" nudge: lessons with <= 3 stars, older untested lessons, or rusty topics (7d+). */
function renderRevisitLessons() {
  const box = $('hrevisit');
  const list = $('hrevisitlist');
  const hint = $('hrevisithint');
  const nowSeconds = Date.now() / 1000;
  const candidates = [];
  state.sessions.forEach((session) => {
    if (session.kind !== 'lesson') return;
    const ageDays = session.created ? Math.floor((nowSeconds - session.created) / DAY_SECONDS) : 0;
    if (session.best !== null && session.best !== undefined && session.best <= 3) {
      candidates.push({
        session,
        priority: session.best,
        ageDays,
        badge: `★${session.best} · Try again`,
        tone: 'low',
      });
    } else if (!session.best && ageDays >= 3) {
      candidates.push({
        session,
        priority: 4,
        ageDays,
        badge: `${ageDays}d ago · Take final`,
        tone: 'untested',
      });
    } else if (session.best && ageDays >= 7) {
      candidates.push({
        session,
        priority: 5,
        ageDays,
        badge: `${ageDays}d ago · Refresh`,
        tone: 'rusty',
      });
    }
  });
  candidates.sort((first, second) => first.priority - second.priority || second.ageDays - first.ageDays);
  const picked = candidates.slice(0, REVISIT_SHOWN);
  list.innerHTML = '';
  if (!picked.length) {
    box.hidden = true;
    return;
  }
  hint.textContent = 'Lower scores & older lessons worth a quick second look';
  picked.forEach(({ session, badge, tone }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'revisit-item';
    button.append(
      element('small', '', `${session.subject} › ${session.concept}`),
      element('span', 'revisit-title', session.title || session.concept),
      element('span', 'revisit-badge ' + tone, badge),
    );
    button.onclick = () => nav('#/lesson/' + session.id);
    list.appendChild(button);
  });
  box.hidden = false;
}

function renderSuggestions() {
  const chips = $('hchips');
  chips.innerHTML = '';
  EXAMPLES.forEach((topic) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = topic;
    chip.onclick = () => startLesson(topic);
    chips.appendChild(chip);
  });
}

/* "Continue learning": the last lesson opened (or the newest one). */
function renderContinueTile() {
  const last = state.sessions.find((session) => session.id === store.get('last', null)) || state.sessions[0];
  const tile = $('tcont');
  tile.innerHTML = '';
  const icon = document.createElement('span');
  icon.className = 'ic';
  const body = document.createElement('div');
  body.className = 'contmain';
  const detail = document.createElement('small');
  if (last) {
    icon.textContent = '📖';
    detail.textContent = last.title || last.concept;
    body.append(icon, 'Continue learning', detail);
    const action = document.createElement('span');
    action.className = 'contgo';
    action.textContent = 'Resume ▶';
    tile.append(body, action);
    tile.onclick = () => nav('#/lesson/' + last.id);
    tile.onkeydown = (event) => {
      if (event.key === 'Enter') nav('#/lesson/' + last.id);
    };
  } else {
    icon.textContent = '✿';
    detail.textContent = 'Type a topic above and Net-san will build your first lesson!';
    body.append(icon, 'No lessons yet', detail);
    tile.appendChild(body);
    tile.onclick = () => $('htopic').focus();
  }
}

function renderRecentLessons() {
  const list = $('hrecent');
  list.innerHTML = '';
  if (!state.sessions.length) {
    list.textContent = 'Nothing here yet ✿';
    return;
  }
  state.sessions.slice(0, RECENT_LESSONS_SHOWN).forEach((session) => {
    const button = document.createElement('button');
    button.type = 'button';
    const filing = document.createElement('small');
    filing.textContent = session.subject + ' › ' + session.concept;
    button.append(filing, session.title || session.concept);
    button.onclick = () => nav('#/lesson/' + session.id);
    list.appendChild(button);
  });
}

/* lesson.js re-renders the rail; this view just redraws itself when sessions change */
window.addEventListener('sessions-changed', () => {
  if (state.view === 'home') renderHome();
});
