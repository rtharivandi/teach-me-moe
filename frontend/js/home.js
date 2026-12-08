/* home.js — the Home page (#/home): the greeting (with the student's name once she knows it), topic
   suggestions, "Continue learning" and the recent lessons. */
import { startLesson } from './lesson.js';
import { EXAMPLES, state, store } from './state.js';
import { $, api, nav } from './util.js';

/* ---------- home ---------- */
/* "Welcome back, Mika! ✿" once she knows the name (told in chat or set in Settings). */
async function greetByName() {
  let name = '';
  try {
    const profile = await api('/api/student');
    name = (profile.name && profile.name.value) || '';
  } catch (error) {
    /* no name: the plain greeting stays */
  }
  $('hgreet').textContent = name ? `Welcome back, ${name}! ✿` : 'Welcome back! ✿';
}

const RECENT_LESSONS_SHOWN = 6;

export function renderHome() {
  greetByName();
  renderSuggestions();
  renderContinueTile();
  renderRecentLessons();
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
  const detail = document.createElement('small');
  if (last) {
    icon.textContent = '📖';
    tile.append(icon, 'Continue learning');
    detail.textContent = last.title || last.concept;
    tile.appendChild(detail);
    tile.onclick = () => nav('#/lesson/' + last.id);
    tile.onkeydown = (event) => {
      if (event.key === 'Enter') nav('#/lesson/' + last.id);
    };
  } else {
    icon.textContent = '✿';
    tile.append(icon, 'No lessons yet');
    detail.textContent = 'Type a topic above and Net-san will build your first lesson!';
    tile.appendChild(detail);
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
