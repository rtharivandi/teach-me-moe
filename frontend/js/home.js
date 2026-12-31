/* home.js — the Home page (#/home): the greeting (with the student's name once she knows it), topic
   suggestions, "Continue learning" and the recent lessons. */
import { renderGenerations } from './generations.js';
import { readDraft } from './final-question.js';
import { icon, setLabelWithIcon } from './icons.js';
import { startLesson } from './lesson.js';
import { EXAMPLES, state, store } from './state.js';
import { $, api, element, nav } from './util.js';

const RECENT_LESSONS_SHOWN = 4;
const REVIEW_INTERVAL_DAYS = 7;
const DAY_SECONDS = 86400;
const EXAM_KEY_PATTERN = /exam|test|midterm|final|quiz|deadline/i;
const ISO_DATE_PATTERN = /\b(20\d{2}-\d{2}-\d{2})\b/;
const NAMED_DATE_PATTERN = /\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*(?:\s+20\d{2})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:,?\s+20\d{2})?)\b/i;

let activeShelfTab = 'revisit';
let revisitCount = 0;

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
    setLabelWithIcon(pill, 'calendar', `${upcoming.label} is today — you've got this! ✿`);
  } else if (upcoming.daysLeft === 1) {
    setLabelWithIcon(pill, 'calendar', `${upcoming.label} is tomorrow — one calm review & good sleep ✿`);
  } else {
    setLabelWithIcon(pill, 'calendar', `${upcoming.label} in ${upcoming.daysLeft} days`);
  }
  pill.hidden = false;
}

export function renderHome() {
  greetByName();
  renderGenerations();
  renderSuggestions();
  renderContinueTile();
  renderRevisitLessons();
  renderRecentLessons();
  syncShelfTabs();
}

function syncShelfTabs() {
  const shelf = $('hshelf');
  const revisitTab = $('htab-revisit');
  const recentTab = $('htab-recent');
  const revisitPane = $('hrevisit');
  const recentPane = $('hrecentwrap');
  const hint = $('hshelfhint');
  if (!state.sessions.length) {
    shelf.hidden = true;
    return;
  }
  shelf.hidden = false;
  revisitTab.hidden = !revisitCount;
  if (!revisitCount) activeShelfTab = 'recent';
  const showRevisit = activeShelfTab === 'revisit' && revisitCount > 0;
  revisitTab.classList.toggle('on', showRevisit);
  recentTab.classList.toggle('on', !showRevisit);
  revisitTab.setAttribute('aria-selected', String(showRevisit));
  recentTab.setAttribute('aria-selected', String(!showRevisit));
  revisitPane.hidden = !showRevisit;
  recentPane.hidden = showRevisit;
  hint.textContent = showRevisit
    ? 'From your feedback & earlier lessons'
    : 'Your latest chalkboard sessions';
}

$('htab-revisit').onclick = () => {
  if (!revisitCount) return;
  activeShelfTab = 'revisit';
  syncShelfTabs();
};
$('htab-recent').onclick = () => {
  activeShelfTab = 'recent';
  syncShelfTabs();
};

/* Cozy "Needs a revisit" nudge: lessons with <= 3 stars, older untested lessons, or rusty topics (7d+). */
function renderRevisitLessons() {
  const list = $('hrevisitlist');
  const countBadge = $('hrevisitcount');
  const nowSeconds = Date.now() / 1000;
  const candidates = [];
  state.sessions.forEach((session) => {
    if (session.kind !== 'lesson') return;
    const ageDays = session.created ? Math.floor((nowSeconds - session.created) / DAY_SECONDS) : 0;
    const due = (timestamp) => !timestamp || nowSeconds - timestamp >= REVIEW_INTERVAL_DAYS * DAY_SECONDS;
    const practice = session.practice;
    const points = practice?.points || [];
    if (points.length) {
      for (const point of points) {
        if (due(point.success)) candidates.push({ session, point, priority: 0, ageDays, badge: 'Try it again ▶' });
      }
      return;
    }
    if (!due(practice?.success)) return;
    if (session.best != null && session.best <= 3) {
      candidates.push({ session, priority: session.best, ageDays, badge: 'Review lesson ▶' });
    } else if (!session.best && ageDays >= 3) {
      candidates.push({ session, priority: 4, ageDays, badge: 'Continue lesson ▶' });
    } else if (session.best && ageDays >= REVIEW_INTERVAL_DAYS) {
      candidates.push({ session, priority: 5, ageDays, badge: 'Refresh ▶' });
    }
  });
  candidates.sort((first, second) => first.priority - second.priority || second.ageDays - first.ageDays);
  revisitCount = candidates.length;
  countBadge.textContent = revisitCount ? String(revisitCount) : '';
  list.replaceChildren();
  candidates.forEach(({ session, point, badge }, index) => {
    const button = element('button', 'review-slip');
    button.hidden = index > 0;
    button.append(
      element('b', '', (point ? '✎ One more try · ' : '') + (session.concept || session.subject)),
      element('span', 'revisit-title', point?.prompt || session.title || session.concept),
    );
    if (point) button.append(element('span', 'review-focus', 'Practise · ' + point.point));
    button.append(element('span', 'review-go', badge));
    let route = '#/lesson/' + session.id;
    if (point) route += `/final/${point.id}/${point.index}`;
    button.onclick = () => nav(route);
    list.append(button);
  });
  if (revisitCount > 1) {
    const more = element('button', 'ghost review-more', `See all (${revisitCount})`);
    more.setAttribute('aria-expanded', 'false');
    more.onclick = () => {
      const expand = more.getAttribute('aria-expanded') === 'false';
      more.setAttribute('aria-expanded', String(expand));
      more.textContent = expand ? 'Show less' : `See all (${revisitCount})`;
      list.querySelectorAll('.review-slip').forEach((button, index) => {
        button.hidden = !expand && index > 0;
      });
    };
    list.append(more);
  }
}

function renderSuggestions() {
  const chips = $('hchips');
  chips.innerHTML = '';
  /* Only show generic starter topics when the library is brand-new; once the student has real lessons,
     keeping the Hero card focused removes visual clutter. */
  if (state.sessions.length) {
    chips.hidden = true;
    return;
  }
  chips.hidden = false;
  EXAMPLES.forEach((topic) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = topic;
    chip.onclick = () => startLesson(topic);
    chips.appendChild(chip);
  });
}

/* Compact "Continue where you left off" banner tucked inside the Hero card. */
function renderContinueTile() {
  const last = state.sessions.find((session) => session.id === store.get('last', null)) || state.sessions[0];
  const banner = $('tcont');
  banner.innerHTML = '';
  if (!last) {
    banner.hidden = true;
    banner.onclick = null;
    banner.onkeydown = null;
    return;
  }
  banner.hidden = false;
  const bookmark = store.get('bookmark:' + last.id, null);
  const final = bookmark?.type === 'final';
  const draft = final && readDraft(last.id, bookmark.id);
  let actionLabel = 'Resume ▶';
  let heading = 'Continue where you left off';
  let route = '#/lesson/' + last.id;
  if (bookmark) {
    route += '/' + (final ? 'final' : 'step') + '/' + bookmark.id;
    heading = last.concept || last.title;
    if (bookmark.type === 'answer') actionLabel = 'Continue answer ▶';
    if (final) actionLabel = draft || !bookmark.graded ? 'Finish final ▶' : 'View grade ▶';
    if (draft) heading += ' · Draft in this tab';
  }
  const meta = element('div', 'hresume-meta');
  const iconWrap = element('span', 'hresume-ic');
  iconWrap.appendChild(icon('book'));
  const textWrap = element('div', 'hresume-text');
  textWrap.append(
    element('small', '', heading),
    element('b', '', bookmark?.label || last.title || last.concept),
  );
  meta.append(iconWrap, textWrap);
  const action = element('span', 'hresume-go', actionLabel);
  banner.append(meta, action);
  banner.onclick = () => nav(route);
  banner.onkeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      nav(route);
    }
  };
}

function renderRecentLessons() {
  const list = $('hrecent');
  const countBadge = $('hrecentcount');
  list.innerHTML = '';
  const shown = state.sessions.slice(0, RECENT_LESSONS_SHOWN);
  if (countBadge) countBadge.textContent = state.sessions.length ? String(state.sessions.length) : '';
  if (!shown.length) {
    list.textContent = 'Nothing here yet ✿';
    return;
  }
  shown.forEach((session) => {
    const button = document.createElement('button');
    button.type = 'button';
    const filing = element('small', '', session.concept || session.subject);
    const title = element('span', 'revisit-title', session.title || session.concept);
    const badge = element('span', 'revisit-badge recent-score', session.best ? `★${session.best}` : 'New');
    button.append(filing, title, badge);
    button.onclick = () => nav('#/lesson/' + session.id);
    list.appendChild(button);
  });
}

/* lesson.js re-renders the rail; this view just redraws itself when sessions change */
window.addEventListener('sessions-changed', () => {
  if (state.view === 'home') renderHome();
});
